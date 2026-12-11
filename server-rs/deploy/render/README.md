# 部署到 Render（後端 + 新前端的 wss 閘道）

一個 Render Web Service 容器裡跑：memcached、13 個 Rust 服務（只綁 127.0.0.1）、新前端的 WebSocket 閘道
（`serve.py --gateway-only`，取自前端分支固定提交並檢查 sha256）。對外只有閘道的 `$PORT`，Render 提供 TLS，
瀏覽器連 `wss://<服務>.onrender.com/socket/<port>`。新前端的靜態網站另放 Cloudflare Pages
（前端分支 `deploy/cloudflare-render/README.md`，`--gateway` 填這個服務的網址）。

| 設定 | 值 |
| --- | --- |
| Runtime | Docker，`dockerContext ./server-rs`，`dockerfilePath ./server-rs/deploy/render/Dockerfile` |
| 健康檢查 | `/healthz` |
| `UNLIGHT_DB` | 資料庫 URL，例如 `supabase://postgres.<ref>:<密碼>@<pooler>.pooler.supabase.com:6543/postgres`。密碼只放在 Render 環境變數 |
| `ALLOWED_ORIGIN` | 前端頁面來源（空白分隔多個），其他來源的 WebSocket 一律 403 |
| `UNLIGHT_CONSTDATA_ENCRYPTKEY`、`UNLIGHT_IMAGEFILE_HASHKEY` | 原版 `script/constdata_keys.rb` 的兩把鍵（各 48 位十六進位亂數），登入時送給客戶端 |
| `GATEWAY_FLAGS` | 預設 `--match-channel --raid` |

- 連接埠照前端 `tools/legacy-server/run.py`：Auth 12001、Lobby 12002、Data 12003、Game 12004、Quest 12005、
  GlobalChat 12020、Match 12016、Chat 12010、Watch 12080、Raid 12050／12070／12090／12100。服務同時啟動
  （原版的 Daemons 啟動腳本也是立即返回；每個服務啟動時清空 memcached，最多讓之後少一次快取命中）。任何一個行程結束，容器就結束，由 Render 重啟。
- Match 需要 `channels` 一列（host `0.0.0.0`、port 12016，duel/chat/watch 指向 127.0.0.1 的 12004／12010／12080），
  和前端 `match-channel-fixture.rb` 相同。資料庫沒有這一列時大廳沒有對戰頻道。
- 記憶體：13 個服務約 260 MB、閘道約 50 MB，放得進免費方案的 512 MB。`TOKIO_WORKER_THREADS=2` 限制執行緒數。
- 啟動時 Quest／Game／Raid／Watch 載入 CPU 牌組改成批次查詢（`CpuDeckPreload`，結果與逐筆查詢相同），
  載入模型時也先用一次查詢確認所有資料表與欄位都在（都在就不必逐表查），所以伺服器和資料庫不在同一區域也能很快啟動。遊戲中的每個指令仍是逐筆查詢，跨區會增加延遲。
- 免費方案閒置 15 分鐘會休眠，下一次連線要等容器重新啟動（約一分鐘）。
