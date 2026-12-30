# Unlight 新版前端：Cloudflare Pages 部署內容

由 `codex/unlight-source-login` 的 `tools/legacy-web/build_static.py` 產生（閘道 wss://unlight-gateway.onrender.com/，偏移 0，含 Match 與 Raid）。Pages 專案發佈本分支根目錄，建置指令為 `node stamp-fluid2-commit.mjs`，會把 `CF_PAGES_COMMIT_SHA` 寫入標題畫面。

fluid2 的自動登入使用同源的 `/api/fluid2/session`。Pages Function 預設轉送到現有 Render 閘道，測試環境可設定 `FLUID2_SESSION_ORIGIN`。先部署支援裝置會話的 Rust 後端，再部署 Pages。舊閘道仍可使用帳密登入。

發佈新版 fluid2 時更新 `fluid2/index.html` 的 `unlight-fluid2-release` 版本。用戶端比對正式站的版本，並在大廳詢問是否更新。

要啟用 fluid2 的 Sentry 任務診斷，在 Cloudflare Pages 的正式環境設定 `FLUID2_SENTRY_DSN`，值為 Sentry JavaScript 專案的 DSN。部署後，`/api/fluid2/diagnostics` 會把診斷事件轉送到該專案。診斷內容包括前一頁的任務階段、連線變化、背景切換、結算、頁面離開訊號，以及新頁的導覽類型。上報欄位限於事件代碼、版本、時間和限定範圍內的原始碼位置。
