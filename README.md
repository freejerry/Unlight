# Unlight 新版前端：Cloudflare Pages 部署內容

由 `codex/unlight-source-login` 的 `tools/legacy-web/build_static.py` 產生（閘道 wss://unlight-gateway.onrender.com/，偏移 0，含 Match 與 Raid）。Pages 專案直接發佈本分支根目錄，不需建置指令。

fluid2 的自動登入使用同源的 `/api/fluid2/session`。Pages Function 預設轉送到現有 Render 閘道，測試環境可設定 `FLUID2_SESSION_ORIGIN`。先部署支援裝置會話的 Rust 後端，再部署 Pages。舊閘道仍可使用帳密登入。

發佈新版 fluid2 時更新 `fluid2/index.html` 的 `unlight-fluid2-release` 版本。用戶端比對正式站的版本，並在大廳詢問是否更新。
