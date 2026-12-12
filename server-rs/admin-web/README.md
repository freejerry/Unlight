# Unlight 管理後台

規格書：<https://claude.ai/artifact/CYQQQPCnyMtsnUUHGVXntS>。後台只讀遊戲資料庫，之後的寫入也只走原版本來就會讀的入口（補償、通知、序號、營運腳本），不改任何遊戲邏輯。

| 部分 | 位置 | 內容 |
| --- | --- | --- |
| 管理 API | `crates/unlight-adminweb`（`unlight-adminweb`） | Rust，沿用後端的資料庫層，SQLite／MySQL／PostgreSQL／Supabase 都能用 |
| 管理網頁 | `admin-web/public` | 純 HTML／CSS／JavaScript，不需建置工具；美術直接取自遊戲網站 |
| Pages 函式 | `admin-web/functions/admin/api/[[path]].js` | 再驗一次 Cloudflare Access 登入，把 Access 的簽章轉給 Render 的閘道（閘道再驗一次） |
| 閘道路由 | `deploy/render/admin_gateway.py` | 執行前端的 `serve.py`，多 `/admin/api/` 與 `/admin/public/news.xml` 兩條轉給 API，並在 wss 轉送時執行封鎖名單 |
| 遊戲網站公告函式 | `admin-web/game-site/functions/public/news.xml.js` | 放進遊戲網站，讓 `/public/news.xml` 讀後台發布的公告，讀不到時退回靜態檔 |

## 已完成的模組（階段 1，只看不改）

- M0 核心：權杖與名單驗證、三種角色（管理者／營運／檢視者）、模組開關（`ADMIN_MODULES_OFF=M12,...`）、稽核紀錄 `admin_audit_logs`（只新增，不改不刪；PostgreSQL 上開啟 RLS，Supabase 的 REST API 讀不到）。
- M1 儀表板：線上、今日登入、新註冊、今日對戰、資料庫用量對免費額度、13 個遊戲服務是否在線、memcached 狀態。
- M2 玩家帳號：依名稱、角色名稱、ID、IP、電子郵件搜尋；帳號資料與 penalty 旗標說明。SRP 的 salt、verifier 與 session key 一律不回傳。
- M3 角色檢視：牌組、角色卡（含卡圖）、武器／裝備／事件卡、道具（含圖示）、外觀部件、任務、成就、好友、渦，以及下次登入會發放的補償和未讀通知。
- M12 紀錄查詢：抽卡、購買、任務、任務完成、對戰、渦、邀請、回歸邀請；依玩家與台灣日期篩選、分頁，匯出 CSV（上限 1 萬筆，記入稽核紀錄）。

## 已完成的模組（階段 2，只寫原版會讀的入口）

- M5 補償發獎：寫入 `avatar_apologies`，玩家下次登入由 Data 伺服器照原版發放並跳「補償」通知。可發道具、外觀部件、角色卡、武器／裝備／事件卡、寶石；對象可指定角色（ID 或名稱）或全部玩家（不含 CPU，需先預覽並確認人數）。原版同一天只會發最後一筆，所以同日期的獎勵併入同一筆。寫入時比對讀到的內容，玩家剛好登入也不會重複發。可撤回尚未領取的部分。
- M6 遊戲內通知：跨玩家查看未讀通知並解碼類型。只讀：客戶端沒有可自由寫文字的通知類型，附道具的訊息走 M5，全體公告走 M8。
- M7 序號管理：產生 `event_serials`（大寫英數、可加前綴與數字密碼，客戶端限制 20 字）、查詢、作廢與恢復（作廢＝狀態 2，原版只接受狀態 0，所以等同已使用）、依批次匯出 CSV。
- M8 公告編輯：照原版 `news.xml` 格式編輯最新消息、維護跑馬燈、定期維護，含預覽、草稿、版本紀錄與重新發布。發布的版本由 `/admin/public/news.xml` 提供（不需登入、只讀）。
- M10 營運腳本：執行原版 `update_ranking`、`extend_limit`、`bp_ranking_reward`（Rust 移植的 `unlight-admin`），由後台代填原本要手打的回答；一次一個，輸出完整保存。BP 發獎會重置資料，要輸入腳本名稱確認。另外三個原版腳本列出但不開放，並寫明原因。

## 已完成的模組（階段 3）

- M2 管理員與封鎖：在玩家頁把一般玩家設為管理員或取消（要輸入玩家名稱確認；原版登入時才讀角色，所以玩家重新登入才生效；只能在 0 與 1 之間切換）。封鎖玩家或 IP 由 wss 閘道執行，不改遊戲邏輯：Auth 連線的 `auth_start` 帶被封鎖的帳號名稱、或其他服務第一個 `negotiation` 帶被封鎖的玩家 ID 時，閘道關閉連線；被封鎖的 IP 連不上；已在線的連線最多 30 秒內斷開。閘道在整個封包到齊、檢查完之前不轉送任何位元組，拆成多段送也繞不過。閘道同時記下每個玩家 ID 的真實連線 IP（遊戲在閘道後面只看得到 127.0.0.1），玩家頁可看，IP 搜尋也會查這份紀錄。
- M9 對戰頻道：修改既有頻道的名稱、說明、排序、規則、人數上限、斷線處理、觀戰、成本上下限、CPU 配對。對戰配對伺服器第一次使用時載入頻道、對戰伺服器啟動時讀斷線處理，所以修改後預設排在下一個台灣時間 04:00 重新啟動（`ADMIN_RESTART_HOUR` 可改）；也可以立刻重新啟動（要輸入「重新啟動」確認）或取消排程。重新啟動＝對 13 個遊戲服務送 TERM，`start.sh` 的 `wait -n` 結束後 Render 會把整個容器重新啟動；一次重新啟動會涵蓋所有排定的。不新增頻道、不改連線位址與埠號（需要另外啟動伺服器）。
- M13 客服與備份：補發申請（`reissue_requests`，只有原版官網帳號頁會寫，通常是空的）。資料庫備份：整份匯出成原版格式的 SQLite（gzip），後台自己的 `admin_*` 表不包含；資料指紋逐表算筆數與 SHA-256，換資料庫或還原後比對用。

## 已完成的模組（階段 4）

- M4 角色資產修正：在角色頁修改寶石、收回誤發的角色卡、武器／裝備／事件卡、道具、外觀部件。伺服器把在線玩家的角色放在記憶體裡、從那裡存檔，所以只在玩家離線時能改：閘道每 30 秒回報在線的玩家 ID（`/admin/internal/open`），回報期間之後才登入的也算在線；沒有閘道回報時（本機）看 `players.state`。只收回遊戲沒在用的：卡冊（角色的第一副牌組）裡的卡、未使用的道具、沒穿的部件。寶石用比對舊值的寫法，玩家剛好動過就不會蓋掉。每一筆收回的完整內容都記在稽核紀錄。要補發東西請用 M5。
- M11 主資料：瀏覽原版 `data/csv` 的 30 張表、匯出 CSV、上傳 CSV 更新。更新照原版 `import_csv_data` 流程（Rust 版 `unlight-admin import-csv-data`，在只放這一個檔案的暫存資料夾執行，整張表刪掉重建）。後台只在交給原版流程前整理輸入：Shift_JIS 自動辨識；可選「用 `_tcn` 欄位」（遊戲資料是繁中，原版流程只取 `name` 等基本欄位）；可選「數字欄位空白填 0」（目前資料這樣存）。預覽會逐筆比對目前資料，列出每個欄位改了幾筆與例子。匯入完成後排定 04:00 重新啟動；PostgreSQL 上重建的表會再開啟 RLS。驗證：同一份檔案經後台匯入與直接執行原版流程，結果逐筆相同；原版 `data/csv/tcn`（沒有的用 `ja`）配合這兩個選項，有 `id` 的表除 5 張差幾筆只有日文、沒有繁中翻譯的開發用說明外都與目前資料逐筆相同；沒有 `id` 的 6 張（如商店、抽卡池）筆數相同，無法逐筆比對。
  - 修正：原版流程在 PostgreSQL 上匯入有 `id` 欄位的檔案會失敗（`import_temp` 的文字 `id` 被當成整數讀回），已改成只對整數 `id` 讀回（`unlight-server` 的 `db/sql.rs`，不影響遊戲邏輯；後端測試在 PostgreSQL 上 84 項全過）。部署映像需要 `sqlite3`、`nkf`（Dockerfile 已加）。

寫入都會記入稽核紀錄；寫入一律要 JSON，其他網站的表單無法代為送出。測試 `the_game_gives_what_the_console_wrote` 直接呼叫遊戲自己的 `get_apology_items` 與 `EventSerial::check`，確認後台寫的資料由原版流程正確發放。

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

## 部署

不需要任何共用密碼：Cloudflare Access 只放行名單內的信箱，Pages 函式把 Access 的簽章轉給 Render 的閘道，閘道用 Access 的公開金鑰再驗一次，通過後才帶上容器自己產生的 `ADMIN_TOKEN`（`start.sh` 啟動時產生，只在容器內）和驗證過的信箱呼叫 API。

1. **Render** 環境變數：`ADMIN_USERS`（可登入的信箱）、`ACCESS_TEAM_DOMAIN`（`<team>.cloudflareaccess.com`）、`ACCESS_AUD`（Access 應用程式的 AUD）。三者都不是密碼。缺少 Access 設定時，API 仍會啟動但外部無法呼叫。
2. **Cloudflare Pages** 新專案：上傳 `build.py` 的輸出加上 `functions/`，專案變數 `ADMIN_API_ORIGIN`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD`。
3. **遊戲網站公告**（M8 用）：把 `admin-web/game-site/functions/` 放到遊戲網站部署分支的根目錄。之後 `/public/news.xml` 會先讀後台發布的版本（邊緣快取 1 分鐘），讀不到時退回原本的靜態檔。
4. **Cloudflare Access**（Zero Trust 免費版）：self-hosted 應用程式保護後台網站，規則只允許 `ADMIN_USERS` 的信箱，以一次性驗證碼登入。

流量：管理頁約 250 KB（目錄檔壓縮後約 40 KB），圖片走遊戲的 Pages；每次 API 查詢幾 KB，經過 Render 的量可以忽略。

### 目前的部署（2026-12-12）

- 後台網站：https://unlight-admin.pages.dev（Pages 專案 `unlight-admin`，生產分支 `claude/admin-site` 放 `build.py` 輸出加 `functions/`，預覽分支關閉）。更新方式：重跑 `build.py`、複製 `functions/`，提交到該分支。
- Cloudflare Access：Zero Trust 免費方案，團隊 `orange-queen-d212`，應用程式涵蓋 `unlight-admin.pages.dev` 與 `*.unlight-admin.pages.dev`，原則只允許管理者信箱；登入方式為 Cloudflare 帳號或一次性 PIN。
- Render：`ADMIN_USERS`、`ACCESS_TEAM_DOMAIN`、`ACCESS_AUD` 已設定；`ADMIN_TOKEN` 由容器啟動時自行產生。
- 遊戲網站分支 `claude/project-thread-tcn4zd` 已加入 `functions/public/news.xml.js`。
