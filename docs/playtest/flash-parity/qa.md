# 驗收基線與證據 · `cc2ef535b6d3416f3c5796d9ccbbf2e802e90151`

正式 native gateway 的 `/source-login/` 是固定舞台遊戲，啟動時需要解碼 Wasm。`/` 是原生診斷與試玩入口，`/replay/` 播放已提交的 Ruby 事件。原版 Ruffle gateway 在另一 HTTP 埠提供 `/`。登入、註冊、建角、新手指引、大廳、設定與第一張普通任務地圖在 `/source-login/` 同一 URL 切換。大廳有 14 個可懸停的原版美術位置，其中 5 個播放動畫。任務進入獨立舞台與 Quest 連線，Back 回同一登入的大廳。公告自動開啟，關閉後回到大廳標題。[固定舞台切換](../../../source-login/login.js) · [設定驗收](options-reference.md) · [任務驗收](quest-pve.md)

| 範圍 | 有效證據與判讀 | 原件 |
| --- | --- | --- |
| 原版標題基線 | 未加相容補丁的 `Unlight.swf` SHA `2a375905…ddc44`，SWF10 AS3、780×680、24 FPS。Chromium 156／Ruffle Web `0.8.0+2026-11-19`／ANGLE SwiftShader，900×760 視窗、DPR1，保留 780×680 合成舞台與同一次執行的 JSON。約 4.02 秒只捕捉 18 張縮圖、17 次變化，量到的是當次軟體渲染取樣。`29-browser-panel-current` 的面板則是已修正的相容執行檔 `602db88d`。 | [原版畫面與出處](/workspace/shared/unlight-web-port/fixed-stage-audit/01-original-swf-title-provenance.json) · [合併版對照](../README.md#L37) · [面板畫面來源](../README.md#L65) |
| 原版玩家操作 | Ruffle Desktop 有登入、開場、建角、起始牌、教學、大廳、魔女山谷、首戰至通關序列。瀏覽器相容版另有公告、任務提示、攻防與首戰通關，實際 Ruby／SQLite 確認庫存移除、通關進度和獎勵。舊版各次骰點、獎勵及畫面狀態依該次試玩。 | [桌面序列](../README.md#L5) · [瀏覽器相容版首戰](../README.md#L21) |
| 固定標題與音訊 | `check_source_login.py` 在 Chromium／SwiftShader 驗證 780×680、置中、預設 XML 三則、登入編排與按鈕、空欄本地錯誤、真 Ruby 未註冊拒絕、模態遮罩與焦點。SHA 核對標題音樂及按鈕／警示 MP3，Web Audio 探針驗證播放。嚴格 autoplay Chromium 逐一走空白舞台、欄位、鍵盤、觸控、專用按鈕、初始載入時觸控六條路徑，另有允許無手勢的設定。CDP 讀值明確 `userGesture: false`，載入預熱驗證靜音增益。獨立 MP3 HTTP 測例核對實際音檔推進與解碼。其範圍是素材和播放。 | [正式腳本](../../../tools/legacy-web/check_source_login.py#L98) · [MP3 實測數據](/workspace/shared/unlight-web-port/source-assets-browser/04-original-mp3-playback.json) |
| 固定登入轉場、建角與大廳 | `cc2ef53` 兩個新測試帳號的正式 Chromium 腳本通過。第一位可以看到原玫瑰畫格，第二位維持減少動態效果。實際註冊及登入、創角、各段引導、四條原版連線、預設公告、任務空清單、裝備依 SQLite 配對、兩種 Canvas 拼裝像素，以及重新整理後直接入廳均已驗證。真 Lobby 回覆暫緩時，兩張 780×680 原玫瑰畫格確實不同，釋放後進入新手畫面。真 Auth `SC9` 暫緩與釋放後仍在標題。快速重新登入的瀏覽器畫格記錄沒有回閃到標題。延遲用 Playwright 暫緩實際回覆，完整正式腳本另在直接原版 socket 通過。 | [正式腳本](../../../tools/legacy-web/check_source_lobby.py) · [實際等待畫面](/workspace/shared/unlight-web-port/login-rose-transition/qa-01-held-lobby-rose-first.png) · [下一畫格](/workspace/shared/unlight-web-port/login-rose-transition/qa-02-held-lobby-rose-next.png) · [快速登入後](/workspace/shared/unlight-web-port/login-rose-transition/qa-05-rapid-relogin-lobby.png) |
| 大廳原版素材與時序 | 兩個實際 Ruby 裝備組合經 Canvas 290×450 拼裝，首次／再次登入對同一角色的像素一致。實測 AP 5/5、3 顆可免費對戰金星、頂框及右側 20px 灰階取樣、14 個指標切換和還原、任務鍵盤焦點。五段時序驗證實際 CSS 動畫和畫格邊界，襲擊 8 格、任務 48 格、對戰 120 格、牌組 35 格、道具 15 格入場加 45 格循環，皆為 24 FPS。對戰超過 16K 高的圖集第 0／105 格另經 Chromium 可見合成像素核對。 | [實際大廳](/workspace/shared/unlight-web-port/lobby-hover-timing/qa-live-lobby-idle-780.png) · [任務懸停](/workspace/shared/unlight-web-port/lobby-hover-timing/qa-live-quest-hover-780.png) · [對戰第 105 格](/workspace/shared/unlight-web-port/lobby-hover-timing/qa-duel-frame-105.png) · [AP 與金星](/workspace/shared/unlight-web-port/lobby-hover-hud/03-ap-and-three-gold-stars.png) |
| 其他原生路徑 | `/` 以 `check_native_browser.py` 驗六項 KeepAlive、面板像素與圖形備援，以 `check_native_session.py` 驗真 SRP、啟動及部分資料操作。歷史 320 CSS px 資料包含自然 180 秒搜尋、原版戰鬥與結算等，適用於該批 `/` 診斷試玩證據。`/replay/` 以 `check_native_replay.py` 驗 68 筆既有事件、播放與鍵盤。Rust 搜尋歷史另有 `/api/searches` 服務與 `check_native_deadlines.py`，遊戲搜尋以 Ruby 為準。 | [原生功能／指令](../../../web-client/README.md#L83) · [歷史 180 秒及首戰證據](../README.md#L349) · [固定資料](../../../tools/legacy-server/fixtures/trace-2026.json) |

## 移植與驗收 SOP

### 1. 定範圍與原版基準

先記下正式遊戲入口、要交付的操作和預期結果，依這一輪指定的範圍施工。從對應的 ActionScript、原始素材與 Ruby 規則列出這次會影響的版面元素、狀態及轉場，沿用固定的繁中 780 × 680 基準。既有證據能回答這次的問題就直接引用，行為或基準版本有疑義才補擷取或實跑。原始設計、相容執行結果及使用者指定的偏差分開記錄。 [對照版本](../flash-parity.md#對照版本與證據)

客戶端移植以 `015d92e` 的原版 Ruby 程式、遊戲規則與封包為準。先依原有協定完成新版客戶端。遇到原版缺陷或協定限制就記入驗收矩陣，後端修正需另取得使用者同意。測試環境所需的相容調整只套用於隔離執行副本，並記明所用版本和補丁。

### 2. 移植並驗收

沿用原始素材和既有元件，接進 `/source-login/` 的正式流程。來源盤點、素材、畫面和協定可獨立施工時，分派子代理並先約定共用介面與檔案。主代理從正式入口試玩更動路徑。建置、相容補丁或試玩入口有變動時，先在實際提供給玩家的入口核對新版資源或 SWF 的版本。

| 這次改到的行為 | 驗收方式 |
| --- | --- |
| 版面、字體或命中區 | 用原版同一狀態的截圖比對更動處，實際操作受影響的控制項。若內容、選取順序或共用面板尺寸會改變版面，另驗能重現差異的狀態。 |
| 素材或名冊 | 核對實際能取得、出場或點亮的項目是否載入正確素材。分別記錄缺檔、預留卡位及發放或活動條件待確認的項目。 |
| 動畫、轉場或音效 | 以畫面狀態或事件為取樣依據，核對開始、交接及結束時點。單張圖無法呈現差異時，補短片或事件取樣。涉及自動播放時，先驗沒有使用者手勢的載入。 |
| 新流程的服務串接、伺服器寫入或連線交接 | 從正式入口連隔離 Ruby 實跑。寫入核對回覆與前後存檔。涉及雙方狀態時用兩個帳號，有延遲或重複寫入風險時才暫緩真回覆，並確認目標回覆在放行前確實未送達。 |

先用現有測例。修缺陷時，實作前留下能重現的畫面、操作或測例，修完用相同條件確認。自動檢查要核對實際命中的元件、事件及整體結束狀態。隨機性使問題難以重現時才固定牌組、洗牌或骰點，讓 Ruby 執行判定及寫入。能用既有封包重播驗明的局部狀態，直接重播。 [指定狀態重播](#直接重播指定戰鬥狀態) · [隔離環境](#可重跑的隔離環境)

### 3. 記錄結果並交付

在驗收矩陣更新受影響的項目，記下實際核對或跑過的範圍、已知差異與重跑入口。附能看出差異的對照圖，封包或存檔結果只保留支撐驗收判定的部分。 [驗收矩陣](../flash-parity.md) · [高低骰雙帳號實跑及重跑方式](/workspace/shared/unlight-web-port/flash-parity/multiplayer-source/native-duel-reward-items/README.md)

提交前核對暫存差異。客戶端移植用 `git diff --exit-code 015d92e -- app/server` 核對 Ruby 原版程式。交付時列出提交雜湊及所在分支。推送完成後以 `git ls-remote` 核對遠端指向，再附 GitHub 提交連結。提供試玩或介面操作指引時，以已核實的網址、可達入口及目前介面文字為準。 [歷史提交與回歸檢驗](sop-audit.md)

### 4. 收尾摘要（2026-12-10）

使用者與協調者同意前端收工，下列為交付時的狀態。工作分支 `codex/unlight-source-login`，`app/server` 與原版 `015d92e` 無差異。

**完成範圍。** 進度矩陣（[flash-parity.md](../flash-parity.md)「完成狀態」）七列都已實跑：標題、註冊、建角、教學與大廳；共用渲染、字型與音訊；大廳功能、選項、社交、商店、暗房、牌組、合成與成長；任務、探索、PvE 與報酬；圖書館及故事；多人對戰（1vs1、3vs3、快速配對、觀戰）與襲擊；環境與測例。各項以隔離原版 Ruby 實跑，並在 Flash（Ruffle）同場對照。對戰動畫的先後順序以 Flash 命令佇列紀錄逐段對照。新版也在 Rust 後端跑完整套驗收（A 30、B 32、C 67、D 16 項）。

**動畫的對齊標準（使用者 2026-12-09 決定）。** 只要求位移、總時長、緩動、先後順序及看得到的狀態與 Flash 一致，不追逐格時序。先前依 libspark Thread 步數補上的畫格空檔都已移除（bdf41b7d、1ca45a8d），保留排隊順序與時長參數。詳見 [command-frames.md](command-frames.md)。

**刻意不同於 Flash 的地方（使用者要求）。** 九宮格面板、大廳狀態列字級、好友邀請窗 260×180、大廳公告的正常排版。

**無法完成的項目與原因。**

| 項目 | 原因 |
| --- | --- |
| 82 個卡面 SWF（124 張卡，多為一般流程拿不到的轉生 Lv2–5 與角色專用武器）、185 支技能特寫（183 支 EX）、劇情 5 與 8 號、4 個語音檔 | 原版素材鏡像與已查的公開來源都沒有這些檔案，無從移植。見 [missing-card-art.md](missing-card-art.md)、[renderer.md](renderer.md)、[multiplayer.md](multiplayer.md)。 |
| 實體高 DPI 螢幕、多種瀏覽器、實體觸控與 GPU、實際喇叭的混音 | 雲端環境只有 Chromium 軟體渲染、模擬觸控與無音訊裝置，需要實體設備驗收。 |
| 以真正 Adobe Flash Player 逐格比對毫秒級時序 | 雲端只有 Ruffle，每秒 2 至 3 格；且依上述決定不再要求逐格。 |

### 5. 靜態部署（2026-12-10）

使用者要把新版前端放在 Cloudflare Pages，閘道與後端放在 Render，素材全部放 Pages（不買網域、不開公開 R2）。`tools/legacy-web/build_static.py` 從 `serve.py` 的路由逐一匯出靜態檔，`/api` 目錄改由頁面讀 `static-api/*.json`；`serve.py --gateway-only --allow-origin` 只提供閘道。做法與指令見 [部署說明](../../../deploy/cloudflare-render/README.md)。

驗收：`check_static_api.py` 的 5,432 個 `/api` 查詢（含 39 個錯誤輸入）與 `serve.py` 完全相同。在隔離原版 Ruby 上，34 個既有案例（reg A 戰鬥 9、B 任務與大廳 10、C 圖書館、成長、合成與展廳 15）以 `serve.py` 版和靜態版（`preview_static.py` 加 gateway-only 閘道）各跑一次：靜態版 33 項通過；`q3ach` 兩版在同一行失敗（原本就會在 Ruby 失敗的項目）；`next-land` 只有 `serve.py` 版因未固定亂數的對戰沒在三回合內結束而失敗。Raid 與快速配對（閘道加 `--match-channel --raid`）：

| 案例 | serve.py 版 | 靜態版 |
| --- | --- | --- |
| raid-basic、raid-duel、raid-give、qbuffs-42、quick-cpu | 通過 | 通過 |
| quick-pvp | 等待按鈕穩定時逾時 | 通過 |

靜態版沒有一個頁面請求繞過 `static-api/` 直接讀 `/api`（預覽伺服器的紀錄為空）。


### 6. 進場前預先載入（2026-12-12）

使用者在正式網站發現對戰發完牌後卡面才出現，要求改成遊戲主機式的載入：進大廳、任務地圖和對戰前先載完該階段的素材，再顯示畫面。原版的做法：主程式 SWF（17.5 MB）內嵌了介面、卡面與戰鬥美術，由 Flex 預載器在標題前下載完；登入後 `Main.loadingStart` 的玫瑰一直顯示到大廳資料就緒（`LobbyView#initEntrance` 的 `loadingEnd`，再停 4 秒淡出）；`GameView#loading` 等每個圖層的 show thread 載入完才把對戰加到舞台。新版本來是各圖第一次用到才下載，所以補上同樣的階段：

- 原則（使用者 2026-12-12 決定）：觸發哪個功能，就在那時一次載完該功能要用的全部資源，載完才顯示；不在背景預先抓還沒打開的功能，以控管流量。同一次遊玩中載過的檔案不再重抓。
- `source-login/asset-preload.js` 依 `preload-manifest.json` 的分組載入，載入的圖片在整個頁面期間保留，之後場景用同一網址時直接取用記憶體。
- 登入 → 大廳：送出登入時開始載入大廳素材（`lobby`，91 個檔），玫瑰等它載完才換到大廳；最多等 30 秒。
- 任務 → 任務地圖：連線完成後，若地圖素材（`questMap`，61 個檔）還沒載完，顯示原版玫瑰等它。
- 對戰（任務、Match、Raid 共用 `prepareOpeningArtwork`）：開場前一次載完對戰素材（`battle`，778 個檔、11.2 MB，含戰鬥特效與結算）、音效、雙方角色的立繪、移動特寫與角色卡、所有行動卡與事件卡卡面、卡表查詢；Raid 另載 `raid` 零件。超過 0.4 秒才顯示玫瑰，最多等 20 秒。
- 刻意的差異：原版在任務地圖與對戰前沒有玫瑰（它的素材早已在主程式裡）。新版只在等素材超過 0.4 秒時才顯示同一朵玫瑰（`loading.swf`，黑底、1 秒淡入、0.3 秒淡出），這是使用者要求的載入畫面。
- 清單由 `tools/legacy-web/capture_preload_scenes.py`（實際登入、進任務、發牌並記錄每個請求）和 `build_preload_manifest.py`（加上各戰鬥索引列出的全部檔案，`--check-origin` 確認閘道都提供）產生。換了場景素材後重跑兩者。
- Cloudflare Pages 預設對每個檔案回 `max-age=0, must-revalidate`，第一次使用都要多一次往返。`build_static.py` 的 `_headers` 對素材、音效與 `static-api` 目錄改為 10 分鐘內直接用快取，之後先用快取、背景再確認（`stale-while-revalidate`）。模組與頁面維持預設，部署後立即生效。

驗收（隔離原版 Ruby，Chromium 模擬每個請求加 200 ms、4 MB/s）：改前發牌後要再等 4.8 秒卡面才畫出，改後為 0；手牌卡面在發牌當下即完整。第一次進對戰要先載完 11 MB：本機 HTTP/1.1 只有 6 條連線，模擬下從點地格到發牌由 15 秒變 33 秒；Pages 走 HTTP/2，實際等待以正式網站量測為準。同一頁第二場起不再下載。`check_source_lobby.py` 帳號與大廳流程、`--quest-start-user` 的第一次交戰與下一回合、478 個 node 測試都通過。

## PR #1 驗收腳本複查

PR #1 的四項涵蓋卡面插圖路徑、武器合成後的 Binder 順位、大廳素材與入口、五材料色階。修正在 `c77b34c`，館舍腳本的入口滑鼠移出在 `cb91293`。以 `958a4c5` 的六支已提交腳本，搭配原版 Ruby `015d92e` 和 Chromium 156.0.8078.79 實跑，六支均成功。PR 已關閉、未合併，其 head 僅新增舊追蹤文件。 [逐項驗收及重跑方式](/workspace/shared/unlight-web-port/flash-parity/pr1-qa/recheck-958a4c5/README.md) · [PR #1](https://github.com/freejerry/Unlight/pull/1)

## 直接重播指定戰鬥狀態

已知重現條件的戰鬥問題，先由隔離的原版 Ruby 模型產生可重複的正例與對照封包。瀏覽器測例以測試專用的代用傳輸取代連線，直接掛載正式戰鬥舞台及正式協定處理器。測例對照送出的指令位元組，可以暫停在指定的原版回覆，檢查回覆前後的渲染、操作和時序。整段重播不需要登入或搜尋任務，便於核對單一差異。新協定、新場景入口與有寫入的功能另外使用隔離 Ruby 確認。 [原版測例擷取](../../../tools/legacy-server/capture_quest_jaime.py) · [瀏覽器重播](../../../tools/legacy-web/check_battle_fixture.py)

```bash
python3 -B tools/legacy-server/capture_quest_jaime.py --master /path/to/original/game_dev2.db
python3 -B tools/legacy-web/check_battle_fixture.py --validate-plan
python3 -B tools/legacy-web/check_battle_fixture.py --port 4390 --case both --screens /tmp/unlight-battle-fixture
```

第三條指令需要下方的 native gateway 提供原版資產。重播沿用正式舞台，fixture 只存在於 Playwright 開啟的頁面。先驗證正反例在同一回覆前保持相同，放行後才檢查結果差異。 [潔米正反例](../../../tools/legacy-web/fixtures/quest-jaime-move.json)

## 可重跑的隔離環境

以下由 `/workspace/Unlight-lobby-integrated` 執行，每個常駐程序各用一個終端機，重用同一組變數與證據目錄。先選未使用的埠。兩個 Ruby 執行副本共用唯讀主檔來源，使用各自 SQLite 與回環 Memcached、原始 `12001–12005`／`12020` 協定埠再加 offset。原版手動操作線的密碼由終端提示輸入，固定舞台腳本在隔離副本自行註冊。使用 Python 3.11+、aiohttp、Playwright、Chromium、Ruby 2.7.8 與固定 Gem。Rust 需要 `wasm32-unknown-unknown`。 [Ruby 啟動參數](../../../tools/legacy-server/README.md) · [固定舞台資源需求](../../../source-login/README.md)

```bash
export PATH=/workspace/.unlight-dev/ruby/bin:/workspace/.unlight-dev/sysroot/usr/bin:$PATH
legacy_tree=/workspace/.unlight-dev/legacy-build
source_revision=ee3862214624326ac830c4b363645efcb9156ec7
master_db="$legacy_tree/data-work/runtime-probe/data/game_dev2.db"
ruffle_web=/workspace/.unlight-dev/unlight-original-preview/ruffle
proof_dir=$(mktemp -d /tmp/unlight-parity-proof-XXXXXXXX)

# 兩個獨立 Ruby 執行副本，各自保持在前景。
python3 -Bu tools/legacy-server/run.py serve --revision "$source_revision" \
  --port-offset 7900 --work-dir "$proof_dir/native-ruby" --master "$master_db"
python3 -Bu tools/legacy-server/run.py serve --revision "$source_revision" \
  --port-offset 7950 --work-dir "$proof_dir/original-ruby" --master "$master_db" \
  --playtest-user parityqa

# 獨立 native 和原版 HTTP 入口，各自保持在前景。
source modern/rust-env.sh
rustc --edition=2021 --crate-type=cdylib --target=wasm32-unknown-unknown -O -C strip=symbols \
  source-login/swf-bitmap.rs -o "$proof_dir/asset-decoder.wasm"
python3 -Bu tools/legacy-web/serve.py --native --port 4390 --server-offset 7900 \
  --assets "$legacy_tree/assets/public" --source-login-wasm "$proof_dir/asset-decoder.wasm"
original_swf="$legacy_tree/client-work/dist/Unlight.swf"
python3 -Bu tools/legacy-web/serve.py --port 4391 --server-offset 7950 \
  --client "$original_swf" --assets "$legacy_tree/assets/public" --ruffle "$ruffle_web"

# 原版啟動／資產／六個 Ruby 端點 / 可見畫格，及 native 實際固定舞台。
python3 -Bu tools/legacy-web/check_boot.py 4391 --expected-swf "$original_swf"
python3 -Bu tools/legacy-web/check_relay.py 4391
python3 -Bu tools/legacy-web/check_browser.py --port 4391 --original-swf --software \
  --screenshot "$proof_dir/original-title.png" --frame-report "$proof_dir/original-cadence.json"
python3 -Bu tools/legacy-web/check_source_login.py --port 4390 --screenshot "$proof_dir/native-title.png"
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database "$proof_dir/native-ruby/app/server/data/game_dev2.db" --screens "$proof_dir/native-lifecycle"
```

相容 SWF 對照須另標明同一台機器目前的 `Unlight-local-runtime.swf` 為 `263647832e0132f07a17f1d547913dab8c45a26ffff2b9ceace6fd428c8103b9`，與 `602db88d` 歷史畫面來源不同。原版 SWF 的完整 SHA 為 `2a375905f3effc06476cd99f578f48d3040a2e9eecbbc6cfd33ce5d5f34ddc44`。素材版本 `0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e`。原版首戰可在新副本的 `--playtest-user` 加 `--playtest-first-quest`，兩端配對可用相同 `--news` 檔案。固定標題預設三則斷言需保留預設 XML。 [SWF 建置版本](../../../tools/legacy-build/README.md) · [原版量測、首戰及相容版設定](../../../tools/legacy-web/README.md)

若用稀疏 checkout 跑登入及建角驗收，先核對閘道提供 `source-login/regist-art` 清單內的序章 WebP。首段讀取或解碼失敗時，遊戲會提前進入名稱頁；此時驗收等待序章的步驟會逾時。完整資源的隔離閘道已核對清單內 82 個檔案的 HTTP 與雜湊，以及八段序章的解碼。 [預檢重跑與實測](/workspace/shared/unlight-web-port/flash-parity/pr1-qa/recheck-12ce402f/prestory-gateway-ffeab94a.txt)

### 重跑大廳 AP 懸停與到期

在新的隔離 Ruby 副本以 `--playtest-user apqa --playtest-first-quest` 準備角色，確認起始 AP 為 `4/5`。將該測試帳號的密碼置於只有擁有者可讀的檔案，再啟動上例的新版 gateway。測例使用原版回復間隔，以 Ruby 模型調整測試角色的起算時間，再接收實際的分鐘和秒數回覆。原版服裝資料會把間隔限制在 1,800 秒以內，小時格式依 ActionScript 保留。測例只接受 `run.py` 建立的隔離資料目錄。[隔離測例](../../../tools/legacy-web/check_source_lobby.py)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database "$proof_dir/native-ruby/app/server/data/game_dev2.db" \
  --refresh-user apqa --refresh-password-file "$proof_dir/apqa-password" \
  --screens "$proof_dir/native-ap-recovery"
```

核對懸停、滑出及鍵盤操作都不觸發 AP 查詢，在同一條 Lobby 經設定返回重新取得短倒數，然後讓倒數自然到期。暫緩真 `SC17`，驗證 Ruby 已保存 5/5、固定舞台仍為 4/5，放行後才更新滿值文字、心形和數字。保留四條原有登入連線以及當場角色的裝備。[大廳 AP 規格](lobby-views.md#大廳-ap-懸停與到期)

### 重跑任務地圖的庫存及返回

一般 `check_source_lobby.py` 包含新角色進入魔女山谷、MAP 選區、搜尋預覽、兩方向十步 BGM 淡出與 Back。要驗已發現、搜尋中兩筆真庫存，以及暫緩真的 Quest 認證後取消，建立另一個隔離副本並以 `--playtest-user questqa --playtest-first-quest` 準備角色。以下程式先驗證登出及原始單筆庫存，使用相同 Ruby 模型增加搜尋中項目。[原版任務模型](../../../app/server/src/model/avatar.rb#L2798)

```bash
repo="$PWD"
server_dir="$proof_dir/native-ruby/app/server"
(
  cd "$server_dir"
  UNLIGHT_LEGACY_STAGE="$server_dir" ruby - "$repo/tools/legacy-server/isolated_server" questqa <<'RUBY'
$SERVER_NAME = 'quest-scene-qa'
require ARGV.fetch(0)
include Unlight
player = Player.first(name: ARGV.fetch(1))
abort 'Expected a signed-out fixture' unless player && (player.state & 3) == 0
avatar = Avatar.first(player_id: player.id)
rows = avatar&.avatar_quest_inventories&.map { |row| [row.quest_id, row.status] }
abort 'Expected the first-quest fixture' unless avatar&.energy == 4 && rows == [[1, QS_NEW]]
abort 'Could not create pending search' unless avatar.get_quest(1, 10) == 0
RUBY
)
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database "$server_dir/data/game_dev2.db" \
  --quest-user questqa --quest-password-file "$proof_dir/questqa-password" \
  --screens "$proof_dir/native-quest-map"
```

### 重跑即時任務搜尋

執行上方的一般 `check_source_lobby.py`。測例建立空庫存的新角色，進魔女山谷選 `0分`，驗證取得視窗、任務名稱、AP 從 5/5 到 4/5 和 SQLite 的唯一新任務。關閉取得視窗後確認鍵盤焦點回地標，Back 回大廳時只關閉該 Quest 連線。紀錄的 Quest 封包包含一次 `CS5`，相應回覆順序為 `SC4`、`SC6`，最後 `CS2` 正常關閉。[可重跑測例](../../../tools/legacy-web/check_source_lobby.py)

### 重跑定時任務搜尋

1. 用 `--revision 015d92e` 啟動隔離 Ruby，為原版與新版各準備測試角色。空庫存進魔女山谷，先選 `0分` 並確認取得。選 `3分` 再按 OK。以原版效率 100% 為條件，記錄 Ruby 的 `find_at`、持有 ID、當前 AP 和清單容量。等候列應為資料庫狀態 4，對外任務 ID 為 0。
2. 保留遊戲舞台及相同 Quest 連線，等待實際 180 秒。觀察到期檢查 `CS17` 的送出時間，以及 Ruby 回覆的同一持有 ID、NEW 狀態和真正任務 ID。畫面只更新這一列，AP 維持 3/5、庫存維持 2/4。Back 返回大廳後，其他四條連線仍應存活。
3. 以尚未到期的新搜尋再跑一次。倒數中先 Back 回大廳，再進任務。確認同一筆等待列，然後重新登入並再進入。記錄重登入後到期查詢的時間，須在原始 `find_at` 之後，並且只送一次 `CS17`。測試自然到期時保留原本 Ruby 時鐘。需要測遺失回覆時，可在測試瀏覽器暫緩原始回覆，查核 SQLite 並驗證再登入的對帳結果。[原始倒數發送](../../../app/client/src/view/scene/quest/QuestItem.as#L350) · [Ruby 到期判斷](../../../app/server/src/model/avatar_quest_inventory.rb#L110) · [完整原版操作及封包](/workspace/shared/unlight-web-port/flash-parity/quest-search/README.md)

### 重跑任務詳情與牌組切換

使用上面的完整 `check_source_lobby.py` 命令，以 `--screens` 保存固定 780×680 圖。兩位原版 Ruby 新角色各實際搜尋落日大蝙蝠，核對 NEW 點下時已展開詳情、狀態只依相符回覆變動。暫緩後放行的案例驗證地形滑入／移出、左上返回與重開、實際牌組循環和 BGM 播放延續。模擬遺失的案例在原始真回覆到達時略過轉交，驗證同次開啟不重送，回大廳再進任務由原版清單回播復原。最後比對 Quest 與 Lobby 的實際封包、SQLite、AP 和右上 Back 後的四條連線。[瀏覽器測例](../../../tools/legacy-web/check_source_lobby.py) · [原版操作與畫面](/workspace/shared/unlight-web-port/flash-parity/quest-details-original/README.md)

### 重跑開始任務與首格入場

在隔離 Ruby 副本備好已有角色、AP 5/5、魔女山谷進度 0/3、空任務清單的測試帳號。對照用角色由原版 `Avatar.regist` 選配件 `[2,12,26,38]`、起始牌 `[21]` 和教學標記 14。Deck 1 有該卡，Deck 2 及 3 由原版建立為空牌組。讓 gateway 載入包含舞台 11 和卡面檔案的素材，再執行同一個測試腳本。

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database "$proof_dir/native-ruby/app/server/data/game_dev2.db" \
  --quest-start-user queststart --quest-start-password-file "$proof_dir/queststart-password" \
  --screens "$proof_dir/native-quest-start"
```

用不同的全新隔離測試角色加 `--quest-start-fault start` 或 `--quest-start-fault land` 重跑，以暫緩實際 Ruby 回覆驗證結果不明的狀態。首格案例放行 `SC128` 和 `SC37`，保留棋子的權威座標，缺少 `SC40` 時不會切到對戰畫面。[原版完整步驟和封包](/workspace/shared/unlight-web-port/flash-parity/quest-start-original/README.md) · [新版腳本](../../../tools/legacy-web/check_source_lobby.py)

### 重跑首戰開場、抽牌與首次移動畫面

上一節的一般測試會從首格繼續進入戰鬥。完成開場後只發一次無參數 Quest `CS22`。測試暫緩 Ruby 的真 `SC46`，用實際 `SC44–45` 核對 Draw 的手牌及對手牌背已到位，計時與出牌仍鎖定。放行後核對牌 ID、方向與張數，並以遮蔽的 `SC61–62` 核對 CPU 手牌和桌上的牌背。另驗生命、60 秒畫面計時、階段音、發牌聲和戰鬥 BGM。

以另一位全新隔離角色加 `--quest-start-fault ready`。保留 `SC43–45`，暫緩 `SC46` 至結果無法確認。接著放行同一份 Ruby 真回覆，確認未重送 Ready，畫面保留已發的牌供查看，出牌、方向和計時仍鎖定。正常與遺失兩例都核對 AP、牌組鎖和同一條 Quest。 [新版逾時畫面](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/lobby-ready-fault/17b-ready-uncertain.png) · [原版實跑及封包](/workspace/shared/unlight-web-port/flash-parity/quest-opening-original/README.md) · [自動驗收](../../../tools/legacy-web/check_source_lobby.py)

### 重跑首回合移動

同一組 `--quest-start-user` 指令接續驗首回合。點方向、用鍵盤旋轉手牌、出牌、用鍵盤旋轉桌上牌、收回、依新索引再次出牌並按 OK。依序暫緩並放行 Ruby 真 `SC60`、`SC63`、`SC61`、`SC62`。只在各自成功回覆後更新畫面。確認鍵盤焦點及牌片位移期間舞台的內部捲動維持為零。按 OK 後先放行 `SC47`，待 `SC48` 才顯示實際距離、先手、出牌方向和點數，並核對雙方牌面 56×86 及在桌面的座標。

以另一位全新角色加 `--quest-start-fault move`。在 Ruby 接受出牌後先擋住本方 `SC61`，確認桌面維持先前狀態。直到結果無法確認後才放行遲到的原始封包，核對畫面、重送次數、同一條 Quest 和 SQLite 的任務狀態。驗原版逾時則自首回合開始完整等待畫面 60 秒，核對沒有任何指標動作也只發送一次 `CS26`。[實機腳本](../../../tools/legacy-web/check_source_lobby.py)

### 重跑原地回血與粒子

新的隔離測試角色以原版搜尋取得魔女山谷 Q1，Deck 1 只有古魯瓦爾多 #21。在原版持有任務設置 `[1,0,0]` 起始傷勢。固定該場 Ruby 初始亂數種子 32，從原版格 201 進入舞台 11，確認 `SC37` 的對手是蝙蝠 #1004。選「原地」並空桌確認，分別暫緩原版回傳的 `SC77`、`SC48`，核對粒子在 6/7 HP 時出現，血量之後變成 7/7。放行 `SC48` 後等待真實 `SC51`，確認攻防輸入開啟、粒子退場及留在同一條 Quest 連線。 [逐項規格](quest-pve.md#原地回血與粒子)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case move-heal \
  --port 4397 --database "$proof_dir/q1-ruby/app/server/data/game_dev2.db" \
  --user questheal --password-file "$proof_dir/questheal-password" \
  --screens "$proof_dir/q1-move-heal"
```

雲端工作區可使用兩份隔離測試包。各解壓至新 `/tmp` 目錄，新版目錄前綴為 `unlight-source-battle-move-heal.`，Flash 為 `unlight-original-q1-heal.`。於各自目錄建立 `allow-browser`，分別執行 `python3 -Bu battle.py` 或 `python3 -Bu run.py`。兩份測例使用相同種子、原版持有任務及傷勢，並各自建立測試帳號和資料庫。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-stay-heal/native-q1-fixture.tar.gz) · [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-stay-heal/original-q1-fixture.tar.gz)

### 重跑攻防技能回血

隔離角色以原版取得 Q1，裝備單張古魯瓦爾多 Lv3 #23，傷勢 `[2,0,0]`，以對局種子 4 進舞台 11 的蝙蝠 #1004。用原版牌序確認移動和首組防禦，暫緩真實 `SC56` 以驗技能特寫和音效。放行真實骰值，再於 3D 擲骰期間放行 `SC77(己方,2)`。核對比較時仍為 6/8，粒子在比較後出現，血量升至 8/8，並進入真正的下一組攻擊。 [逐項規格](quest-pve.md#攻防技能回血)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case combat-heal \
  --port 4397 --database "$proof_dir/q1-ruby/app/server/data/game_dev2.db" \
  --user questcombatheal --password-file "$proof_dir/questcombatheal-password" \
  --plan "$proof_dir/stock-plan.json" --screens "$proof_dir/q1-combat-heal"
```

可將新版測試包解壓到前綴為 `/tmp/unlight-source-battle-combat-heal.` 的新目錄，建立 `allow-browser` 後執行 `python3 -Bu battle.py`。封包資料和腳本已包入同一份測例。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-combat-heal/native-q1-fixture.tar.gz) · [原版 Ruby 牌序](/workspace/shared/unlight-web-port/flash-parity/quest-combat-heal/stock-plan.json)

繁中 Flash 測試包解壓到前綴為 `/tmp/unlight-original-q1-combat-heal.` 的新目錄。建立 `allow-browser` 後執行 `python3 -Bu run.py`。腳本固定原版 SWF、經實際滑鼠放置三張防禦牌，核對相同的骰值、回復與下一次攻擊。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-combat-heal/original-q1-fixture.tar.gz)

### 重跑回血事件卡

用原版牌組 API 把事件卡 #37 裝進 Lv4 古魯瓦爾多 #24 的藍槽。隔離角色以 Deck 1 進魔女山谷 Q1 首格，對局種子 3。驗收記錄 `SC45` 發出的實體牌 #943，翻轉兩面後於首組防禦出牌。暫緩真實 `SC77` 及 `SC84`，核對原版回復量、牌片離桌、使用音效和仍可操作的防禦階段，再放行真正的攻防結果。另以原版 `stock-move-plan.json` 與 `stock-full-plan.json` 驗收移動使用和滿血消耗。 [規格與畫面](quest-pve.md#回血事件卡)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case event-heal \
  --port 4397 --database "$proof_dir/q1-ruby/app/server/data/game_dev2.db" \
  --user eventheal24 --password-file "$proof_dir/eventheal24-password" \
  --plan "$proof_dir/stock-plan.json" --screens "$proof_dir/q1-event-heal"
```

新版測試包解壓至全新的 `/tmp/unlight-source-battle-event-heal-eligible.*`。防禦直接讀 `stock-plan.json`，移動或滿血以對應計畫取代該檔。Flash 測試包解壓至全新的 `/tmp/unlight-original-q1-event-heal-eligible.*`，使用固定繁中 SWF 與滑鼠操作防禦出牌。兩包都建立 `allow-browser`，再分別執行 `python3 -Bu battle.py` 或 `python3 -Bu run.py`。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-event-heal/native-q1-fixture.tar.gz) · [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-event-heal/original-q1-fixture.tar.gz)

### 重跑聖女玉座的致死變身

使用隔離 Q973 測試包的原版 Ruby、種子 0、Deck 1 `[30,10,40]`。測試資料將原版末格地形 20253 擺到第一個可點擊的位置，並設置敵方 39 點起始傷勢。手牌、骰點與變身由原版規則處理。比對正式地圖末格及此測例的封包時，差異只有進場請求 `CS16` 與對應的格位回覆 `SC128`。 [測試包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/projected-fixture.tar.gz) · [原版正式地圖末格封包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/wounded-0.json) · [首格測例封包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/projected-stock-transform.json)

將新版測試包解到前綴為 `/tmp/unlight-source-battle-q973-transform-projected.` 的新目錄，建立 `allow-browser` 後執行 `python3 -Bu battle.py`。該腳本使用 `--case q973-transform --plan stock-plan.json`。驗收分別暫緩真正的 `SC112` 與 `SC111`，接著放行完整的次回合封包組。核對舊角色降至 0 HP、左上同欄卡籤更新、創造主、玩家人偶淡出、王座 16、`bgm000.mp3` 延續，並檢查換景完成後才開放次回合 Move。 [戰鬥測例](../../../tools/legacy-web/check_source_battle.py#L3847)

同一 `q973-transform` 測例會從左上滑入兩種形態的卡籤並翻面，點 `PASSIVE` 讀取「創造主」，檢查完整原文換行、收合後保留頁籤、回到 `ACTIVE`，以及變身後新卡恢復預設主動頁籤。切換中原 Quest 連線維持同一組戰鬥指令。Q4 `presentation` 另檢查沒有被動技能的森林侏儒。 [卡背驗收紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-opponent-passive-details/native/battle-numbered-wire.json)

第一形態的繁中 Flash 卡背可單獨重跑。將測試包解到前綴為 `/tmp/unlight-original-q973-transform-projected.passive-retry.` 的新目錄，建立 `allow-browser` 並執行 `python3 -Bu run.py`。以原版回合開放封包和卡籤實際滑入畫面判定可檢視時點。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-opponent-passive-details/original-fixture.tar.gz) · [卡背對照](/workspace/shared/unlight-web-port/flash-parity/quest-opponent-passive-details/creator-passive-original-and-native.png)

繁中 Flash 測試包解到前綴為 `/tmp/unlight-original-q973-transform-projected.` 的新目錄，使用 `allow-browser` 和 `python3 -Bu run.py`。種子 3 的發牌和實際滑鼠出牌在首回合觸發變身。新版測例另外核對所載入的繁中來源雜湊及特寫第 29 幀的字幕，Flash 實拍保存為對照。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/original-flash-fixture.tar.gz) · [兩版繁中特寫](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/creator-tcn-original-and-native.png)

### 重跑戰場被動狀態標籤

將繁中 Flash 測試包解到前綴為 `/tmp/unlight-original-q973-transform-projected.badge-retry.` 的新目錄，建立 `allow-browser`，執行 `python3 -Bu run.py`。原版末格使用前節的隔離首格配置。測試確認首次 `SC115(false,7)`、滑入開啟、滑離收起及再次滑入，並量測實拍空框。新版同一 `q973-transform` 測例核對兩種形態的原始開啟封包、標籤及浮窗座標、完整效果文字和變身交接時的舊角色狀態。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-battlefield-passive/original-fixture.tar.gz) · [原版操作紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-battlefield-passive/original/wire.json)

Q1 玩家側的啟用、額外抽牌、停用和 Move 可離線回放。將 `replay.mjs` 與 `stock-001-off-wire.json` 放在同一目錄，執行 `node replay.mjs /path/to/Unlight`。回放直接載入該版本的新版 Quest 觀察器與原版封包。 [原版封包](/workspace/shared/unlight-web-port/flash-parity/quest-battlefield-passive/q1-model/stock-001-off-wire.json) · [回放程式](/workspace/shared/unlight-web-port/flash-parity/quest-battlefield-passive/q1-model/replay.mjs)

### 重跑聖女玉座第 18 回合存活變身

繁中 Flash 的隔離測例使用原版第 17 回合準備方式，雙方沿用原始 HP。第 18 回合實際點停留和 OK，核對 `SC48 → SC112(敵方,20011) → SC111(敵方,7) → SC115(敵方,7) → SC51(false)`，以及特寫、第二王座和防禦階段條。測試包解到前綴為 `/tmp/unlight-original-q973-transform-projected.living.` 的新目錄，建立 `allow-browser` 後執行 `python3 -Bu run.py`。 [測試包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/turn-18/original-fixture.tar.gz) · [實拍幀索引](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/turn-18/original/captured-frames.json) · [實跑封包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/turn-18/original/wire.json)

新版測例走原版 Ruby 第 1 至 18 回合。兩版隔離資料皆把原版末格地形 20253 移至首格。新版測例將玩家 #30 最大 HP 從 13 改為 512，讓他可存活至該回合。首領值維持 40→70，發牌、AI、骰值和受傷由原版規則決定。測試包解到前綴為 `/tmp/unlight-source-battle-q973-transform-projected.turn18.` 的新目錄，建立 `allow-browser` 後執行 `UNLIGHT_Q973_TEST_PLAYER_HP=512 python3 -Bu battle.py`。第 1 至 17 回合縮短瀏覽器演出，第 18 回合用完整動畫並核對同欄檢視和第一組骰點。 [測試包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/turn-18/native-fixture.tar.gz) · [原版模型全回合封包](/workspace/shared/unlight-web-port/flash-parity/quest-q973-transformation/turn-18/stock-plan-living-turn18.json) · [新版驗收腳本](../../../tools/legacy-web/check_source_battle.py)

### 重跑首回合第一組攻防

同一組 `--quest-start-user` 指令會從移動結果繼續。由當次 Ruby 的 `SC51` 和 `SC53` 選擇出牌權。依序放牌、收牌、再次放牌及按 OK，核對物理牌 ID、桌面與手牌索引。保留實際 `SC55` 並暫緩後續 `SC56`，檢查牌已揭露、生命值仍維持原數值。放行後核對實際兩組骰面、原始 WebGL 擲骰、命中聲、傷害和生命值。確認下一個階段的權威回覆已到達，首組操作只送一次。[實機腳本](../../../tools/legacy-web/check_source_lobby.py)

用另一位全新角色加 `--quest-start-fault combat`，在 Ruby 接受出牌後擋住本方 `SC65`。驗證遲到的回覆仍維持結果未確認、桌面和手牌未被提前改動，重按沒有重送，也不會發出成功移牌音。兩場使用同登入的 Quest 連線，並核對 AP、持有任務和牌組鎖。[原版實跑步驟](/workspace/shared/unlight-web-port/flash-parity/quest-combat-original/README.md) · [新版封包](/workspace/shared/unlight-web-port/flash-parity/quest-combat-live/qa-native-first-exchange-wire.json)

### 重跑戰鬥九項回歸

使用各自隔離的原版 Ruby、SQLite 和測試角色。`presentation` 使用原版已完成教學的古魯瓦爾多 Lv1、空地後的任務 4 和第二格的矮人 `[1001]`。測例固定搜尋種子 22 與該場 `MultiDuel` 初始種子 0，入場已有 1 點傷害。執行時確認牌庫、發牌、角色卡、滑入技能、移動、敵方蓋牌及雙方確認，最後以 Ruby 實際骰值完成任務並返回大廳。

此測例只對角色目錄 HTTP 請求注入兩次 503。收到真實 Ready 並進入抽牌後才放行第三次請求，確認左上卡籤出現，再於防禦階段檢視。擲骰時用實際畫面的合成像素分別核對飛行及落定。 [回歸紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-battle-user-recheck/q4-recovery/battle-numbered-wire.json)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case presentation \
  --port 4396 --database "$proof_dir/q4-ruby/app/server/data/game_dev2.db" \
  --user questemptywin --password-file "$proof_dir/questemptywin-password" \
  --screens "$proof_dir/q4-battle-regressions"
```

`skill` 使用另一位同角色的測試帳號、魔女山谷的任務 1、舞台 11、對手 `[1004]`，沒有初始傷害。將該場 `MultiDuel` 的隨機種子設為 16，保留原版計時、發牌及技能規則。`--plan` 使用 UTF-8 JSON，包含 `questId: 1`、`cardId: 21`、`skillId: 25`、`skillName: "猛擊"`、`direction: -1`、`range: 1`、`openingActions: [36,5,46,37,17]`、`movementCards: [[36,false],[37,false]]`、`attacks: [[46,true],[17,true]]`、`qualifiesAfter: 2`、`recheckAvailability: true`、`removedPoints: 6`、`attackDice: 12`、`wins: false`。這份計畫已存成 [`fixtures/q1-stock-smash.json`](../../../tools/legacy-web/fixtures/q1-stock-smash.json)，2026-12-08 在原版 Ruby（種子 16）與 Rust 49999b8 之前的 f5aaee4 上都通過。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case skill \
  --port 4396 --database "$proof_dir/q1-ruby/app/server/data/game_dev2.db" \
  --user questskill --password-file "$proof_dir/questskill-password" \
  --plan "$proof_dir/q1-stock-smash.json" --screens "$proof_dir/q1-battle-regressions"
```

兩個案例都保留 780×680 PNG、實際封包及瀏覽器逐幀資料於各自的 `--screens` 目錄。Playwright 只暫緩與轉交 Ruby 的原始回覆。隔離環境的隨機種子用於重跑相同牌序。Q4 的 `presentation` 在實際 `SC56` 後取樣骰子飛行和落定兩個階段與左下角色卡的重疊。驗證 WebGL 畫布高於主戰卡及雙方卡籤、允許指標穿透，並比對落定時的 WebGL 像素與瀏覽器畫面。 [逐項來源與動畫順序](battle-regressions.md) · [瀏覽器腳本](../../../tools/legacy-web/check_source_battle.py)

`presentation` 另驗左上 #1001 可滑入、翻面、收回及再次展開。敵方行動牌在雙方確認前維持蓋牌。最後一組攻防收到 Ruby 勝負回覆 `SC41` 後，在 3D 骰子仍滾動時從舞台 `(110,17)` 滑入森林侏儒，確認實際命中卡籤、展開角色卡且沒有新增 Quest 指令。卡籤隨戰鬥介面退場收起。另確認任務結算及返回大廳。 [分批發牌回歸封包](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/q4-regression/battle-numbered-wire.json)

加上 `--foe-portrait-recovery` 可驗正面插畫失敗後的恢復。角色目錄依原版資料提供，只將 `card-illustration/1001.png` 暫時回覆 503。防禦時滑入顯示原版卡背，滑離、再滑入後轉交實際正面請求，核對檢視、匿名牌背及擲骰層級。 [隔離腳本、畫格與封包](/workspace/shared/unlight-web-port/flash-parity/quest-opponent-portrait-recovery/README.md)

### 重跑馬庫斯的攻防抗衡

使用已完成教學的隔離測試角色。以原版 `Avatar.regist` 建立起始牌組，再用 `get_chara_card(82)` 取得馬庫斯 Lv2，透過 `update_chara_card_deck` 將起始牌收進收藏冊、馬庫斯移到 Deck 1。保留原版事件牌。以任務 1、舞台 11、對手 `[1004]`、無傷勢和隔離角色的 `MultiDuel` 初始種子 9 重跑。

選擇停留，將 #45 翻成移動 2 放上桌，確認原版回覆維持中距離及我方先攻。空桌通過首組攻擊。第二組防禦翻 #2 和 #32 的防 1 放上桌，送一次 OK。蝙蝠以原版剩餘槍牌進行攻擊。驗收暫緩原始 `SC83`，確認鎖定操作而保留牌桌與 `SC82` 亮牌標記。放行 `SC83` 和 `SC110`，另暫緩 `SC55`，確認點數、技能與共同揭牌的邊界。放行後核對真實特寫及攻守各自的骰數。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case counter-guard \
  --port 4397 --database "$proof_dir/counter-guard-ruby/app/server/data/game_dev2.db" \
  --user questmarkus --password-file "$proof_dir/questmarkus-password" \
  --screens "$proof_dir/counter-guard-native"
```

規則與發動仍由原版 Ruby 執行。原版 Flash 可用同一組隔離配置，依相同方向、牌面、桌面及 OK 順序操作，保留使用的 SWF 雜湊、實際回覆和 780×680 畫面。相同牌序若改為向前到近距離，蝙蝠當回合第二組會空桌攻擊。攻防抗衡仍發動，雙方骰數為 0。 [原版點數處理](../../../app/client/src/net/server/QuestServer.as#L1540) · [原版技能規則](../../../app/server/src/model/chara_card.rb#L5709) · [原版近距離畫面與紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-counter-guard-live/original/near/wire.json)

### 重跑艾伯李斯特的裝備改條件

在隔離的原版 Ruby 測試角色上完成教學，使用原版角色取得與牌組操作，把艾伯李斯特 Lv3（角色卡 #3）放在 Deck 1 首位。取得武器「凱旋之棘」#10000 與經驗素材 #5024，先以原版 `Avatar.combine` 合成，再將同一武器裝備到角色的武器欄。隔離資料準備腳本載入原版裝備限制檢查所需的 `Sequel.extension :blank`。確認武器仍為 #10000、有正經驗、攻防加值都是零，且原版被動技能為 41。使用 Q1、舞台 11、對手 `[1004]` 和初始種子 9。

隔離測例會分別暫緩原始 `SC120`、`SC43` 和 `SC46`。先翻卡核對「茨林」的基礎條件，再放行 `SC120` 確認卡背技能名轉青色、出牌門檻更新為防禦 1 以上及特殊 1 以上。兩張原版圖示與近距離標記各依來源顯示。首回合開始後核對原版保留的滑入內容與實際手牌。以 #45 的移動 2 向前，等真實回覆確認近距離和己方先攻，空桌通過首組攻擊。接著以 #2 防 1 與 #27 特 1 防禦，核對原版技能亮起、發動確認、特寫音效和骰數。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case eased-condition \
  --port 4397 --database "$proof_dir/eased-condition-ruby/app/server/data/game_dev2.db" \
  --user questeased --password-file "$proof_dir/questeased-password" \
  --screens "$proof_dir/eased-condition-native"
```

原版 Flash 使用相同角色、裝備、牌序與移動操作，保存首回合回覆、卡背和進入防禦的實際紀錄。完整防禦出牌與技能特寫取自新版實跑。 [原版合成模型](../../../app/server/src/model/avatar.rb#L482) · [原版卡背處理](../../../app/client/src/view/scene/game/DuelCharaCards.as#L382) · [原版茨林規則](../../../app/server/src/model/chara_card.rb#L4504)

### 重跑武器被動戰場標籤

同一 `eased-condition` 測例另核對實際 `SC92` 裝備欄的技能 #41、`SC115` 的啟用號碼 38、左側標籤、原文浮窗及卡背主動技能。驗收先暫緩真實 `SC120`，確認戰場標籤已啟用而卡背仍是基礎門檻，再放行原服的條件更新。

新版測試包解到前綴為 `/tmp/unlight-source-battle-eased-condition.weapon-badge.` 的新目錄，建立 `allow-native`，執行 `python3 -Bu battle.py`。測試包建立隔離角色並使用原版流程備妥武器。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/native-fixture.tar.gz) · [新版實跑封包](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/native/battle-numbered-wire.json)

繁中 Flash 測試包解到前綴為 `/tmp/unlight-eased-condition-original.weapon-badge.` 的新目錄，建立 `allow-browser`，執行 `python3 -Bu run.py`。實際滑鼠滑入、滑離和再滑入左側標籤，核對存檔的武器和原版封包。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/original-fixture.tar.gz) · [原版操作紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/original/wire.json)

兩人牌組的換角可離線回放。將 `replay.mjs` 和 `stock-weapon-switch-wire.json` 放在同一目錄，執行 `node replay.mjs /path/to/Unlight`。回放載入新版 Quest 觀察器與原版 Ruby 對局封包，測到兩次角色確認和武器被動交接。 [換角回放程式](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/q1-switch/replay.mjs) · [原版封包](/workspace/shared/unlight-web-port/flash-parity/quest-weapon-passives/q1-switch/stock-weapon-switch-wire.json)

### 重跑戰鬥角色卡的合成武器攻防值

從新的隔離原版 Ruby 帳號開始。`combined-weapon` 沿用原服合成模型準備 Lv3／35 EXP 的強化匕首 #9005，將同一張實體卡裝到 Deck 1 首位艾伯李斯特 #1。候補古魯瓦爾多 #21 無武器，對手是同名艾伯李斯特。測例處在 Q20380 第 1 格，核對正面、卡背與雙方檢視，再選「角色變更」。原服送出 `SC72` 及 `SC50` 後逐筆放行，驗收何時換到無武器的角色、何時能檢視原本有武器的候補。

```bash
(
  cd "$server_dir"
  UNLIGHT_LEGACY_STAGE="$PWD" ruby "$repo/tools/legacy-server/quest-next-fixture.rb" \
    "$repo/tools/legacy-server/isolated_server.rb" weaponbattleqa combined-weapon
)
python3 -Bu tools/legacy-web/check_source_battle.py --case weapon-modifiers \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user weaponbattleqa --password-file "$proof_dir/weaponbattleqa-password" \
  --screens "$proof_dir/weapon-modifiers-native"
```

測例只到第一回合的換角，因此可用原服正常發牌。卡面符號與遮蔽狀態另在 Node 測試核對。 [封包與符號測例](../../../tools/legacy-web/check_quest_weapon_powers.mjs) · [符號渲染測例](../../../tools/legacy-web/check_quest_weapon_modifiers_ui.mjs)

### 重跑 Q1 固有與武器的混合被動

兩版都先用原版流程將 #2001 放在 Deck 1 首位，裝上普通 #208，用種子 0 搜尋 Q1，從原始 5 AP 花費 1 AP。兩版由持有清單進同一場地 11，以種子 0 對蝙蝠 #1004。新版測試包解至前綴為 `/tmp/unlight-source-battle-q1-mixed-passive.` 的新目錄，建立 `allow-native`，執行 `python3 -Bu battle.py`。測例 `q1-mixed-passive-rows` 首回合暫緩原始 `SC46`，核對逐批動畫、兩列狀態、音效、牌庫及八張牌，另驗重疊區命中和卡背。首回合停留且攻守兩次以空桌確認，核對第 2 回合保留八張舊牌和新補進的 #14、#9、#261。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/native-fixture.tar.gz) · [兩回合實跑](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/native/battle-numbered-wire.json) · [原版模型封包](/workspace/shared/unlight-web-port/flash-parity/quest-mixed-passive-rows/source/stock-mixed-passive-q1.json)

繁中 Flash 測試包解至前綴為 `/tmp/unlight-original-q1-mixed-passives.` 的新目錄，建立 `allow-browser`，執行 `python3 -Bu run.py`。在 Move 亮起後再滑入兩列以核對各自的色框、重疊處的交接和滑離。開場取樣持續至收到真實 `SC46` 後 21 秒，實拍有在 Draw 同時亮起的畫格。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-mixed-passive-rows/original-fixture.tar.gz) · [原版實跑封包](/workspace/shared/unlight-web-port/flash-parity/quest-mixed-passive-rows/original/wire.json)

### 重跑 Q1 手牌縮放與第二列

沿用 #2001、普通武器 #208、原版 Q1 與種子 0，雙方用原始生命值。前三回合選停留並依原服順序以空桌確認攻守，在每回合 Move 取樣 8、11、14、17 張手牌。用真正的 `SC44/87/45` 和揭牌、骰值核對牌序。原版測試包解至前綴為 `/tmp/unlight-original-q1-mixed-passives.` 的新目錄，建立 `allow-browser`，執行 `python3 -Bu run.py`。 [原版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/original-fixture.tar.gz) · [原版畫面與牌序](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/original/verified-hands.json)

新版測試包解至前綴為 `/tmp/unlight-source-battle-q1-mixed-passive.` 的新目錄，建立 `allow-native`，執行 `python3 -Bu battle.py`。`q1-multirow-hand` 案例比對每張牌的實際螢幕邊界。第 4 回合先選前進，再以鍵盤翻轉第二列 #36，從實際縮放後的卡面點擊放牌，並用鍵盤收回。接著放上第二列三張牌，確認手牌縮至 14 張而收列，收回第一張時回到 15 張並重開一列。全程比較原版 `SC63/61/62`、焦點、牌片身分及對手的匿名牌背。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/native-fixture.tar.gz) · [新版驗收](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/native/battle-numbered-wire.json) · [原版含操作的牌序](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/source/stock-q1-hand-round-trip.json)

Q4 回歸通過開場發牌、匿名對手牌背移動、左上卡檢視、WebGL 骰子圖層、勝利結算與回大廳。 [Q4 回歸紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-hand-layout/q4-regression/battle-numbered-wire.json)

### 重跑 Q1 抽牌階段的牌庫重洗

測試包沿用 #2001、武器 #208 與原版對局種子 0，以 `q1-stock-reshuffle --plan stock-plan.json` 在前五回合逐張打出已收到的牌。第 6 回合暫緩 Ruby 的 `SC101(48)`，恢復正常動畫後放行，驗證牌庫由 4 增至 52，再跟隨兩批發牌降至 45。核對回收牌的實體 ID、重洗音及發牌音，並用實際 `SC46`、`SC48` 驗證可繼續移動。 [測試包與逐幀畫面](/workspace/shared/unlight-web-port/flash-parity/quest-deck-reshuffle/README.md) · [抽牌時序](quest-pve.md#抽牌階段的牌庫重洗)

### 重跑 Q20018 第 6 回合一般抽牌重洗

兩個測試包都使用原版 EX 任務、三人隊伍和對局種子 0。原版重現實際移動與攻防，通過第 6 回合普通補牌及後續移動。新版在第 6 回合分別暫緩真正的 `SC101`、`SC44` 和 `SC46`，擷取 3、46、41 張以及 Ready 後的 Move。後續的敵方機會卡封包保留原先順序，於畫面擷取後放行。 [測試包、畫面和封包](/workspace/shared/unlight-web-port/flash-parity/quest-deck-reshuffle/q20018/README.md)

### 重跑 Q20018 敵方機會卡重洗

新版測試包解到前綴為 `/tmp/unlight-source-battle-q20018-foe-chance.` 的新目錄，建立 `allow-native` 後執行 `python3 -Bu battle.py`。隔離場次保留原版 Ruby 的出牌、HP 與計時。`q20018-foe-chance-reshuffle --plan stock-plan.json` 用減少動態效果通過前十回合，第 11 回合恢復正常播放，逐段放行原版 `SC101`、`SC84`、`SC102`，確認單張牌背消耗、五張補牌、音效及後續合法防禦出牌。 [測試包與封包](/workspace/shared/unlight-web-port/flash-parity/quest-foe-chance-reshuffle/README.md) · [來源及畫格](quest-pve.md#機會卡觸發的牌庫重洗)

### 重跑 Q1 己方機會卡重洗

使用新版測例 `q1-own-chance-reshuffle --plan stock-plan.json`。真實場次依計畫在移動、攻擊或防禦放下實體 #925，依序暫緩 Ruby 的 `SC101`、`SC84`、`SC102`，分別檢查牌堆、消耗、實體補牌及下一回合。防禦已實跑至第 7 回合。 [隔離測試包與防禦截圖](/workspace/shared/unlight-web-port/flash-parity/quest-own-chance-reshuffle/README.md)

### 重跑莉莉的兩個戰場被動

兩包都由原版活動任務發放流程準備持有 Q20855 的隔離角色，原版 EX 種子 123，對局種子 2，古魯瓦爾多 #30 及莉莉 #40001 使用原始滿血。新版測試包解到前綴為 `/tmp/unlight-source-battle-q20855-passive.` 的新目錄，建立 `allow-native`，執行 `python3 -Bu battle.py`。該腳本使用 `--case q20855-passive-rows --plan stock-plan.json`，驗證重疊區命中、實際出牌、兩組骰值和第 2 回合的兩列狀態。 [新版測試包](/workspace/shared/unlight-web-port/flash-parity/quest-multi-passive-rows/native-fixture.tar.gz) · [新版實跑封包](/workspace/shared/unlight-web-port/flash-parity/quest-multi-passive-rows/native/battle-numbered-wire.json)

繁中 Flash 測試包解到前綴為 `/tmp/unlight-original-q20855-passive.` 的新目錄，建立 `allow-browser`，執行 `python3 -Bu run.py`。Flash 驗收兩種初始狀態及直接滑到重疊區的提示交接。原版 Ruby 的兩回合封包和觀察器回放另驗到第 3 回合狀態。 [Flash 測試包](/workspace/shared/unlight-web-port/flash-parity/quest-multi-passive-rows/original-fixture.tar.gz) · [原版操作紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-multi-passive-rows/original/wire.json) · [原版對局封包](/workspace/shared/unlight-web-port/flash-parity/quest-multi-passive-rows/source/stock-lily-passive-quest.json)

### 重跑格雷高爾的技能交換

在隔離角色完成教學，以原版角色取得和牌組操作將格雷高爾 #635 放在 Deck 1 首位，保留原版事件牌。用 `quest_map_clear(5)` 開啟無名之丘，用搜尋種子 29 執行原版 `get_quest(6, 0)`。確認取得 Q82、AP 3。以 Deck 1 進首格，確認場地 3、毒蛙 #1008 及無預設傷勢。只在這個隔離角色的 `MultiDuel` 初始化前設戰鬥種子 32。

三回合都選停留。第一回合先空桌防禦，再用 #9、#4、#42 的正向牌面攻擊。確認兩個真實技能發動及非致死傷害。第二回合防禦用 #2 的反向牌面和正向事件牌 #457，第三回合防禦用正向事件牌 #458，這兩回合的己方攻擊皆空桌確認。第一回合結束時依序驗我方槽 3 得到「噴毒」、敵方槽 0 得到「創贈麻煩」，第二回合保留交換，第三回合結束時依序驗敵方與我方復原。每次另對照技能列、滑入內容及玩家角色卡背。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case feat-replacement \
  --port 4397 --database "$proof_dir/feat-replacement-ruby/app/server/data/game_dev2.db" \
  --user questgregor --password-file "$proof_dir/questgregor-password" \
  --screens "$proof_dir/feat-replacement-native"
```

瀏覽器驗收會逐筆轉交原始 `SC109`。先讓第一筆進入畫面佇列，暫緩第二筆和後續 `SC60`，核對原技能名在動畫和扣血期間仍可見。等指定一方更新後才放行餘下回覆，最後核對兩方技能、卡背和第四回合。`SC110` 特寫取樣需包含各自按原版素材順序顯示的多張畫格，並確認兩次 `ulse13` 各對應一筆真實發動。固定繁中 SWF 已重跑至交換後的第二回合 Draw，第三回合還原請對照同一組原版 Ruby 模型紀錄。 [原版技能列](../../../app/client/src/view/scene/game/FeatInfo.as#L715) · [原版技能規則](../../../app/server/src/model/chara_card.rb#L21773)

### 重跑 Q82 雙卡主動換角

使用另一個隔離角色，將格雷高爾 #635、古魯瓦爾多 #21 依序放在同一副 Deck 1。用 `quest_map_clear(5)` 開啟無名之丘，搜尋種子 29 執行原版 `get_quest(6, 0)`，確認持有 Q82、AP 3。以相同牌組進首格 1，場地 3、毒蛙 #1008、全員無預設傷勢。只在隔離角色的原版 `MultiDuel` 初始化前設種子 32。首輪行動牌為 `[13,19,4,2,39]`，事件牌為 #262。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case voluntary-change \
  --port 4397 --database "$proof_dir/voluntary-change-ruby/app/server/data/game_dev2.db" \
  --user questswitch --password-file "$proof_dir/questswitch-password" \
  --screens "$proof_dir/voluntary-change-native"
```

在 Move 選更換角色、空桌確認。比較 `SC49` 後的新面板、原始候補卡座標及左 `OK`。只送一次 `CS35(1)`。依序暫緩並轉交真實 `SC72`、`SC50`、`SC51`。直到 `SC50` 才開始新主戰角色的換位演出，攻防操作等下一階段。以實際敵方先手的 `SC53` 開啟我方防禦時，核對卡 21、7/7、「猛擊」及原角色立繪。 [原版畫面與時點](quest-pve.md#雙卡主動換角) · [原版指令](../../../app/client/src/net/command/QuestCommand.as#L1431)

另以全新角色和同一牌組、搜尋種子 29、戰鬥種子 33 重跑 `--case borrower-change`。首回合停留在中距離，攻擊使用 #40、#15、#35 三張正向牌，防禦用正向事件牌 #460。收到實際技能交換後，第二回合主動換到槽 1，第三回合主動換回槽 0，兩回合的攻防皆空桌確認。回到格雷高爾時核對技能列與滑入仍為「噴毒」，第三回合結束才依真實 `SC109` 還原。 [原版 Ruby 可重跑牌序](/workspace/shared/unlight-web-port/flash-parity/quest-voluntary-character-change/stock-ruby-skill-swap-through-voluntary-switches.json)

### 重跑 Q1 死亡後換角

隔離角色的 Deck 1 依序放古魯瓦爾多 #21、馬庫斯 #82。先以搜尋種子 0 執行原版 `get_quest(1, 0)`，確認取得 Q1、AP 4。以原版 `AvatarQuestInventory#set_damage_set([6,0,0])` 儲存進場前傷勢。首格 1 為場地 11、洞窟蝙蝠 #1004。只在這個角色的原版 `MultiDuel` 初始化前設戰鬥種子 32。第一回合 SC44 為 `[12,18,4,2,39]`，事件牌 #262。古魯瓦爾多以 1/7 生命開始，馬庫斯 8/8。

選後退、空桌確認移動。依真實 `SC48` 核對遠距離、敵方先攻，再空桌確認防禦。Ruby 的實際 `SC56` 含 13 顆攻擊骰及 5 顆防禦骰，`SC73` 扣 1 至 0。暫緩原始 `SC57`、`SC72`、`SC58`、`SC43` 和 `SC46`，依序確認選角、角色確認、畫面切換、回合與 Move 開放。底部 OK 只送一次 `CS35(1)`，第二回合仍使用同一條 Quest 連線。 [原版 Ruby 牌序及封包](/workspace/shared/unlight-web-port/flash-parity/quest-forced-character-change/stock-ruby-knockout-and-replacement.json)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case forced-change \
  --port 4397 --database "$proof_dir/forced-change-ruby/app/server/data/game_dev2.db" \
  --user questforced --password-file "$proof_dir/questforced-password" \
  --screens "$proof_dir/forced-change-native"
```

另以 `--case forced-change-before-dice` 測 Q82 的技能自身扣血。Deck 1 放格雷高爾 #635 和古魯瓦爾多 #21，沿用無名之丘搜尋種子 29，將傷勢 `[10,0,0]` 用原版模型存入任務。場地 3、毒蛙 #1008，對局初始化前種子 33。首回合後退，空桌確認移動後以 #40、#15、#35 正向攻擊。Ruby 依序發出兩個技能確認、我方自身傷害、`SC55` 及含三張牌 ID 的 `SC57`。核對兩段特寫依序掛載、血量到 0、各牌只離桌一次，接著選古魯瓦爾多並進入第二回合。 [原版 Ruby 自身扣血案例](/workspace/shared/unlight-web-port/flash-parity/quest-forced-character-change/stock-ruby-before-dice-self-knockout.json)

### 重跑 Q82 候補卡檢視

沿用 Q82 雙卡主動換角的隔離角色、牌組和種子 32。第一回合 Move 從 `(380,630)` 移到候補列 `(248,661)`，再移進卡身 `(248,575)`。核對狀態列和候補卡的展開座標、正面銀色「CLICK」的素材和位置。點卡身核對卡背，離開後收回，再展開確認仍顯示卡背。完成一次真正的 `CS35(1)` 後，用相同指標路徑檢視退到候補的格雷高爾。兩次各核對收合和展開位置、HP、卡面與主戰畫布相同，以及指標檢視、翻面期間的 Quest 指令數維持零。Q1 的 `forced-change` 在第二回合另驗倒下的候補可翻面、正反面亮度為 50%，且狀態列保留名稱和最大 HP。 [原版候補欄邏輯](../../../app/client/src/view/scene/game/DuelCharaCards.as#L1036)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case bench-hover \
  --port 4397 --database "$proof_dir/bench-hover-ruby/app/server/data/game_dev2.db" \
  --user questbench --password-file "$proof_dir/questbench-password" \
  --screens "$proof_dir/bench-hover-native"
```

### 重跑 Q82 三卡與右側換角

沿用 Q82 搜尋種子 29、對局種子 32。Deck 1 依序放格雷高爾 #635、古魯瓦爾多 #21、阿貝爾 #31。首輪應收到行動牌 `[12,24,57,41,56]`、事件牌 #459。翻首發格雷高爾至背面，點 `(40,579)` 的第四列技能條帶選「創贈麻煩」。到 `(416,661)` 展開右候補、`(416,575)` 翻阿貝爾，從 `(535,580)` 離開。移動選換角、空桌確認，等 `SC49`。選擇面板右側應保留阿貝爾背面，左側古魯瓦爾多仍是正面。點卡可在面板內往返翻面，右側 OK `(476,404)` 才送出唯一的 `CS35(2)`。

新版按收到順序暫緩真正的 `SC72`、`SC50`、`SC51`。確認這些回覆分別控制欄位確認、畫面換位和防禦輸入。換位後阿貝爾 7/7 保留卡背，格雷高爾的候補卡保留第四個技能，古魯瓦爾多在右候補維持正面。卡片檢視及技能列操作的 Quest 指令數應維持不變。 [原版選角](../../../app/client/src/view/scene/game/DuelCharaCards.as#L653) · [原版換位](../../../app/client/src/view/scene/game/DuelCharaCards.as#L744)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case right-reserve-change \
  --port 4397 --database "$proof_dir/right-reserve-ruby/app/server/data/game_dev2.db" \
  --user questright --password-file "$proof_dir/right-reserve-password" \
  --screens "$proof_dir/right-reserve-native"
```

### 重跑 Q1 機會卡追加抽牌

使用原版 `get_quest(1, 0)` 與搜尋種子 0 取得 Q1，以原版牌組操作讓艾伯李斯特 Lv3 #3 在 Deck 1 白色槽裝備事件卡 #36。隔離對局種子 3，雙方滿血。首回合 `SC45` 發出 #925。隔離新版的瀏覽器驗收用 `--case event-chance --plan stock-plan.json`，由實際 `CS24` 觸發原服消耗與抽牌。

先暫緩 `SC84` 以核對原牌片已入桌。下一個檢查點只放行 `SC84`，確認事件音效一次、原牌片清除、手牌五張及牌庫維持 42。放行真正的 `SC102` 才逐張以 `(40,105)` 為起點飛牌，至十張手牌和 37 張牌庫。玩家再以實際指令翻轉新抽的 #25、出牌、收回並恢復正向。驗收核對指標命中、同一張牌片及敵方牌背匿名。 [原版規格與實戰測例](quest-pve.md#機會卡與移動階段追加抽牌)

攻防沿用 `--case event-chance`，分別把 `--plan` 指向防禦或攻擊的原版模型紀錄。防禦用 `CS30` 放置 #925，追加後打 #25。攻擊先空桌完成第一組防禦，再用 `CS28` 放置 #925，追加後打 #34。兩個案例都暫緩實際 `SC84`、`SC102` 和 `SC55`，核對消耗、發牌、共同揭牌、逐顆骰值和下一回合手牌。原服負責方向、倒數、結算和傷害。 [兩種計畫與截圖](/workspace/shared/unlight-web-port/flash-parity/quest-combat-chance/README.md)

### 重跑 Q1 敵方單卡檢視

隔離角色以無傷勢的古魯瓦爾多 #21 進入魔女山谷 Q1，搜尋種子 0，對局種子 32。等場地 11 的原版 `SC37/40/46` 開放 Move 後，於 `(110,17)` 滑入敵方卡籤，在 `(110,170)` 點擊翻面，移到 `(205,210)` 收回。確認蝙蝠 #1004 的名字、生命、攻防與空技能卡背。重複滑入後仍是背面，再點擊翻回正面。兩次收合仍保留 Move，並比較所有圖片擷取時的 Quest 指令數。固定繁中 Flash 的對照擷取用原版 `F3` 隱藏舞台除錯字樣。 [兩版實跑規格及證據](quest-pve.md#已知敵方單卡檢視)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case opponent-hover \
  --port 4397 --database "$proof_dir/opponent-hover-ruby/app/server/data/game_dev2.db" \
  --user questopponent --password-file "$proof_dir/questopponent-password" \
  --screens "$proof_dir/opponent-hover-native"
```

### 重跑地圖 210 的敵方卡檢視

隔離角色使用原版 `quest_map_clear(209)` 與 `get_quest(210, 0)` 取得 Q2「蝙蝠之群」，Deck 1 只有無傷的古魯瓦爾多 #21。由持有清單進首格 204，核對原服 `SC37` 的 Stage 11 與蝙蝠 #1004。沿用 Q1 的滑入、翻面、收回及重開測試，並確認沒有新增 Quest 指令。 [實跑截圖及封包](quest-pve.md#已知敵方單卡檢視)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case catalog-opponent-hover \
  --port 4397 --database "$proof_dir/q2-ruby/app/server/data/game_dev2.db" \
  --user questfoehover --password-file "$proof_dir/q2-password" \
  --screens "$proof_dir/q2-opponent-hover-native"
```

### 重跑 MemoryLand 的敵方卡檢視

準備兩個隔離角色，Deck 1 均只有古魯瓦爾多 #21。以 Ruby 的 `quest_map_clear(2010)` 開啟 MemoryLand 地圖 2011。第一位透過原版 `get_quest(2011, 0)` 取得 Q21047，保留 3 AP。第二位以種子 0 執行 `get_quest(1, 0)` 取得 Q1，保留 4 AP。兩位都要從區域選擇器打開 MemoryLand，再從持有清單開始任務及點首格。Q21047 首格為 land20392，`SC37` 確認 Stage 11、敵方大蛙 #1007。Q1 同樣進 Stage 11，`SC37` 確認敵方蝙蝠 #1004。

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case memoryland-opponent-hover \
  --port 4397 --database "$proof_dir/memoryland-ruby/app/server/data/game_dev2.db" \
  --user questmemory --password-file "$proof_dir/questmemory-password" \
  --screens "$proof_dir/memoryland-native"

python3 -Bu tools/legacy-web/check_source_battle.py --case memoryland-ordinary-opponent-hover \
  --port 4397 --database "$proof_dir/memoryland-ordinary-ruby/app/server/data/game_dev2.db" \
  --user questmemory --password-file "$proof_dir/questmemoryordinary-password" \
  --screens "$proof_dir/memoryland-ordinary-native"
```

首回合 Move 開放後，驗證 `(110,17)` 命中狀態列，`(110,170)` 命中已展開的卡身。翻面、收回及再次展開時核對 HP、卡面與同一條 Quest 連線。檢視期間的戰鬥指令數維持零。

### 重跑 Q970 同 ID 敵方雙卡

隔離角色保留無傷的起始卡 #21，以原版經驗流程取得至少 11 AP。用原版 `quest_map_clear(35)` 解鎖地圖 36，確認清關量為 0，再以種子 1 呼叫原版 `get_quest(36,0)`。搜尋用 10 AP，開始另用 1 AP。從持有清單開 Q970 並進首格，以 `SC37` 核對場地 13 及兩個 #1124。等 `SC46` 後在 `(110,17)` 和 `(278,17)` 滑入各欄，再移進各自卡身及點擊翻面。驗證兩欄各為 15 HP，背面顯示原版技能 #521、#524。查看另一欄及重新展開時，逐欄確認正反面狀態和 Quest 指令數。 [原版欄位與座標](quest-pve.md#已知敵方多卡檢視)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case multi-opponent-hover \
  --port 4397 --database "$proof_dir/multi-opponent-ruby/app/server/data/game_dev2.db" \
  --user questmultifoe --password-file "$proof_dir/questmultifoe-password" \
  --screens "$proof_dir/multi-opponent-native"
```

### 重跑卡背的原版繁中字型

在上述 Q82 候補及 Q970 雙卡測試加上 `--reverse-golden`，分別給原版 #25 或 #521 的 780×680 畫面。可選擇加上 `--reverse-before` 記錄改版前的相同場景。Q970 加 `--reverse-golden-524`，對照第二個技能的畫面。Q970 原版從 `(110,17)` 展開、`(110,170)` 翻面，再以 `(45,61)` 切到 #524、`(45,30)` 切回。新版驗收記錄原字型載入、字級、字距、字串、實際換行及亮色字緣。每列亮色字的頂端與底端都須與原版一致，並另記錄左右外框。 [原版 #521](/workspace/shared/unlight-web-port/flash-parity/character-reverse-type/original/Q970-521.png) · [原版 #524](/workspace/shared/unlight-web-port/flash-parity/character-reverse-type/original/Q970-524.png) · [原版實跑封包](/workspace/shared/unlight-web-port/flash-parity/character-reverse-type/original/Q970-wire.json) · [新版 Q82](/workspace/shared/unlight-web-port/flash-parity/character-reverse-type/native/Q82-wire.json) · [新版 Q970](/workspace/shared/unlight-web-port/flash-parity/character-reverse-type/native/Q970-wire.json)

### 重跑 Q817 三個敵方欄位

隔離測例以原版流程準備 7 AP、暗黑塔需求的旗標 29 與 55 次通關，Deck 1 依序裝 #30、#10、#40。頭目取得種子 0，四戰開場種子均為 6。從清單開始 Q817，在首格用 `q817-opening-hover` 單獨核對場地 13 與「律法之箱」。用 `q817-opponents` 沿同一 Quest 連線走 `1→5→6→10`，逐戰核對正規戰果、進度和存檔。末格暫緩實際 `SC37`，確認場上尚未出現三張卡，放行並等 Ready 後確認場地 2、頭目曲和三個已知欄位。依序滑入、翻面、重開，核對兩張 #1109 和 #20007 各自保留狀態。檢視期間可收到原版計時封包 `SC67`，驗收仍須維持在首回合 Move，且客戶端沒有送出新的戰鬥指令。 [原版牌序與封包](/workspace/shared/unlight-web-port/flash-parity/quest-q817-three-opponents/stock-ruby-authored-route.json) · [原版資料與座標](quest-pve.md#暗黑塔-q817-三個敵方欄位)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case q817-opponents \
  --plan "$proof_dir/stock-ruby-authored-route.json" --port 4397 \
  --database "$proof_dir/q817-ruby/app/server/data/game_dev2.db" \
  --user questq817 --password-file "$proof_dir/q817-password" \
  --screens "$proof_dir/q817-native"
```

### 重跑 Q817 正式末戰與固定寶箱

沿用前一節的測試帳號準備方式以及種子，改用含四戰及末戰 18 回合的原版 Ruby 封包。所有對局同一條 Quest 連線，前三戰依序確認進度 2、34、98。末戰第 2、10、15、18 回合使用一般動畫，其餘回合使用瀏覽器減少動態效果設定。 [正式四戰與末戰封包](/workspace/shared/unlight-web-port/flash-parity/quest-q817-three-opponents/stock-ruby-final-win.json)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case q817-terminal \
  --plan "$proof_dir/stock-ruby-final-win.json" --port 4397 \
  --database "$proof_dir/q817-ruby/app/server/data/game_dev2.db" \
  --user questq817 --password-file "$proof_dir/q817-password" \
  --screens "$proof_dir/q817-terminal-native"
```

驗收第 2 回合「古老之棺」的實際畫格與聲音，第 10 回合的棄牌飛行，以及第 16、17 回合的手牌移除。第 15 回合暫緩真正的 `SC57/72/58/46`，依序檢查擊倒、接替欄位和次回合。第 18 回合暫緩 `SC25` 與 `SC24`，核對戰果、實體卡入庫、寶箱和 Clear。關閉畫面提示後檢查地圖 31 已開放、選用牌組解鎖及獎勵只增加一張。 [戰鬥來源與範圍](quest-pve.md#暗黑塔-q817-末戰棄牌與古老之棺)

Flash 的勝利、寶箱及通關用獨立單回合測例。隔離資料庫將末戰地形 20133 放到首格，Ruby 初始敵方傷勢設定為 `[16,17,22]`。種子 85 進入原版關卡後，前進、空桌確認，防禦出 #32 下半與 #54 上半，攻擊出 #28、#61 上半。確定實際畫面後依序點 `(657,616)`、`(233,396)`、`(233,308)`、`(735,15)`。本次依實際畫面點擊這四個按鈕，另核對存檔與 Quest 連線關閉。 [單回合牌序與結算](/workspace/shared/unlight-web-port/flash-parity/quest-q817-terminal/stock-ruby-isolated-one-turn-win.json) · [Flash 實機封包](/workspace/shared/unlight-web-port/flash-parity/quest-q817-terminal/original/terminal-ui-wire.json)

### 重跑 Q817 有骰的「古老之棺」

測試包使用隔離 Ruby、固定種子 13、末戰地形 20133 與敵方起始傷勢 `[16,16,21]`。配對的測試目錄把同一地形放在首格，正式地圖資料仍隨正式流程載入。開場前進並空桌確認。防禦依序放 #3 下半、#35 下半、#464 上半，再用 #12、#14 下半攻擊。 [可執行測試包](/workspace/shared/unlight-web-port/flash-parity/quest-feat-packet-order/q817-isolated-fixture.tar.gz) · [同一回合牌序與封包](/workspace/shared/unlight-web-port/flash-parity/quest-feat-packet-order/stock-ruby-q817-feat491-turn1.json)

在雲端工作區將測試包解壓到新的 `/tmp` 目錄，從該目錄啟動隔離對局。以下預設 4397 及 7970 偏移的測試服務可用。

```bash
proof_dir=/workspace/shared/unlight-web-port/flash-parity/quest-feat-packet-order
case_dir=$(mktemp -d /tmp/unlight-q817-order.XXXXXXXX)
tar -xzf "$proof_dir/q817-isolated-fixture.tar.gz" -C "$case_dir"
touch "$case_dir/allow-browser"
python3 -Bu "$case_dir/battle.py"
```

測試使用 `q817-post-dice`，保留真實的 `SC55/56/110/73/57/72/58/46`。等 3D 骰子開始後放行技能，確認 2D 點數比較仍顯示 5 劍、3 盾和敵方 HP 1。等比較退場，再比對鏡像特寫、音效、扣血、同卡號換位及次回合 Move。 [預期畫面與驗收紀錄](quest-pve.md#擲骰技能特寫與傷害的順序)

展開候補卡的圖層測試使用相同牌序與啟動方式，改解壓下列測試包。送出實際攻擊 OK 後暫緩 `SC55`，在 `(252,664)` 滑入候補 #10。在 `SC56` 飛行及落定時擷取畫面，之後放行原始技能與扣血回覆。 [展開候補卡的測試包](/workspace/shared/unlight-web-port/flash-parity/quest-battle-user-recheck/q817-expanded/fixture.tar.gz) · [圖層回歸](battle-regressions.md#新版實戰證據)

分批發牌接入後重跑有骰測例，確認同卡號敵人完成換位後先補牌。暫緩 `SC46` 時已顯示欄位 1 和新手牌，放行後才開放第 2 回合 Move。 [換位後等待 SC46](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/q817-regression/10-q817-slot1-confirmed-before-original-sc46.png) · [原始回覆](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/q817-regression/battle-numbered-wire.json)

### 重跑 Q819 的「殘像劍」

備妥 7 AP、暗黑塔旗標 29 和 55 次通關，Deck 1 放 #30、#10、#40。由原版頭目取得流程使用種子 3 得到 Q819，只在測試角色的首戰初始化使用種子 85。核對首格地形 3703、敵人 #1111 與我方 13/13 HP。首回合停留並空桌確認移動，進入防禦後再空桌確認。驗收暫緩真實 `SC110`、再暫緩 `SC55`，核對技能封包和 6 點直接傷害、畫面仍維持原血量。放行後確認原版影格、鏡像、音效，監看角色卡／場上數字依序為 13／13、7／13、7／7，並檢查沒有正常擲骰畫面。 [牌序與封包](/workspace/shared/unlight-web-port/flash-parity/quest-shadow-sword-496/stock-ruby-q819.json) · [Flash 實跑](/workspace/shared/unlight-web-port/flash-parity/quest-shadow-sword-496/original-flash/wire.json) · [新版實跑](/workspace/shared/unlight-web-port/flash-parity/quest-shadow-sword-496/native/wire.json)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case q819-feat496 \
  --plan "$proof_dir/stock-ruby-q819.json" --port 4397 \
  --database "$proof_dir/q819-ruby/app/server/data/game_dev2.db" \
  --user questq819 --password-file "$proof_dir/q819-password" \
  --screens "$proof_dir/q819-native"
```

### 重跑 Q970 敵方擊倒與接替

以同樣的 Q970 取得流程準備隔離角色，Deck 1 換入 R5 古魯瓦爾多 #30，保持零傷勢與空的自訂事件欄。只在該場原版 `MultiDuel` 初始化前用種子 6，從 [原版 Ruby 牌序](/workspace/shared/unlight-web-port/flash-parity/quest-q970-enemy-replacement/stock-plan.json) 取出移動與每組攻防出牌。第 5 回合應由實際擲骰將欄位 0 扣至 0 HP。暫緩再放行同一場的 `SC57`、`SC72`、`SC58` 和 `SC46`。逐項核對卡籤先變、卡面再變暗、同 ID 的欄位 1 以 15 HP 接替，以及第 6 回合開放 Move 前能等待確認。比較翻到背面的倒下卡與仍是正面的接替卡，確認過程中沒有 `CS35`。 [原版擊倒時序](quest-pve.md#敵方單獨倒下後接替)

```bash
python3 -Bu tools/legacy-web/check_source_battle.py --case multi-opponent-knockout \
  --plan "$proof_dir/stock-plan.json" \
  --port 4397 --database "$proof_dir/multi-opponent-ko-ruby/app/server/data/game_dev2.db" \
  --user questmultiko --password-file "$proof_dir/questmultiko-password" \
  --screens "$proof_dir/multi-opponent-ko-native"
```

### 重跑同回合攻守互換與次回合

以另一位全新隔離角色使用上一節的 `--quest-start-user` 指令，加上 `--quest-next-turn`。用 Ruby 實際先手決定哪一組可放防禦牌，攻擊組以空桌確認。暫緩第二筆 `SC51` 後放行。核對同回合攻守反轉、首組完整結算、兩組獨立的牌與骰值，以及唯一的 `CS33` 和 `CS34`。攻擊骰為空的組別略過 3D 擲骰和骰聲。核對第二組雙方點數使用真正的 `SC82`，包含牌清單為空而舊遮罩仍有位元的情況。

讓真正的次回合 `SC43–45` 通過，暫緩 `SC46`，確認 Draw 保留倖存手牌、補發的牌已顯示，Move 仍無法操作。放行後核對新增牌的 ID、朝向、順序、第二回合字圖和原始 60 秒時間條。實際按方向，等待本方 `SC60` 後再確認方向改變。同一 Quest、原來四條服務連線、唯一 `CS22`、AP 與牌組鎖均應保留。使用不同測試角色，完整保留 Ruby 真結果。 [新版第 2 回合等待 SC46](/workspace/shared/unlight-web-port/flash-parity/quest-staged-draw/lobby-next-turn/22-next-draw-before-move-reply.png) · [原版封包和取樣](/workspace/shared/unlight-web-port/flash-parity/quest-exchange-two-original/wire.json) · [固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py)

### 重跑單格任務終局

以有起始牌組、空任務清單的隔離角色，沿用 `--quest-start-user` 的啟動方式，加上 `--quest-terminal return`。讀取 Ruby 當場發牌，以實際距離挑選劍／槍牌，使用原本旋轉、出牌與確認。從原封包核對結果及七個報酬欄位、勝利音效、同一持有 ID 的刪除和 `SC24`，並用原版 SQLite 核對歸檔、解鎖、報酬及一筆通關紀錄。兩次按 OK 後檢查原本任務地圖及五條連線，按 Back 再檢查只關閉 Quest。

另用全新角色加上 `--quest-terminal late`。保留第一次 `SC41` 和 Ruby 的實際處理，延遲同一份 `SC24` 至逾時。確認戰鬥勝敗與報酬仍可讀取，地圖返回維持待確認，晚回覆及重按均維持已知狀態。實機保留原始封包、畫面及資料庫結果。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py)

原版使用繁中 SWF `2a375905`，在 780×680、DPR 1 啟動隔離 Ruby `ee38622`。依原版實際手牌打到普通任務終局，分別點擊 `(657,616)`、`(233,308)` 和 `(735,15)`。三處各保存指標、畫面和時間，結算前及兩次 OK 後以唯讀 SQLite 核對同一筆任務。原版 Web Audio 混音以 `check_quest_mix.py` 的取樣比對原始 MP3，新版另記錄實際播放事件及音軌交接。[原版操作紀錄](/workspace/shared/unlight-web-port/flash-parity/quest-terminal-original/return-proof/wire.json) · [原版音訊取樣](/workspace/shared/unlight-web-port/flash-parity/quest-terminal-original/return-proof/audio-samples.json) · [新版完整動畫試玩](/workspace/shared/unlight-web-port/flash-parity/quest-terminal-live/root-full-motion/root-terminal-wire.json)

### 重跑下一格與敗北

用兩位全新隔離角色及上一節的參數。下一格案例預置魔女山谷三次通關，透過原版 `get_quest(1,0)` 取得任務 3。使用 `--quest-next-land`，起始 4/5 AP，玩家以真實手牌取得首戰勝利。先暫緩 `SC20`，再暫緩同一條 Quest 的 Pong。確認結果可見，但第一個 OK 仍停用。放行後保存同一任務詳情、棋子、已清位置 1 與可進位置 4。下一格先放行 `SC128` 與 `SC37`，確認傷勢和位置，待實際 `SC40` 才顯示第二場開場。核對兩場各一次 Ready、原任務曲交接、同一條連線及無額外 AP 扣款。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py)

升級案例用原版模型保存 Lv1／9 Exp，保留一張基礎 7 HP 的角色卡與既有傷勢 1。用完整動畫跑到首勝後第一次 OK，讀回來源 Lobby `SC17`、`SC18` 及畫面 AP，核對 SQLite，再進 slot 4。實跑的 25 Exp 把角色升至 Lv3，AP 6/6，另核對原場景與音軌交接。[原版 AP 回覆及存檔](/workspace/shared/unlight-web-port/flash-parity/quest-next-land-live/root-full-motion/root-intermediate-wire.json) · [第二戰封包](/workspace/shared/unlight-web-port/flash-parity/quest-next-land-live/root-full-motion/root-multiland-wire.json)

敗北案例使用 `--quest-terminal defeat`。保存任務 1 的既有傷勢 `[6,0,0]`，在原始角色卡 21 的 7 HP 中保留 1 HP。用原版空移動桌、後退與不出牌的攻防，讓 Ruby 依當場骰點決定結果。遭擊倒後核對 `SC41=1`、同一持有項移除、`SC24=1`、敗北圖及地圖的任務失敗面板，並查 SQLite 的歸檔與牌組狀態。[原版隔離資料準備及和局模型](/workspace/shared/unlight-web-port/flash-parity/quest-outcome-model/README.md)

繁中 Flash 對照使用同一張 1 HP 起始角色卡，保留實戰骰點。等結果與報酬完整出現再點 `(657,616)`，在任務失敗面板點 `(233,292)`，關閉後以 `(735,15)` Back 結束。截取兩個面板、原任務地圖及大廳，對照確認前後 SQLite 快照和原版混音。[原版瀏覽器證據](/workspace/shared/unlight-web-port/flash-parity/quest-next-terrain-original/q1-loss-verified/wire.json) · [混音比對](/workspace/shared/unlight-web-port/flash-parity/quest-next-terrain-original/q1-loss-verified/audio-samples.json)

新版 18 回合和局以各 1 HP 開局，用隔離 Quest 服務的種子 5。操作依當次原版手牌與攻守權。逐回合比較真實 `SC44`、`SC48`、`SC55`、`SC56`。到第 18 回合核對 `SC41=2`，暫緩同一持有列的 `SC24=1`。放行後才可確認 Draw、任務失敗與返回。在真實 SQLite 存檔確認歸檔狀態、一次和局日誌與牌組解鎖。[可重跑的隔離工具及證據](/workspace/shared/unlight-web-port/flash-parity/quest-draw-live/seed5-verified/README.md)

### 重跑末格寶箱與區域解鎖

沿用上節的持有任務 3、魔女山谷通關數 3、單張起始卡及同一組 Ruby 服務，改用 `--quest-complete-q3`。照當場原始手牌打完兩場。第二場勝利後放行 `SC19` 的累積遮罩 18 及 `SC13` 的實體卡，暫緩同一條 Quest 的真 `SC25`。Ruby 此時已保存獎勵，畫面仍需維持結果、未開放 OK 與未切換區域。接續交付同場回覆，核對正確卡號、兩次傷勢回覆、通關數和旗標、刪除及任務結果。

依序確認戰鬥結果、寶箱和任務完成。保存卡背、翻牌或翻後卡面及兩處任務地圖面板。核對 `ulse23.mp3` 只播放一次、兩次地圖面板確認沒有額外點擊音。三次 OK 後，查隱者之道 0/3、任務歸檔及蝙蝠卡實體 ID。再按 Back 檢查唯一 `CS2`、正常關閉及四條登入連線。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py) · [分項規格](quest-pve.md#末格蝙蝠卡寶箱與區域解鎖)

### 重跑大廳直接成就通知

使用獨立 Lv1 角色、5/5 AP、旗標 0、魔女山谷通關數 3、Deck 1 卡 21 及初始傷勢 1。由原版 `get_boss_quest(1)` 取得 q3。兩戰各在原版 `MultiDuel` 初始化前為本角色設定種子 0。出牌仍經客戶端操作，Ruby 執行原有規則、發牌、擲骰及計時。首先驗資料服務發的三件抽獎券，確認本機 OK 和實體庫存，再重新登入同一角色，沿實際原版試跑的路徑完成 q3。[原版頭目取得](../../../app/server/src/model/avatar.rb#L2798) · [大廳成就規格](lobby-views.md#大廳成就的直接獎勵)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user q3-record --quest-start-password-file /path/to/disposable-password \
  --quest-complete-q3 --lobby-achievements --screens /tmp/unlight-q3-record
```

先確認旗標 0 的大廳送一次 `CS35(true)`，成就 2、31 仍待完成。通關後以 `SC26` 確認旗標 1，完成 Quest 本機確認，再以 Back 關閉 Quest。核對原 Lobby 上的 `SC25`、`SC27`、`SC31`、`SC51`、`SC52` 及實體 SQLite 資料。暫緩 `CS35` 後同一 Lobby `CS3` 的真 Pong，驗證已入庫且尚未開啟提示。放行後每張通知保存翻開畫格、實際 `ulse23` 和一次 OK，並驗證底層按鈕無法操作。第二次開啟任務再以 Back 回大廳，重新檢查成就，金額和持有物維持，成就 2 的可選獎品仍然待領。[自動驗收](../../../tools/legacy-web/check_source_lobby.py)

### 重跑可選角色卡

用 Ruby `--revision 015d92e` 建立獨立服務，指定新的 `--playtest-user`，再啟動相同 offset 的新版 gateway。使用活動中的獨立 Ruby 快取。準備帳號時只在含 `.legacy-server-staging` 的執行副本操作，使用 `Avatar.regist` 建立原始人偶及牌組，完成教學旗標 14。執行 `avatar.init`、`avatar.get_avatar_info_set` 及 `avatar.set_exp(30)` 後，以 `avatar.achievement_check([2])` 產生 Lv3 待領 `26:2`。確認 Binder 中沒有成就 #2 的候選角色卡，且獨立帳號現有旗標為 0。第一次登入的「新挑戰」另用完成教學、尚未完成任何成就的 Lv1 帳號觀察。保留首張 #1 抽獎券通知以核對順序。 [隔離伺服器](../../../tools/legacy-server/README.md) · [通知規格](lobby-views.md#新挑戰與可選角色卡)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user record-choice --quest-start-password-file /path/to/disposable-password \
  --lobby-selectable claim --screens /tmp/unlight-record-choice
```

測例核對 21 個原始索引、空選擇、鍵盤與滑鼠、選擇和翻牌音效、領取前重新登入、領取時連點及底層場景互斥。依序暫緩真 `SC31` 及其後同連線的 Pong，兩段都保持等候。放行後核對情報、回到大廳、SQLite 唯一 Binder 卡片及再次登入無重複。用另一個帳號放入 `26:2|26:691`，改跑 `--lobby-selectable multiple`，確認離開提示及重登入後兩筆待領仍在，且沒有領取封包。 [自動驗收](../../../tools/legacy-web/check_source_lobby.py) · [單筆領取封包](/workspace/shared/unlight-web-port/flash-parity/stock-ruby-restore/lobby/claim/lobby-selectable-wire.json) · [多筆待領封包](/workspace/shared/unlight-web-port/flash-parity/stock-ruby-restore/lobby/multiple/lobby-selectable-multiple-wire.json)

### 重跑右側紀錄清單

用獨立 Ruby 準備已完成教學且走過成就初始化的 Lv1 角色。以原版 `Avatar.regist`、`avatar.init` 及 `avatar.get_avatar_info_set` 準備角色。確認 #1 完成，#2 與 #31 進行中，然後以相同 offset 啟動原版或新版 gateway。

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user record-view --quest-start-password-file /path/to/disposable-password \
  --lobby-record --screens /tmp/unlight-record-view
```

腳本獨立解壓原始 Data `SC7`，比對 SQLite，再從大廳與設定驗證分頁、分類、進度、關閉焦點、面板動畫及既有 BGM。瀏覽清單前後比對四條登入連線的送出計數與資料庫。用另一位原版 q3 測試角色加 `--quest-complete-q3 --lobby-achievements --lobby-record`，核對從同一 Lobby 收到的 `SC56`，以及 #2 與 #31 從進行中切到完成。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [紀錄來源](lobby-views.md#右側紀錄清單)

以全新帳號驗收首次創角同一登入時，改用 `--first-avatar-record`。腳本註冊帳號、創角並完成教學，確認沒有 Data `SC7`，等待原版 Ruby 回傳清通知後的完整 Lobby 紀錄，將兩個分頁逐筆和 SQLite 比對，也驗證瀏覽期間四條登入連線的送出計數不變。

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --first-avatar-record --screens /tmp/unlight-first-avatar-record
```

### 重跑右側道具速查

以相同 offset 啟動隔離 Ruby 及新版 gateway。用三位已完成教學、已初始化成就的 Lv1 角色。每位用 `Avatar.regist`、`avatar.init` 及 `avatar.get_avatar_info_set` 建立角色和原始抽獎券。`populated` 再用 `get_item` 加入原始道具 `[1, 1, 2, 3, 25, 26, 27, 28]`。`empty` 保留原有抽獎券。`potion` 再加入 `[3, 3]`，以 `energy_use(1)` 把 AP 降至 4/5，並在自然回復之前測試。原始 SQLite 留在隔離環境。[隔離服務](../../../tools/legacy-server/README.md)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user item-potion --quest-start-password-file /path/to/disposable-password \
  --lobby-item potion --screens /tmp/unlight-lobby-item
```

腳本獨立解碼 Data `SC6` 與 SQLite 比對。`populated` 驗證六組加一組、雙向循環、關閉重開及設定頁；`empty` 核對速查類別沒有可列道具。`potion` 暫緩真實 `SC28`，確認 AP 已依 `SC17` 更新而數量仍為 2。放行後維持選取、數量變為 1，兩個時間點皆無提示窗。核對只送一次 `CS18`，只改一筆實體庫存及其使用時間。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [原版與新版實跑](/workspace/shared/unlight-web-port/flash-parity/lobby-item-quick-live/README.md)

### 重跑右側好友清單

在獨立 Ruby 建立已結束教學的角色「尋友測自己」。以 `Avatar#inc_friend_max(5)` 將容量提高至 15。用 `Player#create_friend_link` 與對方 `confirm_friend_link` 建立 11 位好友，第一位透過原版登入模型建立上線狀態。再準備送出與收到的待確認各一筆，及不同對象的本人封鎖與遭對方封鎖各一筆。同服未有關係的角色名以「尋友測」開頭兩筆，異服一筆作對照。「零結果」前綴在同服無角色。`empty` 使用完全沒有關係的另一個角色。測名單前先用原版 `achievement_check` 發出已完成成就的獎勵，再用 `clear_notice` 確認這批已處理的成就通知。[好友模型](../../../app/server/src/model/player.rb#L455) · [隔離伺服器](../../../tools/legacy-server/README.md)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user friend-pane --quest-start-password-file /path/to/disposable-password \
  --lobby-friend populated --screens /tmp/unlight-lobby-friend
```

以 SQLite 核對關係和搜尋成員，以實際 `SC12`、`SC9` 和 `SC26` 核對順序、角色裝備及畫面。`populated` 比對 10+1 分頁、四個分類、紅色提示、兩字搜尋錯誤、同服結果和空搜尋。大廳與設定各驗關閉時送出原版成就檢查，且名單瀏覽沿用登入連線及 BGM。重開設定不重送有效快取內的分頁查詢。封包證據只摘錄數字欄位，並在操作前後核對關係表。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [好友規格](lobby-views.md#右側好友清單)

### 重跑雙角色好友關係操作

在隔離 Ruby 準備同服、已完成教學的兩個角色「聯絡驗收甲」與「聯絡驗收乙」。起始無任何關係，好友容量都是 10。第三個角色「聯絡驗收丙」用原版 `Avatar#inc_friend_max(-10)` 準備好友容量 0，提供真實伺服器拒絕。各角色先用原版模型結清啟動成就通知。好友成功後才滿足的成就仍由實際客戶端操作關閉並確認。[隔離服務](../../../tools/legacy-server/README.md) · [原版關係錯誤碼](../../../app/server/src/constants/common_constants.rb#L1419)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4390 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user friendwritea --quest-start-password-file /path/to/private-a \
  --lobby-friend-write --friend-peer-user friendwriteb --friend-peer-password-file /path/to/private-b \
  --screens /tmp/unlight-lobby-friend-write
```

逐一登入甲、乙、甲、乙、甲。驗證 NO 後無關係命令，暫緩真 `SC36` 時 SQLite 已有待認證資料但畫面保持原狀，放行才更新搜尋與等待分頁。乙確認認證後使用同一筆關係列，甲刪除後搜尋並封鎖。乙重新登入讀到狀態 4 且清單留空。甲解除封鎖後用第三個角色觸發容量錯誤 `SC34=64`。全程比對實際封包、原角色 ID、SQLite、已驗證的真角色卡及固定舞台。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [寫入規格](lobby-views.md#好友確認與關係寫入)

### 重跑好友定時刷新與邀請碼

沿用右側好友清單的隔離資料。主角色玩家 ID 為 2，共有 11 位已認證好友。第二頁唯一好友 `friendpane11` 開始時離線。兩個測例分開初始化隔離資料，主角色和第二個帳號皆已完成教學及啟動通知的處理。原版保留同一個好友窗，先在第二頁驗證離線，點 `(444,541)` 開啟邀請碼、`(390,340)` 複製、`(502,234)` 關閉子窗。再從另一條連線登入第二個帳號，等原版的真實計時。比對 `CS8(1,10,10)`、`SC12` 的狀態 2 → 6 和 Online 圖樣。剪貼簿驗收在有讀寫權限的同源 Chromium 進行。[好友隔離資料](#重跑右側好友清單) · [原版計時器](../../../app/client/src/view/FriendListView.as#L303)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4396 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user friendpaneown --quest-start-password-file /path/to/private-a \
  --lobby-friend-invite --screens /tmp/unlight-friend-invite

python3 -Bu tools/legacy-web/check_source_lobby.py --port 4396 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user friendpaneown --quest-start-password-file /path/to/private-a \
  --lobby-friend-refresh --friend-peer-user friendpane11 --friend-peer-password-file /path/to/private-b \
  --screens /tmp/unlight-friend-refresh
```

新版加速主角色的瀏覽器計時，第二個帳號和 Ruby 使用真實時間。暫緩與放行由服務送出的 `SC12`，確認同一畫面在收到回覆前後的好友狀態。其餘檢查涵蓋搜尋、待刷新時關窗、設定的同登入頁次、邀請碼的窗體座標和轉場、剪貼簿及同一組連線。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [好友規格](lobby-views.md#好友定時刷新與邀請碼)

### 重跑大廳整頁道具

使用完成教學的隔離角色，先在原版結清啟動通知。測例持有魔女秘藥 #3、抽獎券 #9、虛擬人物道具 #27 及六件實體外觀，容量為 30，且付款表無待發放的已付款項目。兩版從大廳中央 `btn_e` 進入道具頁，切換身體、服飾、飾品，並返回同一大廳。另點魔女秘藥顯示詳情，再切到對戰清掉選取，核對空清單。[原版四分頁](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-source/original-four-tabs.png) · [原版詳情](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-live/original-detail/05-original-magic-potion-selected.png)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4396 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user friendpaneown --quest-start-password-file /path/to/private-password \
  --lobby-main-item --screens /tmp/unlight-lobby-main-item
```

測例對照 Data `SC6` 內的實體道具、外觀、裝備位元、到期秒數及容量。核對 Lobby 的 `CS17`、`CS25(0)`、實際回覆與同一組連線。道具頁每個子分類按原版定義轉換，驗收沒有發出使用、裝備或丟棄的命令，並確認 SQLite 庫存及付款列。驗收器監看 `ulse02`、`ulse01` 的播放，並確認 `ulbgm02` 保留同一個持續播放的聲道。[驗收腳本](../../../tools/legacy-web/check_source_lobby.py) · [整頁道具規格](lobby-views.md#道具與外觀)

### 重跑整頁道具使用魔女秘藥

使用完成教學的隔離角色 `itemdrawpot`。透過原版 `get_item(3)` 發放兩瓶未使用的魔女秘藥，再用 `energy_use(1)` 把 AP 降為 4/5。付款表只使用無待發放項目的角色。原版與新版各自使用新備份，從大廳中央進整頁道具，先選魔女秘藥，進確認框按 No，再開一次按 Yes。[原版確認畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-potion-live/original/05-no-original-confirmation.png) · [原版封包與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-main-item-potion-live/original/trace.json)

```bash
python3 -Bu tools/legacy-web/check_source_lobby.py --port 4396 \
  --database /path/to/isolated/game_dev2.db \
  --quest-start-user itemdrawpot --quest-start-password-file /path/to/private-password \
  --lobby-main-item-use --screens /tmp/unlight-main-item-potion
```

取消後核對 AP 4/5、兩瓶實體資料、同一選取及無使用命令。確認僅送一次含實體庫存 ID 的 `CS18`。暫緩真正的 `SC28`，讓 `SC17(5,0)` 先到，核對 Ruby 已存檔、AP 顯示 5/5、原選取仍是兩瓶及成功窗尚未出現。放行後只顯示一次「訊息／使用了魔女秘藥」，同頁數量變成一，按 OK 回原選取。再核對原 BGM、實體存檔與返回大廳。[瀏覽器驗收](../../../tools/legacy-web/check_source_lobby.py)

### 重跑整頁使用精靈之藥與古代妙藥

對全新隔離帳號用 `lobby-halls-mutation-fixture.rb` 的 `main-item-ap-medicines` 參數。帳號從 2/16 AP 開始，持有兩瓶 #1、三瓶 #2、兩瓶 #3 與一張有效抽獎券。執行原有瀏覽器檢查器時用 `--lobby-main-item-ap-medicines`。先取消一次，再用一瓶 #1 和兩瓶 #2，依序核對 AP 5、15、16 以及暫緩的實體消耗回覆。滿 AP 時各再試一瓶，核對狀態仍可用、無成功訊息與返回大廳。 [隔離種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_lobby.py)

### 重跑整頁使用其他基本道具

`python3 -B tools/legacy-web/check_lobby_basis_items.py --server <Ruby 工作目錄> --out <輸出>` 會註冊新帳號，以 `lobby-halls-mutation-fixture.rb main-item-basis <角色名>` 發放 10 種基本道具並設定戰績，再從新版整頁道具逐一使用並比對 SQLite 存檔。加上 `--flash-port 4391` 改由 Ruffle 中的原版 Flash 以相同舞台座標操作，輸出同格式的存檔紀錄，兩份可直接比對。

### 重跑整頁配件裝卸與丟棄

`python3 -B tools/legacy-web/check_lobby_parts.py --port <新版閘道> --server <Ruby 工作目錄> --out <輸出>` 以 `main-item-parts` 測例跑五個步驟並存下舞台座標 `stage-points.json`。再加 `--flash-port 4391 --points <該檔>` 由 Ruffle 中的原版 Flash 照同樣座標操作，兩份 `parts.json` 應完全相同。

### 重跑快速比賽

快速比賽需要排名頻道：Ruby 以 `run.py serve … --match-channel --match-channel-rule 4 --match-channel-cpu 2` 啟動（規則 4 為 `CRULE_RADDER`；`--match-channel-cpu` 不為 0 時，等滿 60 到 120 秒會改配 CPU 房）。`python3 -B tools/legacy-web/capture_match_quick.py --server <Ruby 工作目錄> --out <輸出> --scenario cancel|onecard|pvp|cpu` 在新版註冊帳號、進頻道後按快速比賽：`cancel` 按 Cancel 回到房間清單，`onecard` 用單張牌組確認被拒的提示，`pvp` 兩個帳號約 15 秒後配對進 3vs3，`cpu` 單一帳號等到 CPU 對戰。加 `--flash-port <Flash 閘道>` 改在 Flash 跑同一情境（`pvp` 除外），Flash 的快速鍵在 `(284,434)`、Cancel 在 `(390,359)`。同一對帳號 8 小時內不會再被配在一起，腳本每次都用新帳號。

`--scenario mixed --flash-port <Flash 閘道>` 讓一個新版帳號與一個 Flash 帳號同時按快速比賽，配對後新版把對戰打到結算，Flash 每 5 秒存一張（`flash-NNN.png`、`new-NNN.png`），結算後再存 8 組 `result-NN.png`／`new-result-NN.png`。配合 `run.py --match-channel-rule 4 --duel-events '1:damage=1/99;2:damage=1/99;3:damage=1/99'` 讓 Flash 方每回合倒下一人。2026-12-08 實跑：約 15 秒配對成功，Flash 方在換角面板等到計時結束，第 2 回合後結算；新版 WIN（Gem 30、Exp 15）與 Flash LOSE（Gem 9、Exp 5）的結算列版面相同，排名頻道的結算沒有另外的畫面。

### 重跑技能事件

卡值改寫、卡片鎖定、手牌上限與回合數改寫只有少數角色的技能會觸發。`run.py serve … --duel-events '2:max=6,value=6:9;3:lock=2,turn=2;6:unlock,max=4'` 會以 `-r tools/legacy-server/duel-event-probe.rb` 啟動各服務，在指定回合（Ruby 的回合數）的移動階段開始時，對兩位參戰者呼叫原版模型的 `cards_max=`、`rewrite_u_value`／`rewrite_b_value`（前兩張 1 到 60 號手牌）、`card_lock_event`（前 N 張手牌）、`clear_card_locks_event` 與 `set_turn`，不改 `app/server`。另有 `trap=技能/距離/回合/可見`（`trap_update_event`）與 `spring=技能/距離`（`trap_action_event`），例如 `2:trap=276/2/2/1;3:trap=276/2/1/1;4:spring=276/2,trap=276/2/0/1`。兩邊收到相同事件，所以用 `capture_match_flash_guest.py --port <新版閘道> --rule 0 --host-roster 1 --guest-roster 21 --stay --server <Ruby 工作目錄> --out <輸出>` 一次就能拿到新版房主與 Flash 客人的同場畫面。

站立圖的事件也能重跑：`transform=0`（一般變身）或 `transform=1`（貓）、`restore`（解除）、`cat=位置/0或1`、`toys=數量`，各自呼叫目前角色的 `on_transform_event`、`off_transform_event`、`update_cat_state_event`、`stuffed_toys_set_event`。一般變身要用有 `ch` 站立圖的角色（例如卡片 191、261），否則 Flash 載不到圖。

狀態的附加與解除：`buff=狀態/數值/回合數`（1 中毒、2 麻痺、9 封印）直接設定目前角色的狀態並呼叫 `on_buff_event`，`unbuff=狀態` 把回合數歸零並呼叫 `off_buff_event`，這是目前唯一能讓 Ruby 送出 `sc_buff_off_event` 的重跑方式。對戰擷取工具另有 `--host-weapons`、`--guest-weapons`，依站位裝上武器卡（0 表示不裝）。

霧的事件要指定對象（0 或 1 是其中一位參戰者，2 是兩位）：`fog=對象`、`unfog=對象`、`light=對象/1+2`（射程，可留空）、`hide=對象/距離`。兩個用戶端要比同一個視角時用 2。每回合的計畫只執行一次。

### 重跑卡片與道具寶箱

`capture_quest_buffs.py --server <work-dir> --out <dir> --map 4 --quest 15 --treasure` 打完任務 15 的首戰後確認戰果，保存活動卡寶箱（`quest-treasure.png`）與確認後的路線。`--map 4 --quest 12` 是途中的角色卡寶箱。`--map 28 --quest 759 --roster 310,470,530` 是道具寶箱，敵人較強，要帶三張高等級卡。戰鬥的封包存成 `wire.json`。`--walk` 用在整條路線沒有敵人的任務：`--map 5 --quest 65 --walk`（活動卡、角色卡、Gem、Gem）、`--map 10 --quest 214 --walk`（道具、角色卡、活動卡、道具）、`--map 4 --quest 36 --walk`（空地、空地、角色卡），每個寶箱存成 `walk-treasure-N.png`，通關存成 `walk-clear.png` 與 `walk-after-clear.png`。`quest-grant-fixture.rb` 會補足開始任務所需的 AP。

### 重跑頻道與對戰聊天

`python3 -B tools/legacy-web/check_match_chat.py --port <新版閘道> --server <Ruby 工作目錄> --out <輸出>` 需以 `--match-channel` 啟動 Ruby 與閘道。腳本註冊兩個帳號進同一頻道，先互傳頻道訊息，再讓一方切到 Ch:B 確認兩邊收不到對方。接著開 1vs1，在對戰中互傳訊息，檢查黃字、分頁與對手說話圖示的透明度，最後印出 Chat 連線送出的 `CS6`、`CS7`、`CS9`、`CS10`。

### 重跑觀戰

`node --test tools/legacy-web/check_watch_duel.mjs` 以三份原版 WatchServer 封包重播觀戰核心：從頭觀看的 1vs1 整場到第 8 回合結算、第 3 回合中途加入的整場，以及打滿 18 回合後才收到 `SC92` 的整場。另驗房主手牌依位置出入桌面、`ERROR 4` 中止與 `SC96` 離房。`fixtures/watch-combat-join.json` 收錄兩份攻防出牌階段進場的原版封包：對手攻擊階段進場（重送的點數、`def_a` 階段列）與房主攻擊階段進場（桌面已有兩張牌、`def_b` 階段列、技能獎勵與初擊獎勵排進該組攻防的演出佇列），兩份都重播到下一回合。出牌階段以外的時點進場則驗立即持有重送的手牌、下一回合照常補牌。

`python3 -B tools/legacy-web/capture_match_watch.py --port <新版閘道> --server <Ruby 工作目錄> --out <輸出> --enable-watch` 需以 `--match-channel` 啟動 Ruby 與閘道。`--enable-watch` 只改隔離資料庫的頻道 `watch_mode`。腳本讓兩個新版帳號開 1vs1 並全力出牌，第三個帳號選滿房、按觀戰並確認，每次畫面狀態改變就截圖，最後存下 Watch 連線的封包 `watch-trace.json`。加 `--join-turn 3` 改在第 3 回合才進場，再加 `--join-phase moved` 會等到該回合的攻防才進場；`--rule 1` 改為 3vs3。腳本進場後會送一行觀眾聊天，確認觀眾收到而兩位對戰者收不到。要在出牌階段中進場，加 `--idle guest`（該玩家完全不操作，每個階段等約 60 秒逾時）或 `--hold host`（房主出兩張牌但不按 OK，等到房主的牌已在桌面才進場；再加 `--join-role defense` 改等房主的防禦階段）。加 `--flash-port <Flash 閘道>` 會多開一個 Ruffle 中的原版 Flash 觀眾在同一時點進場，舞台畫面存成 `flash-NNN.png`，可與新版觀眾的 `watch-NNN.png` 並排。Flash 觀眾登入約需 100 秒，所以在開戰前就先進到房間列表。新增素材後須重啟閘道，靜態路由在啟動時建立。

素材重匯：`python3 -B tools/legacy-web/extract_quest_detail_art.py <素材根目錄> source-login/quest-art --swfdump <swfdump> --battle-bonus` 只重匯 Bonus 提示（初擊、技能、一擊擊倒、生還各數值）；`python3 -B tools/legacy-web/extract_battle_card_art.py <素材根目錄> source-login/battle-card-art --swfdump <swfdump> --action-frames` 只重匯行動牌的正面與四種牌背。新增圖檔後須重啟閘道。

3vs3 換角：`fixtures/watch-change-join.json` 是觀眾在對手死亡換角時進場的原版封包，測例驗兩隊候補都被遮蔽、等待期間的 `SC42`、下一回合房主自己的死亡換角，以及已知與剛公開角色的 HP。實跑加 `--rule 1 --join-change`（等任一方的換角面板出現才進場，並在進場後連拍 14 張）或 `--rule 1 --meek-host`（房主全程不出牌，角色會逐一倒下）。`--join-turn 1 --hold guest --join-role attack` 在對手已出兩張攻擊牌時進場，進場連拍的紀錄行尾是對手手牌與桌面張數。

### 重跑狀態效果圖示

整套單元測試：`node --experimental-vm-modules --test $(ls tools/legacy-web/*.mjs | grep -v quest_battle_fixture)`，目前 473 項全過。少了 `--experimental-vm-modules` 時，用到 `vm.SourceTextModule` 的教學與商店檢查會在載入時失敗。`quest_battle_fixture.mjs` 是 `check_battle_fixture.py` 送進瀏覽器的頁面腳本，不是 node 測試。

`node --experimental-vm-modules --test tools/legacy-web/check_quest_buffs.mjs tools/legacy-web/check_game_duel.mjs tools/legacy-web/check_watch_duel.mjs`：第一份驗四個狀態命令的欄位順序、清單規則（同 ID 改寫、依 ID 與數值移除、倒數上限 9、歸零移除、解除保留控制）、桌面排序、演出時機與圖集內容；後兩份以 `fixtures/match-buff-duel.json` 的原版封包重播房主的 Game 連線與觀眾的 Watch 連線，確認「一閃」的 `SC73` 與回合末 `SC75` 都排進所屬攻防的演出佇列，以及第 6 回合進場時 `SC93` 重送的狀態。

實跑沿用觀戰腳本：`python3 -B tools/legacy-web/capture_match_watch.py --server <Ruby 工作目錄> --out <輸出> --host-roster 131 --guest-roster 42 --host-attack-face 4` 讓房主每次攻擊前把一張牌轉成移動面以發動「一閃」；`--host-roster 42 --guest-roster 1 --host-attack-face 5 --passive-guest` 讓利恩以特殊牌發動「劫影攻擊」，訪客不防禦以確保命中；加 `--join-turn 6` 讓觀眾在已有狀態時進場。三端的狀態清單一有變化，腳本就存 `buff-NNN-<角色>.png`，並把房主的原始封包存為 `host-wire.json`。只放怪物卡的牌組無法建房。

中毒、麻痺與封印：`--host-roster 155 --guest-roster 434 --host-attack-face -5 --passive-guest --meek-guest --stay`。負的 `--host-attack-face` 讓房主把帶該面的牌與兩張槍牌留在手上，手牌湊滿該面 2 點且有符合距離的武器牌時才翻面、全數出牌，其餘攻擊一律放棄；`--meek-guest` 讓訪客全程不出牌，`--stay` 讓雙方都不前進、房主也不在移動階段出牌，距離維持中距離。多妮妲的「殘虐傾向」三選一隨機，一場約發動兩次，沒抽到中毒就重跑。攻防以外的 HP 演出進行中時狀態列尾端多一個 `|hp`，腳本在那一刻不等待直接截圖，可以看到圖示尚未倒數。解除：把訪客換成 `--guest-roster 351 --guest-move-face 5`（拿掉 `--meek-guest`），C.C. 每個移動階段出一張特殊牌發動「滅菌空間」。對應的重播測例是 `fixtures/match-poison-duel.json`（房主 Game 連線與觀眾 Watch 連線到第 13 回合發牌，另有解除那一場到第 3 回合發牌），由 `check_game_duel.mjs` 與 `check_watch_duel.mjs` 讀取。

技能特寫與立繪涵蓋：`python3 -B tools/legacy-web/check_feat_clips.py --assets /tmp/unlight-legacy-build/assets/public` 逐格比對瀏覽器播放器與烘焙圖，加 `--all` 把 1238 支 `cutin*.swf` 全部播完（約 10 分鐘）。`node --test tools/legacy-web/check_swf_clip.mjs tools/legacy-web/check_battle_stand_coverage.mjs` 驗 SWF 解析與「每張角色卡的立繪、開場圖與移動特寫都存在」。新增美術、字型或腳本檔後要重啟閘道，路由在啟動時登記。

全角色掃場：`capture_match_3v3.py --rule 1 --scenario finish --aggressive --wait 5 --host-roster A,B,C --guest-roster D,E,F`，一場約 9 分鐘。`--wait` 是對戰結束後的停留秒數，不是逾時。看記錄裡有沒有 `uncertain`、頁面錯誤，以及回合是否停在同一階段超過一分鐘。移動階段倒下的重現：Ruby 加 `--duel-events '1:buff=1/1/9'`，對戰用 `--host-roster 421,1,41 --guest-roster 1,41,351 --scenario finish --draw`。

獎勵骰固定候選：`run.py serve … --reward-plan 'event_card@11,weapon_card@58,own_card@12,random_card@16'`（`reward-probe.rb` 包住 `Reward#select_genre`，不改 `app/server`），加 `--duel-events '1:damage=1/99'`，再以 `--map 22 --quest 579` 打第一格的獎勵骰地形。每筆是「genre@RewardData 列」，依候選順序取用。

怪物技能掃場：只站在後段地格或襲擊裡的 CPU 牌組，用 `run.py serve … --quest-enemy` 啟動原版 Ruby（以 `-r tools/legacy-server/quest-enemy-probe.rb` 包住 `Avatar#get_land_enemy`，不改 `app/server`），再以 `capture_quest_buffs.py --map 108 --quest 10432 --roster 5,15,25 --enemy <cpu_card_datas.id>` 打第一格。腳本在發任務後把「頭像 ID 與 CPU 牌組 ID」寫進 `<Ruby 工作目錄>/quest-enemy.txt`，Ruby 每次進格都重讀這個檔，只替換原本就有敵人的格子。復活角色（`chara_cards.kind` 8，ID 2001 起）是玩家卡，直接放進 3vs3 掃場。

原版 Flash 任務戰鬥：`capture_quest_flash.py --server <Ruby 工作目錄> --out <輸出> --map 108 --quest 10432 [--enemy 10061] --click 462,240,8000 --click 590,51,6000 --click 37,88,8000 --click 222,120,10000 --seconds 900`。四個點依序是大廳 QUEST、任務清單第一列、START、第一格；之後每 4 秒存一張舞台，任一階段燈亮就按 OK（不出牌）。Flash 的 SWF 只連 port offset 7900 的那組 Ruby。加 `--inspect N` 時從第 N 張起每張都滑入並翻看敵方卡（存 `inspect-NNN-front/back.png`）；新版對應 `capture_quest_buffs.py --inspect-turn N`，從第 N 回合起每回合攻防時翻看一次，並另存結算畫面穩定後的 `quest-result-ready.png`。Flash 加 `--after X,Y[,WAIT]` 在對戰迴圈後依序按下（結算 OK 約 `(656,616)`，要等結算動畫約 25 秒），新版加 `--after-result` 自動按結算與任務結束面板的 OK。

Flash 對照：`python3 -B tools/legacy-web/capture_match_flash_guest.py --port <新版閘道> --server <Ruby 工作目錄> --out <輸出> --rule 0 --host-roster 131 --guest-roster 42 --host-attack-face 4 --seconds 600`。原版訪客不操作，每個階段約等 60 秒，一回合約 4 分鐘。要對照我方圖示與說明提示時改用 `--host-roster 155 --guest-roster 434 --host-attack-face -5 --stay --flash-hover 332,326`：Flash 的滑鼠每 16 秒有 8 秒停在訪客第一個桌面圖示上，存下的畫格同時有帶提示與不帶提示的版本。要量繁中文字型與外框，原版閘道加 `--tcn-device-font <cwming.ttf>`，隔離 Ruby 加 `--duel-events '1:buff=2/1/20,buff=1/1/20'`，可在第一回合同時重現中毒與麻痺。素材重匯：`python3 -B tools/legacy-web/extract_quest_buff_art.py <素材根目錄> source-login/quest-buff-art --ffdec <ffdec.jar>`。

說明提示：觀戰腳本加 `--hover-buffs`，每次某一端的狀態清單變動並截圖後，滑鼠依序停在該端看得到的圖示（桌面與角色卡）上 0.8 秒，紀錄「help」一行（游標位置、提示文字、外框在舞台上的位置與大小）並另存 `buff-NNN-<角色>-help<序號>.png`。外框左上角應在游標 + (14, 23)，單行高 25 px。牌組 COST 提示的同一組數值由 `check_source_hall_mutations.py --case deck-monster-first`（種子 `equipped-character`）檢查。

任務 PvE：`python3 -B tools/legacy-web/capture_quest_buffs.py --server <Ruby 工作目錄> --out <輸出> --roster 42 --attack-face 5 --map 4 --hover-buffs`。腳本註冊一個拋棄式帳號，用 `match-3v3-fixture.rb` 把指定角色放進牌組，再用 `quest-grant-fixture.rb` 經原版模型的 `quest_map_clear(map - 1)` 與 `get_quest(map, 0)` 取得一張已發現的任務；新版登入後關掉成就通知、開始任務、依序進入開放的地格直到遇敵，之後照對戰腳本的方式出牌。狀態清單或 Bonus 計數一有變動就輸出一行並截圖。`--roster 131 --attack-face 4 --map 1` 是弗雷特里西的 ATK+；蝙蝠只有 1 HP，要看倒數請用地圖 4。

敵人對玩家施加狀態：`python3 -B tools/legacy-web/capture_quest_buffs.py --server <Ruby 工作目錄> --out <輸出> --map 7 --quest 105 --meek --roster 440 --hover-buffs`。`--quest` 讓 `quest-grant-fixture.rb` 把抽到的任務換成同一張地圖的指定任務（105 的第一格是會噴毒的大蛙 L2），`--meek` 讓玩家全程不出牌，#440 的 HP 21 足以撐過數次中毒。

### 重跑空地與固定 Gem 後續戰

使用獨立的隔離測試角色，各以 Deck 1 持有卡 21、起始 AP 5/5，並完成教學狀態。經原版 `quest_map_clear(map - 1)` 設定可達區域，再由模型執行 `get_quest(map, 0)`。「山丘矮人」用 map 2、搜尋種子 22。「紫色泥沼澤2」用 map 4、搜尋種子 106。核對得到的任務分別為 4 和 32、AP 4/5，兩位角色保存初始傷勢 `[1,0,0]`。戰鬥使用原有 Ruby 時間及亂數。[原版搜尋](../../../app/server/src/model/avatar.rb#L2798)

沿用本頁 `--quest-start-user` 的啟動方式。空地用 `--quest-peaceful empty`。Gem 用 `--quest-peaceful gem` 進格 5，或以另一位新角色加 `--quest-peaceful-gem-slot 3`。空地暫緩真實 `SC19`，Gem 暫緩真實 `SC25`，接著各暫緩同一 Quest 的 Pong。核對棋子、可進格與餘額何時更新。Gem 翻牌後才啟用本機 OK，且翻牌音只播一次。兩條路徑再暫緩 `SC40`，核對同一任務、Deck 1、實際傷勢和唯一一次 Ready。道路戰場檢查兩張可循環的原始遠景及 `bgm002.mp3`。泥潭戰場檢查靜止原始底圖及 `bgm003.mp3`。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py) · [任務原版規格](quest-pve.md#非戰鬥地形與續戰)

### 重跑道路終局與右線四次寶箱

「山丘矮人」勝利與敗北使用不同測試角色，在 `--quest-peaceful empty` 後加 `--quest-peaceful-complete win` 或 `defeat`。起始傷勢各為 `[1,0,0]` 和 `[4,0,0]`。「紫色泥沼澤2」用 `--quest-peaceful gem --quest-peaceful-complete win`，從傷勢 `[1,0,0]` 開始。可在限定角色的隔離 Ruby 對局初始化前使用種子 0，保留原版計時與真實判定。根據 `SC44`、`SC45` 檢查手牌，再依原版距離和先手執行移動、攻守。格 10 同時核對正值 `SC77` 在第一組防禦前回復生命。[原版種子、出牌與資料庫測例](/workspace/shared/unlight-web-port/flash-parity/quest-branch-model/README.md)

右線依次核對格 1、5、8、10 的 30、30、50、30 Gem，使用實際 `SC25` 和各格確認，保留牌組和傷勢。末戰的寶物餘額與可能的成就後總餘額各自核對。暫緩真實 `SC25`、Pong、`SC40` 或末戰 `SC24` 時，分別核對腳本標記的畫面及輸入狀態。最後依序確認戰果、寶箱、通關，在原世界地圖按 Back，確認唯一 `CS2` 只關閉 Quest。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py) · [原版路徑與待驗項](quest-pve.md#道路終局與泥潭後續格)

### 重跑泥潭左線及先鋒卡寶箱

用另一個隔離角色、Deck 1 的卡 21、原版搜尋種子 106 與傷勢 `[1,0,0]` 建立持有任務。只在這個角色的原版 `MultiDuel` 初始化前設種子 1，保留實際 Ruby 計時。沿用 `--quest-start-user` 與對應的密碼檔，以 `--quest-peaceful gem --quest-peaceful-gem-slot 3 --quest-peaceful-complete win` 執行。腳本核對格 3、6、10 的原版發牌、距離與攻守選擇，分別打 1、2、1 回合。[原版戰鬥及存檔](/workspace/shared/unlight-web-port/flash-parity/quest-q32-left-source/seed1-quest32-left.json) · [先鋒選卡查核](/workspace/shared/unlight-web-port/flash-parity/quest-q32-left-source/VANGUARD.md)

舞台 0 檢查城堡和欄杆、6 處燭光原始位置及同步畫格、`bgm000.mp3`。格 6 核對同一持有任務的 `SC19=74`，實體卡 `SC13` 與實際卡號 `SC25 [6,1,21]`，以及後續 `SC20` 和 Pong。確認前讀 SQLite 的 Binder 與原牌組。格 10 先驗六點傷勢與原地回復，再檢查末格寶箱、通關及 Back。保留舞台、寶箱、封包、音效與存檔。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py) · [左線逐項規格](quest-pve.md#泥潭左線與先鋒卡)

### 重跑高低獎勵骰

各用獨立角色持有 q568「魯比歐那的殘渣1」。原版搜尋種子 190，地區旗標 21，搜尋和開始各扣 4 AP。保留同一個 Deck 1 的卡 25 或 30，並在兩戰初始化前限定該角色設種子 1。出牌計畫分別為 1＋1 或 2＋2 回合，其餘使用原本的 Ruby 計時、牌與骰。[原版角色與操作準備](/workspace/shared/unlight-web-port/flash-parity/quest-reward-dice-source/README.md)

固定舞台測試沿用 `--quest-start-user` 及對應密碼檔。另傳 `--quest-high-low high` 驗 Next 後猜高，或 `--quest-high-low get` 驗直接領取。保留 `SC123`、`SC124` 及 `SC38/126` 的實際等待畫面，檢查按鈕何時啟用、對局合計與帳戶絕對值，以及續行格 7 是否保留原任務和原牌組。道具以真 `SC11` 和 SQLite 查核，角色卡用 `SC38` 的實體 ID 對照 Binder。[固定舞台腳本](../../../tools/legacy-web/check_source_lobby.py) · [高低獎勵骰規格](quest-pve.md#高低獎勵骰)

```bash
python3 tools/legacy-web/check_source_lobby.py --port 4389 \
  --database /path/to/isolated/app/server/data/game_dev2.db \
  --quest-start-user q568-fixture --quest-start-password-file /path/to/disposable-password \
  --quest-high-low high --screens /tmp/unlight-q568-high
```

每次重跑使用另一位仍持有 NEW q568、進度 0、4/8 AP 的隔離角色。兩戰後核對實際目前 AP 和上限，滑入原路線第 7 格並驗地形名稱與說明。留存最後一張場景截圖及 `quest-high-low-wire.json`。[已驗證測例與固定尺寸截圖](/workspace/shared/unlight-web-port/flash-parity/quest-high-low-live/README.md)

使用 `--quest-high-low item` 可重跑敗猜與道具分支。角色持有兩份幸運四葉草、一份白色石楠1 和一份白色石楠3，Deck 1 使用 Lv5 古魯瓦爾多。限定該隔離角色的第 5 格首次擲骰種子為 3。先猜高再用四葉草，接著猜低、使用不足的石楠1，再用石楠3 領取。腳本依序核對真實 `SC127`、暫緩效果回覆時的「信息」提示、同一連線的沉默拒絕、單次入庫及返回。比對過場時只在截圖前暫停 High／Low 的淡入動畫，截圖後恢復播放。[原版測例準備及規格](/workspace/shared/unlight-web-port/flash-parity/quest-reward-dice-source/CONSUMABLES.md) · [兩版完整驗收](/workspace/shared/unlight-web-port/flash-parity/quest-high-low-item-live/README.md)

使用 `--quest-high-low terminal-exit` 或 `--quest-high-low terminal-get` 重跑 q568 終局。沿用隊伍、搜尋及首格種子 1，第 5 格對局種子 3，兩回合前進且空手完成防守和攻擊。每個模式用新的隔離角色。先驗 `SC24` 暫緩時無法發獎勵操作，再驗 `SC38` 或 `SC126` 暫緩時的結算畫面。核對兩次 OK 為本機操作，返回地圖時容量 `0/4` 已載入原版明朝體，Back 經一次 `CS2` 關閉 Quest，原有四條服務連線保留。音效依觸發順序留下每個播放請求，同時核對各聲音成功開始播放。[原版終局操作與存檔](/workspace/shared/unlight-web-port/flash-parity/quest-reward-dice-source/TERMINAL.md) · [兩版實跑證據](/workspace/shared/unlight-web-port/flash-parity/quest-highlow-terminal-live/README.md)

## 牌組、商店和暗房的固定帳號

另開一個隔離 Ruby 階段，以 `--playtest-user hallfixtureqa` 建立帳號。從該階段的 `app/server` 目錄執行下列種子，建立首副牌組、空的第二副、Binder 兩張角色卡和五張實體票券。回工作樹執行瀏覽器測例，從同一次登入走三個正式大廳入口。腳本檢查固定舞台、分頁、資料、音樂、返回焦點、保留連線，以及瀏覽前後的庫存與貨幣。 [固定帳號種子](../../../tools/legacy-server/lobby-halls-fixture.rb) · [完整瀏覽器測例](../../../tools/legacy-web/check_source_halls.py)

```bash
repo_root=/path/to/Unlight
cd /path/to/isolated-ruby/app/server
UNLIGHT_LEGACY_STAGE="$PWD" ruby "$repo_root/tools/legacy-server/lobby-halls-fixture.rb" \
  "$repo_root/tools/legacy-server/isolated_server.rb" hallfixtureqa
cd "$repo_root"
python3 -B tools/legacy-web/check_source_halls.py --port 4390 --user hallfixtureqa \
  --database /path/to/isolated-ruby/app/server/data/game_dev2.db \
  --password-file /path/to/private/password-file --screens /tmp/unlight-lobby-halls
```

## 驗證購買、銅抽與牌組儲存

使用全新的隔離 Ruby 階段與 `hallfixtureqa` 帳號。預設種子建立 1,000 Gems、一張有效抽獎券、可加入首副牌組的卡，以及同角色不同卡號的對照。暗房實跑時，在啟動該隔離階段前加入以下環境設定，指定抽獎亂數種子。票券扣除、獎品選擇、入庫和錯誤回覆仍由原版 Ruby 執行。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [隔離亂數設定](../../../tools/legacy-server/lobby-halls-bronze-rng.rb)

```bash
repo_root=/path/to/Unlight
export UNLIGHT_HALLS_MUTATION_PLAYER=hallfixtureqa
export RUBYOPT="${RUBYOPT:+$RUBYOPT }-r$repo_root/tools/legacy-server/lobby-halls-bronze-rng.rb"
```

服務啟動後，從該階段的 `app/server` 目錄執行種子，再回工作樹跑指定案例。每次實際寫入測例使用重新建立的階段。測例可以暫緩原版終止回覆，核對提示與牌組存檔的畫面時機，放行後再查資料庫。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

```bash
cd /path/to/isolated-ruby/app/server
UNLIGHT_LEGACY_STAGE="$PWD" ruby "$repo_root/tools/legacy-server/lobby-halls-mutation-fixture.rb" \
  "$repo_root/tools/legacy-server/isolated_server.rb" hallfixtureqa
cd "$repo_root"
python3 -B tools/legacy-web/check_source_hall_mutations.py --port 4390 \
  --user hallfixtureqa --database /path/to/isolated-ruby/app/server/data/game_dev2.db \
  --password-file /path/to/private/password-file --case all --screens /tmp/unlight-hall-writes
```

事件卡購買、銀抽、金抽及牌組移除使用 `extended`。在種子指令的帳號參數後加上 `extended`，再用 `--case extended` 執行瀏覽器。這組帳號有八張實體券、1,000 Gems，第一副牌組有三張角色卡。銀抽及金抽分別固定種子 3 與 0，保留原版挑選、扣券和入庫流程。`short` 種子搭配 `--case darkroom-short` 另驗兩張券時的拒絕。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [亂數設定](../../../tools/legacy-server/lobby-halls-bronze-rng.rb)

牌組換位、武器卡混合付款與銅抽預覽使用種子 `reorder-coin` 搭配 `--case reorder-coin`。這組帳號有 2,000 Gems、10 枚實體鐵幣、1 枚實體金幣及 1 張券，首副牌組 `[21,1,31]` 的三個位置皆無附掛卡。預先透過原版 Ruby 發放武器 #2 並結清首次武器成就，讓測例獨立檢查武器 #1 的交易。預設依序執行牌組、商店及銅抽，並暫緩真實 `SC67`、`SC25`、`SC39`。`--case deck-reorder` 或 `--case shop-coin` 可用同一種子分開執行。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

怪物首位警告、附掛武器與事件卡換位，以及一般角色卡購買，使用種子 `equipped-character` 搭配 `--case equipped-character`。首副牌組為 `[21,1004,31]`，兩側各有一張武器及事件卡，中央怪物的事件卡 #17 在卡內位置 1。先驗把中央卡拖到首位及反向操作都開警告且不寫入，再交換兩側。商店以 2,000 Gems 買兩張「艾依查庫」#11，核對實體卡、餘額及拒絕回覆。`--case deck-monster-first`、`--case deck-equipped` 或 `--case shop-character` 可在各自獨立的同種子帳號執行。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

武器與事件卡分頁及商店數量欄使用種子 `slot-browse` 搭配 `--case slot-browse`。沿用 `equipped-character` 的五件附掛，另在卡冊加入武器 #2 與事件卡 #9 各兩張。牌組測例核對已裝備與卡冊中的實體卡、詳情、數量、切到空牌組及返回。商店測例將人物卡 #11 的數量切至 2，檢查收合視圖及焦點後按 No。兩段皆對照操作前後的原版 Ruby 存檔。`--case deck-slot-browse` 或 `--case shop-character-focus` 可分別執行。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

武器與事件卡裝卸使用種子 `slot-edit` 搭配 `--case slot-edit`。在 `slot-browse` 的庫存加一張白色事件卡 #33。先試掛到已有武器的首位，以及把白卡拖到無白槽的首位。合法草稿依序把武器 #208 放回卡冊、將 #2 裝到首位、把白卡 #33 裝到中央角色、把無色事件 #9 裝到首位並卸下中央事件 #17。新版在 Back 時逐筆暫緩真 `SC68`，放行後讀資料庫並重新開啟牌組。也可用 `node --test tools/legacy-web/check_deck_slot_plan.mjs` 在隔離環境驗證排序、拒絕及六筆位置。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [單元測試](../../../tools/legacy-web/check_deck_slot_plan.mjs)

商店衣裝選取與暗房道具速查使用種子 `clothes-potion` 搭配 `--case clothes-potion`。使用原版配發的穿戴 #42、未持有的同類衣裝 #69、6,000 Gems、4/5 AP、兩瓶魔女秘藥和一張有效票券。商店驗衣裝圖集、兩種持有數字、切換內外分頁、Reset 懸停和原角色。暗房先暫緩原服的金抽券不足回覆並打開道具窗，核對警告關閉後的焦點，再逐筆放行同一瓶實體秘藥的 AP 更新與消耗回覆。全程核對暗房 BGM 與票券。可個別執行 `--case shop-clothes`、`--case darkroom-item-pending` 及 `--case darkroom-item`。 [帳號種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [回覆交錯重播](../../../tools/legacy-web/check_lobby_commerce_race.mjs)

衣裝購買和滿 AP 再用秘藥沿用 `clothes-potion` 種子，使用 `--case clothes-purchase-full-ap`。先以 No 取消衣裝確認，再以 Yes 花 5,000 Gems 買 #69。核對新實體的穿戴旗標為 0、#42 保持穿戴、原服餘額為 1,000。暗房在第一瓶確認後，再按一次原本可用的秘藥。第二瓶保持可用，驗收另讀原服的嘗試時間，並確認暗房的選取、票券、AP 和音樂。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [固定 Ruby 模型證據](/workspace/shared/unlight-web-port/flash-parity/lobby-clothes-purchase-full-ap/stock-ruby-clothes-purchase-full-ap.json)

身體與配件交易、暗房紀錄與好友沿用 `clothes-potion` 種子，搭配 `--case body-accessory-record-friend`。從 6,000 Gems 開始，在「身體 → 眼睛」買 #4，再到「配件 → 臉」買 #83，各扣 2,000。核對兩張未穿戴實體及原穿戴。暗房測例保留一張票券和 4/5 AP，驗紀錄、好友的開關、有效焦點、讀取回覆及音樂，再重跑金抽等待時的道具視窗。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

商店共用側欄和暗房 AP 搭配 `clothes-potion` 種子與 `--case shop-drawers-darkroom-ap`。先核對 4/5 AP 的暗房倒數，再到商店選取衣裝 #69，開關紀錄與好友，並經道具速查使用第一瓶實體魔女秘藥。逐筆放行原服 AP 和消耗回覆，核對使用訊息、商品選取、錢包和音樂。返回暗房後驗 5/5 AP 的原文與滑出時收起。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

商店單件確認上的側欄使用全新的同一種子執行 `--case shop-quote-drawers`。從未送出的 #69 確認依序開啟好友與道具，核對兩個確認鍵在側欄開啟時不接收輸入，並在道具視窗內逐筆放行真實 AP 和秘藥消耗回覆。關閉後還原原確認的 No 焦點，取消並核對沒有交易。暗房自然回復另用一個新帳號執行 `--case darkroom-ap-expiry`。登入後以原版模型縮短到期時間，維持原版心形倒數，在暗房暫緩真實滿值回覆，核對資料庫先回滿而畫面仍等候放行。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

商店數量確認使用獨立的 `clothes-potion` 帳號執行 `--case shop-quantity-drawers`。先從商店實際入口與重新進場驗三個側欄，再於道具報價選數量 2。紀錄、好友、道具逐一開關並保留報價。暫緩及放行原版藥水回覆後按 No，核對仍是同一次登入，購買指令數為零。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

牌組拖放回歸使用獨立帳號。`equipped-character` 搭配 `--case deck-remove-equipped`，把中央角色拖回卡冊，暫緩角色或附掛卡的回覆，再驗證原服存檔與重開後的位置。預設 `classic` 種子搭配 `--case deck-remove-sole`，把最後一張未附掛裝備的角色拖回卡冊，保留原牌組及選用索引，再把同一張實體卡拖回。每次寫入都在 Back 才開始。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

牌組選擇器以全新的 `equipped-character` 帳號執行 `check_source_halls.py --deck-selector-only`。用固定座標核對 Deck 1、空 Deck 2、返回與循環，並驗證鄰近卡匣的實際實體卡、五種分類、露出及被遮住的命中範圍。Back 回同一大廳，瀏覽前後的存檔一致。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_halls.py) · [兩版對照](/workspace/shared/unlight-web-port/flash-parity/lobby-user-regressions/deck-selector/README.md)

商店與牌組慢速資源回歸使用全新的 `classic` 帳號，執行 `check_source_hall_mutations.py --case shop-deck-controls`。舞台仍為 780×680，測試使用置中的桌面視窗與裝置像素比 1.25。逐一實點商店右側三個入口，核對兩種購買確認窗的原始切線，再暫緩一張實際角色插畫。用原始座標切換牌組與分頁，拖放待圖的實體卡，核對 Back 前零寫入，Back 後存入原服。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [畫面與存檔證據](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-regressions/README.md)

使用 `--case shop-deck-cold-controls` 另驗初始商品縮圖尚未到達時，商店三個側欄及報價確認仍可操作。放行後核對原始縮圖，取消報價不送購買寫入。牌組同時暫緩卡面、箭頭狀態圖和裝備卡美術清單，在素材到達前切換下方牌組及分頁、拖放角色卡，再按 Back 驗證原服寫入。 [慢速素材測例](../../../tools/legacy-web/check_source_hall_mutations.py)

以全新 `classic` 種子執行 `--case shop-deck-scroll-controls`，另暫緩 Reset 懸停圖，並在較矮的視窗以滑鼠按住卡牌、捲動頁面後放到原牌組第二格。核對指標、卡影、Back 前的草稿和 Back 後的原服存檔。只驗捲動時可用 `--case deck-scroll-drag`。以 `equipped-character` 種子執行 `--case deck-selector-event-pending`，暫緩事件主檔請求，核對兩排分頁與牌組箭頭，再確認放行資料前後的附掛角色換位。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [畫面和存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-followup/README.md)

`shop-deck-scroll-controls` 在 1111×821 視窗、裝置像素比 1.25 核對兩種購買確認窗的四邊。另以 `equipped-character` 執行 `--case deck-selector-character-pending`，暫緩角色主檔以驗下方箭頭、露出的卡匣籤和上方分頁。以 `classic` 執行 `--case deck-side-card-drag`，從卡冊拖卡至空 Deck 2，重新進入後重現原版遮擋，再於露出的卡面中斷拖曳、重新選取並將同一張卡存回卡冊。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [實拍與封包](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/README.md)

同一個 `shop-deck-scroll-controls` 測例另暫緩紀錄視窗主檔後切好友，重開商店再暫緩道具主檔後按 Back。核對晚到回覆、視窗鎖、單件與數量報價，以及第一副牌組的個別成本顯示和原版卡籤。在另一個新 `classic` 帳號用 `--case deck-catalog-retry`，讓第一次角色主檔回傳 HTTP 503，第二次交回真實 gateway，再拖放、按 Back、以 `SC67` 確認並重新開啟。 [兩版實拍與本次結果](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-control-audit/README.md)

以 `clothes-potion` 執行 `--case shop-pending-drawers`。先暫緩兩份商品主檔，實際點開右下三個側窗。放行主檔後購買衣裝 #69 並暫緩真 `SC25`，再次檢查三個側窗，核對只收到一件新衣裝、沒有道具使用寫入，結算後恢復原側窗焦點。 [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [等候成交畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-shop-deck-second-deck/README.md#商店)

帶裝備的末張角色以 `equipped-sole` 執行 `--case deck-clear-sole-equipped`。混編牌組另開 `equipped-character` 帳號執行 `--case deck-clear-mixed`。兩個測例都從實際牌組入口把首位角色拖回卡冊，驗證草稿、Back 才依序寫入角色與附掛卡、重開後留在同一空牌組。逐筆放行原服回覆並核對存檔。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py)

Premium 使用全新的隔離帳號，執行 `lobby-shop-premium-fixture.rb` 並指定 EX 幣數量 1，再跑 `--case shop-premium`。從商店真入口開四個次分頁，依序驗取消、購買 #38、暫緩錢包回覆、幣不足拒絕與重新進場。另用原版封包重播核對各類商品和扣幣驗證。 [固定帳號](../../../tools/legacy-server/lobby-shop-premium-fixture.rb) · [瀏覽器檢查器](../../../tools/legacy-web/check_source_hall_mutations.py) · [封包回歸](../../../tools/legacy-web/check_lobby_commerce_race.mjs)

Premium 其餘四類使用同一種子但指定 EX 幣數量 25，再跑 `--case shop-premium-types`。依序購買部件 #269、人物卡 #301、事件卡 #59、武器卡 #27，核對扣幣實體、Gems、入庫及耗盡後重新進場。部件先選 2，核對確認預覽與原版實際的一件交易。 [四類瀏覽器回歸](../../../tools/legacy-web/check_source_hall_mutations.py) · [成交畫面](/workspace/shared/unlight-web-port/flash-parity/lobby-library-premium/premium/README.md)

### 重跑圖書館瀏覽

註冊獨立測試帳號後，在隔離 Ruby 目錄用 `library-browse-fixture.rb` 接收固定實體卡，再以同一目錄的資料庫和帳密跑瀏覽器檢查。測例從正式大廳入口進場，核對未持有卡、普通與 R2、翻頁、復活、故事標題、怪物和返回。瀏覽過程比對 Lobby 與 Data 封包、原服存檔及登入連線。 [固定帳號](../../../tools/legacy-server/library-browse-fixture.rb) · [瀏覽器檢查](../../../tools/legacy-web/check_source_library.py)

```bash
UNLIGHT_LEGACY_STAGE="$server_dir" ruby "$repo/tools/legacy-server/library-browse-fixture.rb" \
  "$repo/tools/legacy-server/isolated_server.rb" librarybrowseqa
python3 -B tools/legacy-web/check_source_library.py --port 4390 --user librarybrowseqa \
  --database "$server_dir/data/game_dev2.db" --password-file "$proof_dir/library-password" \
  --screens "$proof_dir/library-native"
```

同一套固定種子可加 `--case story`。從 R2 的 STORY 開「晚餐會」，在年代列表確認鎖定的 #4／#14 無請求，再開「泥濘」及重開「晚餐會」。檢查逐字、點擊完成句子、捲動、原版插畫、兩首曲目與關閉後的原分頁。比對 Data 封包、Ruby 存檔與四條連線。 [瀏覽器檢查](../../../tools/legacy-web/check_source_library.py) · [畫面和原版封包](/workspace/shared/unlight-web-port/flash-parity/lobby-story-reader/README.md)

### 重跑圖書館最愛角色

同一套種子另開獨立帳號，使用 `--case favorite`。先核對最愛 `3` 的原版立繪，點普通角色後暫緩真正的 `SC63`。確認原服已寫入 `1`，畫面仍是舊標記，放行後才換圖。接著以復活角色 `4001` 重跑，核對已選和未持有的角色、怪物、返回大廳、重新登入及其他存檔。 [驗收腳本](../../../tools/legacy-web/check_source_library.py) · [畫面和封包](/workspace/shared/unlight-web-port/flash-parity/lobby-library-favorite/README.md)

### 重跑圖書館戰果圖

在隔離 Ruby 先建立測試帳號，再用 `library-portrait-fixture.rb` 加入已完成教學的角色、艾伯李斯特 `#501` 和古魯瓦爾多 `#506` 肖像券，最愛設為古魯瓦爾多。以 `check_source_library.py --case result` 從正式大廳進入圖書館，核對無券、有券、暫緩真 Pong、返回、重新登入和恢復 A。瀏覽器測例比對原服存檔及同一次登入的其他角色資料。 [測試資料](../../../tools/legacy-server/library-portrait-fixture.rb) · [瀏覽器檢查](../../../tools/legacy-web/check_source_library.py) · [兩版畫面及封包](/workspace/shared/unlight-web-port/flash-parity/lobby-library-result/README.md)

### 重跑牌組普通升級

隔離 Ruby 帳號以 `lobby-deck-growth-fixture.rb` 加入兩張位於卡冊的艾伯李斯特 Lv1，另留一張同編號卡於第一副牌組。從正式大廳進牌組，先開成長樹並返回，再選普通 Lv2。暫緩原服 `SC14` 核對等待畫面，放行後核對消耗、取得、結果動畫及返回。再次選同一角色可查看卡冊材料已不足。 [測試資料](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [瀏覽器檢查](../../../tools/legacy-web/check_source_deck_growth.py) · [原服封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth/stock-ruby-proof.json)

```bash
UNLIGHT_LEGACY_STAGE="$server_dir" ruby "$repo/tools/legacy-server/lobby-deck-growth-fixture.rb" \
  "$repo/tools/legacy-server/isolated_server.rb" deckgrowthqa
python3 -Bu tools/legacy-web/check_source_deck_growth.py --port 4390 --user deckgrowthqa \
  --database "$server_dir/data/game_dev2.db" --password-file "$proof_dir/deck-password" \
  --screens "$proof_dir/deck-growth-native"
```

以全新隔離帳號在種子指令尾端加 `chain-batch`，並以 `--case chain-batch` 執行瀏覽器檢查。依序從三副牌組的原入口開普通 Lv2、Lv3、Lv4 成長樹，實際切換數量 1→2→3→2。暫緩兩筆真 `SC14`，先放第一筆，再放第二筆，核對同一張結果卡、鏈條音效及兩張新實體。繼續用新卡升至 Lv5，核對卡冊、三副牌組、Gem、AP 和原版成就獎勵。 [封包及讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-quantity/README.md)

### 重跑普通 Lv1 升 R1

以全新隔離帳號在 `lobby-deck-growth-fixture.rb` 尾端加入 `rare-first`，並執行 `check_source_deck_growth_rare.py --case rare-first`。暫緩真 `SC14`，放行後逐筆核對五組共 50 張實體材料、鏈條動畫、新 R1 與原牌組。另開一個隔離帳號，種子及檢查器都改用 `rare-first-short`，核對生命碎片 9／10 時的紅色數字、沒有升級寫入及同一次登入返回。 [固定帳號](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_growth_rare.py)

用全新隔離帳號和 `rare-chain` 種子執行 `check_source_deck_growth_rare.py --case rare-chain`。四步交替使用前階稀有卡與普通卡入口，沿用每次剛取得的稀有實體。核對兩副牌組的同卡號實體、R2 的原服複製券，以及 R5 的混沌元素材料。只選取混沌元素分支時也會核對無交換寫入。 [固定帳號](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_growth_rare.py)

用全新 `chaos-conversion` 種子執行同一腳本的 `--case chaos-conversion`。先開確認窗按 NO 並核對零寫入，再選數量 2 按 YES。暫緩真正的 `SC14`，驗證兩筆請求、兩張新增混沌元素、牌組內原卡保留及音效，最後嘗試材料不足的分支並返回大廳。 [兩版畫面與讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-chaos/README.md)

### 重跑普通 Lv1 製作 Episode

以全新 `episode-first` 種子執行 `check_source_deck_growth_rare.py --case episode-first`。從普通 Lv1 的成長樹選第三張 E 卡，先按 Back 核對零寫入，再選一次並暫緩真 `SC14`。放行後核對順序、五組共 50 張實體材料、解鎖音及角色卡冊。另以 `episode-first-short` 種子及檢查模式核對死亡碎片 4／5 時的紅字和零寫入。 [固定帳號](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [兩版實拍、雪莉原服及讀回](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-growth-episode/README.md)

### 重跑普通怪物卡換幣

在兩個全新隔離帳號用 `lobby-deck-growth-fixture.rb` 分別植入 `monster-coin`、`monster-coin-short`。對各帳號用 `check_source_deck_growth_rare.py --case` 選相同名稱。第一個依序以森林侏儒換鐵幣、矮人換金幣、丘丘人換白金幣。暫緩第一筆真 `SC14`，核對等待、音效、扣除的實體卡與「其他」卡冊的錢幣。第二個卡冊有兩張矮人，牌組另有一張，核對金幣需求紅字、返回大廳及零兌換寫入。 [固定帳號](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_growth_rare.py)

### 重跑錢幣換碎片與空成長樹

用 `lobby-deck-growth-fixture.rb` 植入 `coin-fragment`（卡冊 6 張鐵幣）與 `reborn-empty`（卡冊 1 張轉生艾伯李斯特 #2001），各用 `check_source_deck_growth_rare.py --case` 選相同名稱。前者從「其他」分頁選鐵幣、開成長、選記憶的碎片並釋放，核對 5 張扣除與新增碎片；後者核對沒有目標和釋放鈕、零寫入。Flash 對照的座標：其他分頁 (432,43)、第一張卡 (65,115)、成長 (665,310)、目標 (288,220)、釋放 (712,583)。 [固定帳號](../../../tools/legacy-server/lobby-deck-growth-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_growth_rare.py)

### 重跑牌組武器合成

用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis` 模式建立全新隔離帳號。卡冊持有妖魔短劍 #1、異化礦材 #5000 和銅之妖精的浮雕 #5025，Deck 1 另裝備 #208。需要兩版成品相同時，在啟動隔離 Ruby 的同一命令設 `UNLIGHT_WEAPON_SYNTHESIS_PLAYER` 為該帳號，並在 `RUBYOPT` 加入 `-r絕對路徑/weapon-synthesis-qa-rng.rb`。固定種子只用於此帳號的第一筆指定合成。在固定舞台從牌組的武器分頁進合成，先驗不合材料、Reset 與 Back，再用 #5000 取得強化匕首和用 #5025 升至 Lv3。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [隔離亂數腳本](../../../tools/legacy-server/weapon-synthesis-qa-rng.rb)

用 `check_source_deck_weapon_combine.py` 傳入隔離 gateway 的連接埠、新帳號、密碼檔及 SQLite 路徑。暫緩真正的 `SC15`，核對已到達的 `SC66`、播放時機、實體扣卡、回到卡冊及重新登入。獨立的 `check_weapon_synthesis.mjs` 以原版封包驗明確拒絕、重複、逾時與遲到回覆。 [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py) · [封包回歸](../../../tools/legacy-web/check_weapon_synthesis.mjs)

### 重跑合成盤放入規則

用 `weapon-synthesis-add-passive` 建立全新隔離帳號，在登出狀態下以 SQLite 對該帳號的 Binder 牌組加入 `chara_card_slot_inventories` 三列 #5001、一列 #5021、一列 #5022（`kind=0`、`weapon_type=0`）。新版用 `check_source_deck_weapon_combine.py --case tray-rules`，核對兩則警告、數量上限、`CS16` 的五個實體 ID 與原服結果。原版 Flash 以相同舞台座標操作：卡冊 `(65,115)` 神聖刀身、`(153,115)` 寶玉、`(241,115)` 法典、`(153,237)` 基底，`LEVELUP!` `(665,310)`，拖到 `(165,593)`，警告 OK `(390,368)`，合成 `(712,583)`。兩個帳號的 `chara_card_slot_inventories` 應相同。

### 重跑用商店武器作合成材料

以全新的 `weapon-synthesis-ordinary` 模式建立隔離帳號。測試準備以原版 Ruby 先合成 Lv1／5 EXP 的強化匕首 #9005，另留一把妖魔短劍 #1 裝備在 Deck 1。帳號有 1,000 Gems、10 枚鐵幣、1 枚金幣。啟動新版 gateway 後，用實際商店購買 #1，再從牌組卡冊開啟 #9005 的合成。測例比對購買 `SC30` 中的新實體 ID 和合成 `CS16`，暫緩真正 `SC15` 驗證材料與返回按鈕，再放行回覆檢查結果、升級提示及重新登入的 Data `SC6`。正式購買及這次合成沿用原服正常亂數。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py) · [原版封包](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-ordinary-weapon-material/stock-ruby/README.md)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case purchased-weapon \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user weapmaterqa --password-file "$proof_dir/weapmaterqa-password" \
  --screens "$proof_dir/ordinary-weapon-material-native"
```

### 重跑合成武器裝卸

用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-equip` 模式建立全新隔離帳號。種子以原版 Ruby 預先完成兩次武器合成，卡冊有 Lv3／35 EXP 的 #9005，Deck 1 角色 #21 已裝備 #208。啟動新版 gateway 後，以 `check_source_deck_combined_weapon_slot.py` 傳入連接埠、帳號、密碼檔及 SQLite 路徑。 [隔離種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_combined_weapon_slot.py)

專用凱旋之棘使用全新的 `weapon-synthesis-dedicated` 帳號及同一瀏覽器檢查器的 `--case dedicated`。固定角色為第一格古魯瓦爾多 #21、第二格艾伯李斯特 Lv3 #3。先將卡冊 #10000 拖往 `(180,540)` 驗證角色不符且零寫入，再拖到 `(270,540)` 確認草稿。兩次按 Back 分別暫緩原服 `SC68`，重新登入核對裝備位、名稱、限制、固有被動圖示及原實體武器的合成資料。 [原版封包與重跑步驟](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-slot/stock-ruby/README.md)

其他紋章專用武器用 `weapon-synthesis-passive-dedicated 10002` 帳號及 `--case crest`（`--crest-weapon`、`--crest-restriction` 可換武器）。先拖向不符的艾伯李斯特 `(270,540)` 驗零寫入，再拖到古魯瓦爾多 `(180,540)` 存檔，重新登入後卸下。

直接拖向已佔用的武器槽，核對卡位與零寫入。先卸原武器再裝匕首，暫緩兩筆真 `SC68` 並確認畫面留在牌組。重新登入後反向操作，另一次登入核對最終卡位、實體 ID、帶負號的參數、總成本和合成入口。 [兩版實拍與存檔](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-combined-weapon-slot/README.md)

### 重跑凱旋之棘升級

用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-dedicated-levelup` 建立全新隔離帳號。卡冊包含原服預先合成的 Lv2／10 EXP 凱旋之棘 #10000，以及一張銅之妖精的浮雕 #5025。從牌組的武器卡冊進 `LEVELUP!`，將浮雕拖入第一材料格，提交後暫緩 `SC15`。核對原服兩段回覆、原實體與牌組、三行升級提示、固有技能和新增空槽，另登入一次讀回 Lv3／40 EXP。[驗收腳本](../../../tools/legacy-web/check_source_deck_weapon_combine.py) · [原版封包](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-levelup/stock-ruby/README.md>)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case dedicated-exp \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user thornlevelqa --password-file "$proof_dir/thornlevelqa-password" \
  --screens "$proof_dir/dedicated-level-up"
```

### 重跑紋章合成取得專用武器

為兩版各建立全新的隔離 `weapon-synthesis-dedicated-craft` 帳號。原服種子先合成 Lv5／105 EXP 的強化匕首 #9005，再發放瑪爾斯紋章 #6001 和哈烏美亞紋章 #6003。啟動隔離 Ruby 時設定 `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER` 為該帳號，並以 `RUBYOPT` 預載 `weapon-dedicated-craft-qa-rng.rb`。腳本只固定這名測試角色的兩次原服抽選。單紋章先抽到空結果，答覆後原材料留在合成列。再拖入另一枚紋章，雙紋章抽中凱旋之棘。新版暫緩真 `SC15`，核對兩枚材料、結果畫面、存檔與重新登入。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [測試抽選](../../../tools/legacy-server/weapon-dedicated-craft-qa-rng.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case dedicated-craft \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user thorncraftqa --password-file "$proof_dir/thorncraftqa-password" \
  --screens "$proof_dir/dedicated-craft"
```

跨升級門檻用全新的 `weapon-synthesis-dedicated-craft-levelup` 帳號，並在隔離 Ruby 設 `UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP=145`。驗收器改用 `--case dedicated-craft-levelup`。單枚失敗後保留第一枚，再將兩枚提交並暫緩真的 `SC15`。放行後核對 Lv5／145 EXP 到 Lv6／165 EXP、金色動畫、四行 `Level Up!!&Parameter Up!!` 提示及同一武器的存檔。舊 Lv5／105 EXP 測例沿用原模式。 [原版配方測例](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-dedicated-weapon-craft-levelup/stock-ruby/README.md>)

保留追加被動用全新的 `weapon-synthesis-dedicated-craft-passive` 帳號，隔離 Ruby 設 `UNLIGHT_WEAPON_DEDICATED_CRAFT_START_EXP=120`，驗收器改用 `--case dedicated-craft-passive`。種子以原版 #7001 配方加上「霸王閃擊 +」，再用原版消耗方法把剩餘次數從 5 降至 3。拖放、單枚拒絕和雙枚成功沿用同一個測例。核對合成前後、結果列和重新登入的技能索引、ID、3／5 次數與兩枚確切消耗。 [原版封包與種子](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-crest-retains-passive/stock-ruby/README.md>)

### 重跑以玄帝的甲羅追加被動

用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-add-passive` 模式建立全新隔離帳號。卡冊中有已開放一個空槽的 Lv5／105 EXP 強化匕首 #9005 和兩張玄帝的甲羅 #7001。玩家合成沿用原服的固定配方。從武器卡冊進 `LEVELUP!`，將一張甲羅拖入材料欄。新版驗收暫緩真正的 `SC15`，放行後核對取得動畫、鏈條音、Lv5／120 EXP 和追加技能的 `5/5` 及 `+5` 結果列。用第二張甲羅再拖一次驗槽位滿的提示與零送出，重新登入核對武器與剩餘材料。 [種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case add-passive \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user addpassiveqa --password-file "$proof_dir/addpassiveqa-password" \
  --screens "$proof_dir/add-passive"
```

### 重跑六種追加被動素材

用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-passive-material 7000` 至 `weapon-synthesis-passive-material 7005` 各準備一個新的隔離帳號。原服配置 Lv3／35 EXP 的強化匕首和兩張指定素材。多帳號用同一隔離資料庫時，可在素材號碼後加一個不同的角色名。從武器頁拖入一張素材，暫緩 `SC15`，再以結果、第二張素材被拒絕、順位保存及重新登入確認 5／5。打火石的卡面仍顯示 Lv10，測例依原版實際規則從 Lv3 運作。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [獨立原版 Ruby](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-materials/stock-ruby/README.md>)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case add-passive \
  --passive-material 7004 --passive-start-exp 35 \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user flintqa --password-file "$proof_dir/flintqa-password" \
  --screens "$proof_dir/flint"
```

### 重跑不同武器基底的追加被動

以兩個全新隔離帳號分別執行 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-passive-base 9000` 和 `weapon-synthesis-passive-base 10000` 模式。原版合成準備 Lv3／40 EXP 的強化近裝或凱旋之棘，每組有兩張對應材料。強化近裝搭配赤死獸的爪，核對武器實體和攻防不變及索引 0。凱旋之棘搭配銅鑼，核對「艾伯李斯特專用武器」、金色固有列「茨林 +」及獨立追加列「滅龍 x2」。兩組都暫緩 `SC15`，再核對第二張素材的滿槽拒絕、卡冊順位 `CS6` 和重新登入的 `SC6`。 [隔離種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case add-passive \
  --passive-base 10000 --passive-material 7005 --passive-start-exp 40 \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user thornpassiveqa --password-file "$proof_dir/thornpassiveqa-password" \
  --screens "$proof_dir/thorn-passive"
```

強化近裝使用 `--passive-base 9000 --passive-material 7000`。兩組成功後都維持 Lv3／55 EXP。 [原版固定資料](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-bases/stock-ruby/README.md>)

### 重跑紋章專用武器的追加與重複檢查

使用 `lobby-halls-mutation-fixture.rb` 的 `weapon-synthesis-passive-dedicated 10007` 或 `weapon-synthesis-passive-dedicated 10002`，各準備一個全新的隔離帳號。種子從強化匕首用原服紋章配方取得指定武器。殞星搭配打火石，使用 `--passive-base 10007 --passive-material 7004 --passive-start-exp 125`。黑之王搭配銅鑼，使用 `--passive-base 10002 --passive-material 7005 --passive-start-exp 115`，先拖入赤死獸的爪驗空槽時的固有技能重複警告。兩組再驗另一次滿槽拖放、卡冊順位、原角色限制及重新登入。 [隔離種子](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [原服與階段截圖](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-passive-dedicated/README.md>)

```bash
python3 -Bu tools/legacy-web/check_source_deck_weapon_combine.py --case add-passive \
  --passive-base 10002 --passive-material 7005 --passive-start-exp 115 \
  --port 4397 --database "$server_dir/data/game_dev2.db" \
  --user blackkingqa --password-file "$proof_dir/blackkingqa-password" \
  --screens "$proof_dir/black-king"
```

### 重跑合成還卡與卡冊順位

三條路徑各用一個全新的 `weapon-synthesis-add-passive` 隔離帳號。`--case binder-rank-cancel` 核對拖入一張甲羅後直接取消合成。合成 Back 只還卡，整個牌組 Back 才依序保存甲羅與匕首的順位。`--case binder-rank-reopen` 先退出一次空合成，再開合成時保存匕首順位。拖入甲羅後取消並離開牌組，原服只收到甲羅的順位。兩條路徑都實測普通進出牌組時零寫入，並在重新登入後讀回兩張素材及匕首。 [固定帳號](../../../tools/legacy-server/lobby-halls-mutation-fixture.rb) · [瀏覽器驗收](../../../tools/legacy-web/check_source_deck_weapon_combine.py)

`--case add-passive` 驗證成功時只消耗一張甲羅，離開牌組時只保存存活匕首的順位。三條路徑都暫緩真正的 `SC68` 核對儲存階段，並在收到回覆後透過同一 Lobby 的 Pong 完成確認。 [重跑證據](</workspace/shared/unlight-web-port/flash-parity/lobby-deck-combine-binder-rank/README.md>)

### 重跑牌組卡面 NEXT

用 `episode-first` 與 `rare-first` 測例核對回覆前後的 `NEXT` 顏色、R1 五組材料及成長素材不繪製進度。另用 `next-matrix` 種子和 `--case next-matrix` 進入牌組，查看分放在兩副牌組的兩張 Lv2。兩副牌組的 Lv2 都顯示 `2/4`，卡冊仍為 `0/2`，普通 Lv5 保持無下一階進度。從大廳進出過程核對原服存檔及零交換。 [測試腳本](../../../tools/legacy-web/check_source_deck_growth_rare.py) · [原版與新版對照](/workspace/shared/unlight-web-port/flash-parity/lobby-deck-next-progress/README.md)

### 重跑圖書館、商店、暗房及戰鬥卡面 NEXT

`check_source_library.py --case browse` 核對 Lv1、R2 和復活卡。`check_source_hall_mutations.py --case shop-character` 以 `equipped-character` 種子核對兩張 #11 真實入冊後的進度。`--case darkroom` 沿用暗房隔離亂數設定，額外核對銀抽預覽與銅抽實際揭露。 [兩版實拍](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/README.md)

在隔離 Ruby 使用 `quest-next-fixture.rb`，以 `check_source_battle.py --case next-progress` 從任務牌組經過入場動畫進入第一回合。Q20380 的第一格含同角色對手，測例核對我方 #1、候補 #21、翻面和對手 #1 的進度顯示。 [任務種子](../../../tools/legacy-server/quest-next-fixture.rb) · [原版操作與封包](/workspace/shared/unlight-web-port/flash-parity/next-progress-scenes/original-battle/wire.json)

商店 #11 的瀏覽器測例會讀取 780×680 舞台的四分之一尺寸縮圖，核對買入兩張前後的像素。Q568 以古魯瓦爾多 R5 跑 `--quest-high-low high` 時，猜中後核對 `0/6`，送出領取後暫緩真 `SC126` 並放行 `SC38`。核對中央和候補原卡面都顯示 `1/6`，SQLite 只新增一張實體，結算控制維持隱藏。放行 `SC126` 後再核對領取結果及同一張卡。 [商店取樣](/workspace/shared/unlight-web-port/flash-parity/next-progress-rewards-shop/shop/quarter-stage-samples.json) · [兩版暫緩回覆的封包與畫面](/workspace/shared/unlight-web-port/flash-parity/next-progress-sc38/README.md)

### 重跑戰鬥舞台 12、14

`python3 -B tools/legacy-web/capture_quest_buffs.py --port <閘道> --server <Ruby 工作目錄> --out <輸出> --map 23 --quest 580 --roster 131` 進漆黑的沼澤（舞台 12）。舞台 14 的格子都在深處：把 Ruby 主資料庫副本的 `quests.quest_land_id_0_1`（Quest 584）改成 20194 後以 `--master` 啟動新的工作目錄，閘道也要讀同樣改過的任務目錄（閘道從 `app/server/data/csv/{ja,tcn}/Quests.csv` 讀，用暫存副本並在包裝腳本設定 `serve.SERVER_CSV`，不要改程式庫內的 CSV），再用 `--quest 584`。只改資料庫或只改目錄時，新版會因首格舞台不符而顯示「無法確認地形移動結果」。

### 重跑戰鬥介面修正（2026-12-12）

- 對手名稱：Match 照 `ChatCtrl.foeName` 去掉第一個 `_rename`；Quest 的「Quest」放在 `match-battle-opponent` 層，結算前和 `BaseCardFrameScene` 一起淡出。
- 點數緞帶：`ActionCardValue` 第 1 個子影片（`on_atk/on_bow/on_def/on_mov/on_str`）在 SC82 計入的場上卡持續閃爍，攻擊與防禦皆同。素材用 `extract_battle_card_art.py --action-marks` 重新匯出（`action-*-mark-{line,shine}.png`）。
- 點數緞帶盤點（2026-12-13）：亮哪些卡全由 SC82 決定。自己這側每次 `point_check` 都會送（移動階段 `mp_calc` 也會標記有移動值的卡與焦點卡，技能用到的卡經 `feat_battle_table_on_list` 一起標記）；對手只在攻擊／防禦出牌階段開始與結束時送，所以對手的移動卡不亮、戰鬥卡在翻開後才亮。新版移動階段改讀自己的 SC82 清單。事件卡面（`ac.image`）沒有 `ActionCardValue`，改用 `EventCardValue` 的 `on_mov`（正向）或 `on_mov_u`（反向，只有部分事件影片有，沒有的反向不亮）：素材是 acmove 同一條線與光（`action-ev-mark-*.png`，兩者都 29 格循環），`eventValues[*].marks` 記錄各影片有哪幾個。閃爍速度：線 31 格、光 28 格（防禦 29/29），以戰鬥舞台 40.8 fps 播，一輪約 0.7–0.76 秒，與原版時間軸相同。
- 點數緞帶修正（2026-12-13）：防禦卡的光（acdef #13）以前每隔一格是空的，閃起來像消失又出現。原因是 acdef 的外框 #14 只有兩格、靠腳本停在第 2 格，FFDec 不跑腳本，匯出時外框一直循環，光就隔格被拿掉。防禦卡的光和 acmove 的覆蓋範圍逐格相同，所以改用事件卡同一條 29 格的光（`share_def_shine`）。另外依使用者要求，彩帶刻意比原版慢一半（`VALUE_MARK_SLOWDOWN = 2`，每格停兩個舞台格）。
- 舞台 `user-select: none`，輸入框、可編輯區與聊天紀錄除外。
- 升級文字：原版 `LevelUpInfoLabel` 只是白色 mincho（cwming.ttf）14px、無描邊，放在最上層；新版改用 `Unlight Device`（cwming 子集）後字形與位置和 Flash 一致。重現：`match-3v3-fixture.rb` 讀 `SEED_EXP=8` 先把經驗值設到升級前。
- 移動結算：照原版先移動立繪（SC70）再跑箭頭結算（SC48），使用者確認不改。
- 技能特寫：`swf-clip-player.js` 的方向模糊改成四通道一起累加，同一格裡同內容、同子像素偏移的濾鏡圖層只算一次（艾茵「九個靈魂」第 25–29 格在 Chromium 軟體渲染從約 150ms 降到 25–48ms，輸出像素雜湊不變）。曾試過背景預繪整格到額外畫布，反而更卡，已撤回。

### 重跑 SWF 轉檔（2026-12-12）

前端不再於執行期讀 SWF：技能特寫、通關劇情、對話與開場氣泡改讀預先轉出的動畫素材包（`.flm`：時間軸與向量資料＋原片點陣圖），由 `flash-movie.js` 以 WebGL 2 每格重繪；標題改讀 JPEG 與逐格 SVG（做法見 [source-login README「SWF 轉檔」](../../../source-login/README.md)）。同日稍早的 MP4 版因使用者認為影片播放吃資源而撤回。驗收紀錄：

- `node tools/legacy-web/check_baked_swf_art.mjs --assets <Unlight-Images> --only stories,title --canvas`：26 部劇情（逐格、每個停頓點按下一頁）、對話框、開場氣泡三種顯示組合、標題 4 份全部通過；WebGL 2 最大差 0.14%（開場氣泡），Canvas 2D 後備 0%。
- `--only feats --every 10`：106 支特寫逐格通過，最大 2.42%（cutinchara19_skl02ex 的背景條紋模糊，GPU 模糊先縮小再做造成）。另以抽樣腳本對 200 支特寫每 6–8 格比一次，最大約 1%。疊在戰鬥底色上差 32 階以上的像素算差異，上限 3%。
- 效能（雲端容器無實體 GPU，Chromium 用 SwiftShader 軟體模擬，GPU 時間不可採信；主執行緒時間是只計 JS 與送出繪圖指令）：濾鏡最多的 cutinchara77_skl03，原 Canvas 2D 播放器每格平均 82 ms、最慢 147 ms（DPR 2 時平均 419 ms）；新版主執行緒每格平均 2 ms（DPR 2 時 12 ms，主要是形狀補間每格重畫）。一般特寫新版主執行緒 1–3 ms。紋理上限 128 MB，播完一支約留 6–30 MB，停播 5 秒全數釋放。
- 實跑（直接掛 `source-login` 檔案的測試頁）：特寫播完後移除、對手側左右翻轉；劇情 quest_story 字卡停頓、next、Skip、對話框；開場單側氣泡；全程沒有 `.swf`／`.wasm` 請求。
- `build_static.py` 產出的靜態站不含任何 `.swf`、`.wasm` 或 `.mp4`（8,938 個檔案）；圖書館插圖改由 `lobby-story-art/illustrations/<檔名>` 提供，不再掛 `.swf` 網址。

### 載入畫面進度（2026-12-12，刻意與 Flash 不同）

使用者要求在玫瑰「Now Loading...」下方加進度條、已下載／總量、網路速率（Flash 沒有）。`asset-preload.js` 的 `createLoadProgress()` 追蹤一個畫面要等的檔案：總量先用 `preload-manifest.json` 的 `sizes`（`build_preload_manifest.py` 產生），檔案到了改用 Resource Timing 的實際大小；速率是最近 1.5 秒的網路傳輸量（快取命中算 0）。標題畫面的 SWF 由 `stage.js` `fetchBytes` 分段讀取回報。顯示位置：標題玫瑰、登入轉場玫瑰（`transition.showProgress`）、大廳、任務地圖與對戰入場的玫瑰。限速檢查：在 Chromium 以 CDP `Network.emulateNetworkConditions` 限速後呼叫 `showLoadingRose(stage, { delayMs: 0, progress })` 並 `preloadGroup('battle', { progress })`。

## 重跑全螢幕

`python3 -Bu tools/legacy-web/check_source_login.py --port 4390 --fullscreen` 從正式登入入口以 Chromium DPR 2 按 F12。在維持 2 倍縮放時分別改視窗寬與高，確認 760×680 內容重新置中且裁掉右側灰邊。另驗 1.25 倍縮放時，登入面板以 2.5 倍裝置像素繪製九宮格畫布，退出後恢復通常版面。此為瀏覽器虛擬高 DPI 驗收，實體螢幕待驗。 [DPR 2 畫面](/workspace/shared/unlight-web-port/flash-parity/cursor-handoff/fullscreen-fractional-dpr2.png)

## 待驗收

- 游標逐點比對待辦（2026-12-05 暫停時）：已比對並修正大廳、牌組、合成、成長、道具、商店與購買確認、序號、戰績、建房窗、Raid 主畫面與輸入代碼面板、任務地圖與任務詳情地圖（工具 `curscan.py`，見 lobby-views.md「Flex 按鈕游標」）。好友確認及邀請、Raid 放棄／求援／開戰／複製面板也已用兩版實跑。成就選單也已比對，六個代表性測點一致，並補回 Halo 捲軸。任務搜尋與取得結果窗已以 Ruffle 和新版核對十個控制項與面板測點。 [任務搜尋及取得結果](quest-pve.md#搜尋面板與取得結果游標)
- 建立同一次發布的原版↔固定舞台配對，固定帳號類型、XML、DPR、視窗、音訊設定和合成擷取時點。對登入、建角、教學與大廳核對實際像素、焦點、圖層、文字及畫格。已知偏差包含 Logo 取樣捨入與裝置字型。舞台內 Copyright 署名列已於 2026-12-08 補上，與原版字框位移 1px 內。 [固定舞台已知差異](../../../source-login/README.md)
- 登入頁 WebGL 失效已在 Chromium 軟體渲染驗證。以 `--disable-webgl` 啟動或在標題就緒後用 `WEBGL_lose_context` 中斷，兩次都顯示「無法載入原始背景，仍可登入。」並能送出登入，顯示原版 Ruby `015d92e` 回傳的「認證失敗」。對戰另在原版 Ruby 1vs1 中停用擲骰 Canvas 的 WebGL 2，確認攻防骰仍逐枚吻合 Game `SC26`，且攻防能結算並繼續。另在原版 Ruby 1vs1 以 `WEBGL_lose_context` 測擲骰動畫中斷。測例等 Canvas 在 rolling 狀態且已畫出骰子再中斷，確認收到 `webglcontextlost`、攻防骰逐枚吻合 Game `SC26`，戰鬥也進入下一次攻防。仍待重測多版本瀏覽器、實體觸控、實體 GPU 與 DPR2 動畫。現有 Chromium 軟體渲染效能、CDP 模擬觸控及在缺少音訊裝置的 Ruffle Desktop 紀錄各有環境限制。另補目標裝置可聽的整體混音及實際公告重載。 [原版瀏覽器環境](../../../tools/legacy-web/README.md) · [Chromium 音訊測試](../../../tools/legacy-web/check_source_login.py#L116)
- （2026-12-04：教學動畫／互動、任務場景與大廳全部入口的真流程都已接通並兩版實跑，見 shell.md、quest-pve.md、lobby-views.md。）角色圖集已於 2026-12-05 全數驗收：`capture_avatar_parts.py` 以 150 套裝扮涵蓋 `avatar-catalog.json` 全部 824 個部件，164 支會隨機選格的部件影片補匯出 1,991 個款式，兩版大廳角色超過 40 階色差的像素中位 0.50%、最大 0.92%（見 lobby-views.md）。任務世界地圖的 36 個旗標也已兩版對照（見 quest-pve.md）。 [大廳來源資產](../../../source-login/README.md) · [角色圖集](../../../source-login/avatar-wardrobe/index.json)

### 重跑襲擊 Raid

隔離 Ruby 加 `--raid` 會另外啟動 Raid（12050）、RaidRank（12070）、RaidChat（12090）、RaidData（12100）四個服務；兩個閘道也加 `--raid` 才會轉送這四個埠。`python3 -B tools/legacy-web/capture_raid_flash.py --server <Ruby 工作目錄> --out <輸出>` 以新版註冊並配好牌組的帳號登入 Ruffle 中的原版 Flash，按大廳的「襲擊」並每 4 秒存一張舞台畫面，`--click X,Y` 可在進場後追加點擊。原版進場畫面（四條連線完成、世界地圖、牌組、`Profound /10`、輸入 Raid 代碼）見 [Flash 襲擊入口](raid/01-flash-raid-entry.jpg)。新版已移植入口畫面，其餘見[新版襲擊實作](multiplayer.md#新版襲擊實作)。

新版用 `python3 -B tools/legacy-web/capture_raid.py --server <Ruby 工作目錄> --out <輸出>` 從標題登入、按大廳「襲擊」並存下舞台；`--step chat-open|chat-close|deck-next|deck-back|back` 依序追加操作。素材由 `python3 -B tools/legacy-web/extract_raid_art.py <assets> source-login/raid-art --swfdump <swfdump>` 從 `raid_base_ch.swf`、`raid_map_ch.swf`、`raid_list_panel.swf` 重新匯出。新版入口見 [新版襲擊入口](raid/02-new-raid-entry.jpg)，聊天窗展開的兩版對照見 [聊天窗](raid/03-chat-window-flash-new.jpg)。 兩個擷取工具加 `--profounds 地圖,數量[,ProfoundData[,區:格,...]]` 會先用 `raid-profound-fixture.rb` 給帳號渦（例：`--profounds 4,3,3145,1:0,6:1,9:8`）；新版另有 `--hover-vortex`、`--select-row N`，Flash 版有 `--hover X,Y` 與 `--click X,Y`。兩個工具不要同時跑，建帳號會互搶 SQLite。 面板用 `--step code|code-confirm|code-cancel|vortex|give|give-yes|give-no|start|start-turn|start-ok|start-close|url|copy-close|alert-ok`，`--code 文字` 會在 `code-confirm` 前填入代碼（別的帳號的代碼可從工作目錄資料庫 `profounds.profound_hash` 讀）；Flash 對應的點擊為代碼 `(495,536)`、渦 `(442,165)`、放棄 `(30,80)`、開戰 `(30,51)`、代碼複製 `(30,109)`。面板對照見 [面板](raid/06-panels-flash-new.jpg)。 首領對戰：新版在步驟後加 `--duel-shots N --duel-interval 秒` 連拍對戰舞台，`--play 秒` 會自動打到結果並點回襲擊，`--press-change` 在移動階段按換人鍵；Flash 版用 `--after-frames N --after-interval 秒` 在最後一次點擊（開戰 OK 為 `(406,374)`）後連拍。對照見 [首領對戰](raid/07-boss-duel-flash-new.jpg)。 兩個工具加 `--boss-buffs ID:VALUE:TURN,...`（經 `RAID_BOSS_BUFFS` 交給 `raid-profound-fixture.rb`）會先在首領身上放狀態；看首領卡面用新版 `--duel-hover 60,12`、Flash `--after-hover 60,12`。 `--damage-logs 角色:傷害,...`（`RAID_DAMAGE_LOGS`）先記下傷害排名，配 ProfoundData 1（南瓜王）可看憤怒：`--profounds 4,3,1,1:0,6:1,9:8 --damage-logs 3:50,1:20,4:10`。 傷害數字與聊天：兩個工具的 `--late-damage 名字:傷害,...`（名字 `0` 為回復）在登入並操作完後，用 `raid-damage-fixture.rb` 以別的虛擬人物名義記下傷害，30 秒的首領 HP 輪詢會帶回這些列；新版加 `--late-shots N --late-interval 秒` 連拍並印出數字標籤與紀錄，Flash 版用 `--after-frames`、`--click-wait 毫秒`（聊天展開鍵在 `(12,510)`）。`--say 文字` 在展開的聊天區輸入留言並按 Enter。`--other-damage`（`RAID_OTHER_DAMAGE`）則在登入前記下別人的傷害。 對戰內留言：新版 `--duel-say 文字`（在對戰連拍前輸入），Flash 版 `--after-say 文字 --after-say-wait 秒`（輸入列在 `(290,641)`），對照見 [對戰內聊天](raid/12-duel-chat-flash-new.jpg)。對照見 [傷害數字與聊天](raid/11-damage-chat-flash-new.jpg)。 通知與獎勵：兩個工具加 `--solved N`（`RAID_SOLVED`）會把前 N 個渦照 `RaidController#duel_finish_handler` 的步驟結束成由該帳號擊破，進場的獎勵檢查就會發獎並寫入擊破、獎勵與排行通知；`--notices '類型:內容|...'`（`RAID_NOTICES`，`%1` 代表第一個給的渦 ID）直接寫入任意通知，用來看發現（15）、失敗（19）、各種獎勵卡與超過十列的排行，例：`--notices '15:%1,友人甲,南瓜王,南瓜王,50000|17:%1,1_1_1_0+5_0_30_0-2_1_1_0-4_21_1_0+3_1_3_0-|18:9999_南瓜王_南瓜王_19_2-40,1&甲&60,...'`（排行用不存在的渦 ID，伺服器才不會用真實名次覆寫）。新版步驟為 `notice-ok|notice-lobby-ok|notice-next|notice-back`；Flash 的點擊位置為面板 OK `(388,456)`、資訊面板 OK `(380,541)`、排行下一頁 `(636,424)`、上一頁 `(140,424)`，配 `--frames 2 --click-wait 2500`。素材由 `extract_raid_art.py` 從 `raid_win_ch.swf` 匯出（`notice-*.png`）。對照見 [通知與獎勵](raid/13-notice-flash-new.jpg)。 求援：`python3 -B tools/legacy-web/capture_raid_help.py --server <Ruby 工作目錄> --out <輸出>` 建兩個帳號，收信方先登入（預設新版；`--flash` 用原版），可用 `--scene raid|deck|shop|library|item|option` 先進某個畫面（Flash 只支援 `raid`）；送出方在新版開代碼面板按 Help、Yes，之後每 `--interval` 秒存一張收信方舞台共 `--frames` 張，`--accept` 會在橫幅到位後點它（Flash 點 `(300,20)`）並再存 `--after` 張。`--sender-name` 指定送出方的虛擬人物名字，用英數名字才能在 Ruffle 的橫幅看到字。伺服器每 10 秒才發一則，連拍至少要涵蓋 12 秒。襲擊場景的道具鍵用 `capture_raid.py --step item|item-close`，Flash 點 `(736,592)`。 聊天捲軸：兩個工具各加十一次 `--say`（新版先 `--step vortex --step chat-open`，Flash 先點渦與 `(12,510)`）讓紀錄超過七列；`capture_raid.py` 啟動 Chromium 時取消 `--hide-scrollbars`，截圖才看得到捲軸。
