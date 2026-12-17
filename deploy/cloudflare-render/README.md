# 新版前端部署：Cloudflare Pages 加 Render 閘道

新版前端（`/source-login/`）可以拆成兩部分部署。頁面、程式、素材和遊戲主資料都是靜態檔，放在 Cloudflare Pages。瀏覽器到後端的 WebSocket 由閘道轉成 TCP，閘道和後端放在 Render，對外只開 wss。原版 Flash 不在這個部署範圍內。

| 部分 | 位置 | 內容 |
| --- | --- | --- |
| 靜態網站 | Cloudflare Pages（`<project>.pages.dev`） | `build_static.py` 的輸出，約 10,600 個檔案、930 MiB，最大單檔 7.3 MiB |
| 閘道 | Render Web Service | `serve.py --gateway-only`，只有 `/socket/<port>` 與 `/healthz` |
| 後端 | 與閘道同一個容器（之後加入） | 原版連接埠的 TCP 服務 |

遊戲行為不變。靜態檔是 `serve.py` 自己的路由逐一匯出的位元組。`/api/*` 目錄查詢改由頁面內的 `web-client/static-api.js` 從 `static-api/*.json` 回答，驗證規則與回應內容照抄 `serve.py` 的處理函式。`check_static_api.py` 會把 5,400 多個查詢（含錯誤輸入）同時送給兩邊比對。

## 1. 建置靜態網站

需要固定版素材鏡像（`tools/legacy-build/build.sh` 產生的 `assets/public`）和解碼 WASM。

```bash
rustc --edition=2021 --crate-type=cdylib --target=wasm32-unknown-unknown -O -C strip=symbols \
  source-login/swf-bitmap.rs -o /tmp/asset-decoder.wasm
python3 -B tools/legacy-web/build_static.py --out /tmp/unlight-pages \
  --assets /tmp/unlight-legacy-build/assets/public --source-login-wasm /tmp/asset-decoder.wasm \
  --server-offset 0 --match-channel --raid \
  --gateway wss://unlight-gateway.onrender.com/
```

- `--gateway` 是 Render 服務的 wss 網址。頁面所有 WebSocket 都連到 `<gateway>socket/<port>`。
- `--server-offset`、`--match-channel`、`--raid` 要和閘道一致。它們決定 `config.xml` 與 Match 頻道設定的內容。
- `--base-path /sub/` 讓網站放在子路徑。輸出目錄對應網址，所以檔案會在 `<out>/sub/`。Pages 的 `*.pages.dev` 本來就在根目錄，用預設 `/` 即可。
- 建置會檢查 Pages 免費版限制（每站 2 萬個檔案、單檔 25 MiB），超過就失敗。
- `_headers` 帶與 `serve.py` 相同的 CSP，`connect-src` 加上閘道來源。`_redirects` 把 `/` 導到 `/source-login/`。
- 全螢幕新版介面（`fluid/`）一併匯出到 `/fluid/`（`fluid/dev/` 的模擬頁除外）。它是同一批素材與同一個閘道上的第二個頁面：`/source-login/` 的輸出檔案不因它改變，`_headers` 只在最後多三條 `/fluid/` 自己的規則。兩個介面在瀏覽器裡互不影響：`fluid/boot.js` 把設定存在自己的 `unlight.fluid.…` 名稱下，並為 `/fluid/` 註冊自己的 Service Worker（`fluid/sw.js`，不處理任何請求），所以原版介面的語言美術替換（`source-login/i18n-sw.js`）不會作用到新版頁面，新版也不會動到原版的設定。帳號與後端是同一個。
- 第二版全螢幕介面（`fluid2/`，source-login 程式的複本，只改版面）匯出到 `/fluid2/`，只放它自己的程式檔（js、css、html、manifest）。其餘 `/fluid2/…` 路徑由 `_redirects` 以 200 改寫成 `/source-login/` 同名檔案（每個素材目錄一條規則），素材只存一份。它的語言美術 Service Worker 是 `fluid2/i18n-sw.js`（範圍 `/fluid2/`），設定存在 `unlight.fluid2.…`。
- `_headers` 讓素材、音效與 `static-api` 目錄 10 分鐘內直接用瀏覽器快取，之後先用快取再背景確認（Pages 預設每次都要確認）。模組與頁面維持預設，部署後立即生效。
- 各階段預先載入的清單是 `source-login/preload-manifest.json`，做法見 [qa.md 6. 進場前預先載入](../../docs/playtest/flash-parity/qa.md#6-進場前預先載入2026-12-12)。

素材預設全部放在 Pages，不需要 R2，也不需要自己的網域。

### 備案：大型素材放 R2

若之後檔案數或大小超過 Pages 限制，可以把教學動畫（約 480 MiB、1,569 個檔案）移出 Pages。

```bash
python3 -B tools/legacy-web/build_static.py --out /tmp/unlight-pages --r2-out /tmp/unlight-r2 \
  --asset-base https://unlight-assets.<account>.workers.dev/ ... （其餘同上）
```

`--r2-prefix` 可指定移出的目錄，預設是 `source-login/lobby-tutorial-art/` 和 `source-login/onboarding-tutorial-art/`。`--r2-out` 的內容上傳到儲存桶，頁面裡這些目錄的網址會改成 `--asset-base`。CSP 會加上這個來源。儲存桶前面要有允許 Pages 來源讀取的 CORS 規則，因為教學的 JSON 是用 fetch 讀的。不買網域又不想公開 R2 端點時，可以在 R2 前面接 `*.workers.dev` 的 Worker，由 Worker 檢查 `Origin`／`Referer` 再回傳檔案。

## 2. 本機預覽

`preview_static.py` 依 Pages 的方式提供輸出目錄：目錄回 `index.html`，套用 `_headers` 與 `_redirects`，沒有檔案就是 404。

```bash
python3 -B tools/legacy-web/build_static.py --out /tmp/unlight-preview ... --gateway ws://127.0.0.1:4501/
python3 -B tools/legacy-web/serve.py --gateway-only --port 4501 --server-offset 7900 --match-channel --raid \
  --allow-origin http://127.0.0.1:4500
python3 -B tools/legacy-web/preview_static.py /tmp/unlight-preview --port 4500
```

開啟 `http://127.0.0.1:4500/source-login/`。

## 3. 閘道（Render）

`Dockerfile.gateway` 只含 `serve.py` 與它匯入的 `source_stage_art.py`，用 `--gateway-only` 啟動。設定都走環境變數：

| 變數 | 用途 |
| --- | --- |
| `ALLOWED_ORIGIN` | Pages 來源，例如 `https://unlight.pages.dev`。多個以空白分隔。其他來源的 WebSocket 一律 403 |
| `SERVER_OFFSET` | 後端 TCP 連接埠偏移，預設 0 |
| `BACKEND_HOST` | 後端主機，預設 `127.0.0.1`（同容器） |
| `GATEWAY_FLAGS` | 預設 `--match-channel --raid`，轉送 Match 頻道與 Raid 的連接埠 |
| `PORT` | Render 指定的監聽埠 |

`render.yaml` 是對應的 Blueprint（免費方案、Docker、健康檢查 `/healthz`）。TLS 由 Render 處理，瀏覽器用 wss 連線。素材都由 Pages 送出，Render 只承擔遊戲封包。

本機已驗證：容器指令在只有這兩個檔案的目錄可以啟動，不在白名單的來源得到 403，白名單來源完成 WebSocket 升級，未開放的連接埠得到 404。

`serve.py` 平常的 `--native` 模式也可以加 `--allow-origin`，讓本機以外的頁面來源連線。

## 4. 驗收

- `check_static_api.py --site <out>`：`serve.py` 與靜態目錄的全部 `/api` 回答逐一相同（建置要用 `--base-path /`）。
- 既有實跑檢查：建置加 `--test-route-probe`（只供測試，不可部署），`preview_static.py` 加 `--checker-api <serve.py 來源>`。檢查腳本自己的 `/api` 讀取由 `serve.py` 回答；頁面的 `/api` 仍從靜態目錄回答，只是先送一個探測請求，讓會攔截或延遲 `/api` 的故障注入步驟照常運作。頁面若繞過靜態目錄直接讀 `/api`，預覽伺服器會回 404 並記錄。
