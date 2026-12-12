# Unlight 管理後台

規格書：<https://claude.ai/artifact/CYQQQPCnyMtsnUUHGVXntS>。後台只讀遊戲資料庫，之後的寫入也只走原版本來就會讀的入口（補償、通知、序號、營運腳本），不改任何遊戲邏輯。

| 部分 | 位置 | 內容 |
| --- | --- | --- |
| 管理 API | `crates/unlight-adminweb`（`unlight-adminweb`） | Rust，沿用後端的資料庫層，SQLite／MySQL／PostgreSQL／Supabase 都能用 |
| 管理網頁 | `admin-web/public` | 純 HTML／CSS／JavaScript，不需建置工具；美術直接取自遊戲網站 |
| Pages 函式 | `admin-web/functions/admin/api/[[path]].js` | 再驗一次 Cloudflare Access 登入，帶上共用權杖轉給 Render |
| 閘道路由 | `deploy/render/admin_gateway.py` | 原封不動執行前端的 `serve.py`，只多一條 `/admin/api/` 轉給 API |

## 已完成的模組（階段 1，只看不改）

- M0 核心：權杖與名單驗證、三種角色（管理者／營運／檢視者）、模組開關（`ADMIN_MODULES_OFF=M12,...`）、稽核紀錄 `admin_audit_logs`（只新增，不改不刪；PostgreSQL 上開啟 RLS，Supabase 的 REST API 讀不到）。
- M1 儀表板：線上、今日登入、新註冊、今日對戰、資料庫用量對免費額度、13 個遊戲服務是否在線、memcached 狀態。
- M2 玩家帳號：依名稱、角色名稱、ID、IP、電子郵件搜尋；帳號資料與 penalty 旗標說明。SRP 的 salt、verifier 與 session key 一律不回傳。
- M3 角色檢視：牌組、角色卡（含卡圖）、武器／裝備／事件卡、道具（含圖示）、外觀部件、任務、成就、好友、渦，以及下次登入會發放的補償和未讀通知。
- M12 紀錄查詢：抽卡、購買、任務、任務完成、對戰、渦、邀請、回歸邀請；依玩家與台灣日期篩選、分頁，匯出 CSV（上限 1 萬筆，記入稽核紀錄）。

查詢一律分頁（每頁 50 筆，上限 200），API 只開兩條資料庫連線，不會搶走遊戲的連線。

## 介面

沿用遊戲的設計語言：大廳背景（`lobby-art/background.png`）、頂部橫條（`header.png`）、遊戲通用視窗（`assets/panel_gene.png`：白框、淺色標題列、深藍內容、蕾絲角飾）、大廳入口圖（`entrances.png`）裁成側欄的模組磚、角色頁的狀態列（`status.png`）、卡片圖與道具圖示。圖片不複製，直接從遊戲的 Pages 網站載入；`build.py` 只把兩份美術目錄縮成 `game/catalog.json`（遊戲網站不允許跨網域 fetch）。美術授權為 CC BY-ND 4.0，頁尾有出處，圖片本身不做修改。

## 本機試用

```bash
cargo build --release -p unlight-adminweb
python3 -B admin-web/build.py --out /tmp/admin-out --asset-base http://127.0.0.1:12300/ --frontend-git <本機程式庫>
# ADMIN_GAME_ASSETS：放有前端分支 source-login/ 美術的資料夾（git archive 取出）
UNLIGHT_DB=/path/game.db ADMIN_GAME_ASSETS=/tmp/gameassets \
  ./target/release/unlight-adminweb --insecure-dev --ui-dir /tmp/admin-out
```

開 <http://127.0.0.1:12300/>。`--insecure-dev` 不檢查權杖，只允許綁在 127.0.0.1，部署時不可使用。

測試：`cargo test -p unlight-adminweb`；`UNLIGHT_TEST_DB=postgres://...` 或 `mysql://...` 會改在該資料庫上跑。

## 部署（尚未執行，需使用者同意）

1. **Render**：環境變數加上
   - `ADMIN_TOKEN`：至少 32 字元的亂數（例如 `openssl rand -hex 32`），只放 Render 與 Pages。
   - `ADMIN_USERS`：可登入的信箱，例如 `you@example.com`（未寫角色就是管理者）。
   兩者都有時 `start.sh` 才會啟動 API；API 停止會自動重啟，不影響遊戲。
2. **Cloudflare Pages** 新專案（例如 `unlight-admin`）：
   ```bash
   python3 -B admin-web/build.py --out /tmp/unlight-admin --asset-base https://unlight-bmm.pages.dev/
   cd admin-web && npx wrangler pages deploy /tmp/unlight-admin --project-name unlight-admin
   ```
   在 `admin-web/` 目錄執行，`functions/` 才會一起上傳。專案設定加上 `ADMIN_API_ORIGIN`（`https://unlight-gateway.onrender.com`）、`ADMIN_TOKEN`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`。
3. **Cloudflare Access**（Zero Trust 免費版，50 人內免費）：建立一個 self-hosted 應用程式保護 `unlight-admin.pages.dev`，規則只允許 `ADMIN_USERS` 的信箱，以一次性驗證碼登入。把應用程式的 AUD 填進 `ACCESS_AUD`。

流量：管理頁約 250 KB（目錄檔壓縮後約 40 KB），圖片走遊戲的 Pages；每次 API 查詢幾 KB，經過 Render 的量可以忽略。
