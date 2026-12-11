# Unlight Rust 後端

以 Rust 重寫 `app/server` 的原版 Ruby 伺服器。每個服務監聽原本的 TCP 埠，沿用原版封包格式、XOR 加密、SRP 認證和 SQLite 資料表，所以 Flash 客戶端、Ruffle 相容入口和原生網頁客戶端都不需要修改。原版 Ruby 程式碼維持 `015d92e` 不動，作為行為基準。

## 架構

| 目錄 | 內容 |
| --- | --- |
| `protocol/commands.json` | 用 `tools/dump_protocol.rb` 從原版 13 份命令表（`app/server/src/protocol/command/*.rb`）匯出的定義，共 2,952 個命令。 |
| `crates/unlight-protocol` | 建置時從上面的 JSON 產生每個服務的 `Request`、`Response` 和 `send::*` 編碼函式，另含封包框架與 XOR 加密。 |
| `crates/unlight-srp` | `net/srp.rb` 的移植，保留原版十六進位字串雜湊的所有細節（例如奇數長度的最後一個半位元組）。 |
| `crates/unlight-server` | 服務本體。`net.rs` 對應 `ULServer`（連線、錯誤計數、回覆在處理完才送出，`close_connection` 會丟棄同一次處理中尚未送出的回覆），`session.rs` 是 Auth 以外服務共用的 `negotiation`／`login`，`db/` 對應 Sequel 模型，`services/` 每個檔案對應一個原版伺服器。 |
| `fixtures/` | 由原版 Ruby 產生的測試資料：全部命令的編解碼向量、SRP 向量，以及原版模型建出的 SQLite 結構。 |

### 原版協定摘要

- 客戶端送出：`u16 長度 | xor(u16 命令碼 + 內容) | '\n'`，可變長度欄位前綴 `u16`。
- 伺服器送出：`u32 長度 | xor(u16 命令碼 + 內容) | '\n'`，可變長度欄位前綴 `u32`，`int` 一律 4 bytes。標記壓縮的命令以 zlib 壓縮命令碼之後的內容。
- XOR 金鑰是 SRP 產生的 strong key（40 位十六進位），每則訊息從金鑰第 0 個位元組重新開始。Auth 不加密，其他服務在 `negotiation` 後開啟。

## 執行

需要 Rust（工作區已在 Rust 1.97 驗證）。資料庫使用原版建置產生的 `game_dev2.db`，或用 `--init-schema` 建立空的原版結構。

```bash
cd server-rs
cargo run --release -- --service auth --db /path/to/game_dev2.db            # 預設埠 12001
cargo run --release -- --service auth --db /tmp/new.db --init-schema -p 13001
UNLIGHT_CONSTDATA_ENCRYPTKEY=... UNLIGHT_IMAGEFILE_HASHKEY=... \
  cargo run --release -- --service data --db /path/to/game_dev2.db            # 預設埠 12003
cargo run --release -- --service global-chat --db /path/to/game_dev2.db       # 預設埠 12020
```

`RUST_LOG=debug` 可看到每個命令。Game、Match、Watch 接受原版啟動腳本的 `-i`（原版把它傳進 `setup` 後沒有使用，這裡同樣忽略）。

`bin/ulserver NAME start|stop|restart|status` 對應原版 `app/server/bin` 的啟動腳本（名稱、埠號與 `-i` 取自 `bin/instances.txt`），`bin/ulserver all restart` 等同 `restart_all.sh`。

原版 Flash Player 連線前會向 11999 埠要 socket policy（原版以 xinetd 執行 `script/Perl_xinetd/in.flashpolicyd.pl`）。對應的獨立程式：

```bash
cargo run --release --bin unlight-flashpolicy -- --file ../app/server/script/flashpolicy.xml   # 預設埠 11999
```

## 資料庫

`--db`（或環境變數 `UNLIGHT_DB`，密碼才不會出現在 `ps`）可選四種資料庫，遊戲邏輯在四種上完全一樣：

| 寫法 | 說明 |
| --- | --- |
| `/path/game_dev2.db` 或 `sqlite://...` | 原版 SQLite，預設。 |
| `mysql://user:pass@host:3306/db` | MySQL 8（原版正式環境用 MySQL）。 |
| `postgres://user:pass@host:5432/db` | PostgreSQL 14 以上。 |
| `supabase://postgres.<ref>:pass@aws-0-<region>.pooler.supabase.com:6543/postgres` | Supabase：強制 TLS，不用具名 prepared statement，可接 transaction pooler（6543）或直連（5432）。 |

- 抽象層在 `src/db/sql.rs`（連線、型別、執行）、`src/db/dialect.rs`（把原版的 SQLite 寫法翻成 MySQL／PostgreSQL）與 `src/db/copy.rs`。遊戲程式只寫一種 SQL，型別一律照 SQLite 的儲存類別回傳。
- PostgreSQL 的參數一律內嵌成字面值，文字用無型別字面值，所以 `'5'` 寫進整數欄位或和整數比較，都和 SQLite 的欄位親和性一樣；這也讓 Supabase transaction pooler 可用。
- MySQL 連線使用 `utf8mb4_0900_bin`（區分大小寫與位元組順序，和 SQLite 的比較一致）。
- 建立資料庫與搬資料：

  ```bash
  # 把原版 SQLite 整份搬到另一種資料庫（表、索引、資料、自動編號都搬）
  UNLIGHT_DB='postgres://...' cargo run --release --bin unlight-admin -- copy-db --from /path/game_dev2.db
  # 檢查兩邊內容相同（輸出每一列的正規化文字，可直接 md5 比對）
  cargo run --release --bin unlight-admin -- --db /path/game_dev2.db dump-db | md5sum
  UNLIGHT_DB='postgres://...' cargo run --release --bin unlight-admin -- dump-db | md5sum
  ```

  已建好空結構的資料庫（例如 Supabase 專案）也可以用 `copy-db`：表已存在且是空的就只搬資料。
- 部署注意：Quest、Game、Raid、Watch 啟動時照原版檢查所有 CPU 牌組。原本逐筆查詢約 1.1 萬次，現在先用幾個批次查詢讀進牌組、卡片與欄位資料再逐一比對（`CpuDeckPreload`），寫入與快取內容和逐筆查詢相同，啟動約 200 次查詢。遊戲中的指令仍逐筆查詢，伺服器最好和資料庫放在同一區域。Render 的部署方式見 `deploy/render/README.md`。
- 測試：`UNLIGHT_TEST_DB=postgres://user:pass@host`（或 `mysql://`、`supabase://`）讓 `cargo test` 在該伺服器上為每個測試建新資料庫。
- 驗收與四種資料庫的種子比對方法見 `tools/compare/regression/README.md` 的「多資料庫」。

## 驗證

```bash
cd server-rs
cargo test
```

- **協定**：`tools/protocol_vectors.rb` 呼叫原版 `Unlight::Command` 產生器，對 13 個服務的每個命令編碼和解碼。Rust 測試要求解出相同欄位，並重新編出相同位元組（壓縮命令比對解壓後內容）。
- **SRP**：`tools/srp_vectors.rb` 用原版 `srp.rb` 產生 12 組完整交握，包含日文帳號與奇數長度的 salt，Rust 的每個中間值都必須相同。
- **Auth 對照原版**：`tests/auth.rs` 的同一組斷言可以直接對原版 Ruby 執行。先用 `tools/legacy-server/run.py serve --port-offset 1000` 啟動原版服務（位於 `codex/unlight-source-login` 分支），再執行：

  ```bash
  UNLIGHT_TARGET_ADDR=127.0.0.1:13001 \
  UNLIGHT_TARGET_DB=/path/to/legacy-run/app/server/data/game_dev2.db \
  cargo test --test auth
  ```

- **成就**：`protocol/achievement_conditions.json` 由 `tools/dump_achievement_conditions.rb` 從原版 `CONDITION_SET` 匯出。`src/db/achievement.rs` 依原版重現 Sequel 關聯快取：迴圈沿用開始時讀到的陣列，巢狀呼叫 `refresh` 後才重新讀取，所以訊息順序與其中的舊值（例如 `check_new_achievement` 回報的進度）都和原版相同。
- **GlobalChat**：`tests/global_chat.rs` 設定 `UNLIGHT_TARGET_AUTH`、`UNLIGHT_TARGET_GLOBAL_CHAT`、`UNLIGHT_TARGET_DB` 後可對原版執行。
- **Data**：`tests/data.rs` 用 `UNLIGHT_TARGET_AUTH`、`UNLIGHT_TARGET_DATA` 指向其他伺服器即可重跑同一組測試。
- **Lobby**：`tests/lobby.rs` 設定 `UNLIGHT_TARGET_AUTH`、`UNLIGHT_TARGET_LOBBY`、`UNLIGHT_TARGET_DB` 後可對原版執行。`src/db/live_avatar.rs` 是整條連線共用的 `@avatar`，牌組、通知與成就清單的關聯快取一樣要等 `refresh` 才重新讀取。`unlight-probe --lobby`（`--quest`）改連 Lobby（Quest）；登入獎勵原版用 `Array#sample` 隨機抽，比對時以 `UNLIGHT_LOGIN_BONUS_INDEX` 讓 Rust 版取同一項。

- **對戰引擎**：`src/rule/` 是 `rule/` 的移植。原版用 `regist_event` 以 `module_eval` 為每條 EventRule 產生方法；`tools/dump_duel_events.rb` 把 3,042 條規則（guard、goal、hook、act、duration）和各類別的註冊順序匯出到 `protocol/duel_events.json`，`rule/event.rs` 用同一套產生程式的邏輯執行，所以 context 鏈、act 計數、暫停與恢復（含 `@resumed` 造成的重入）、hook 清單的優先序與清單變動時重跑，都和原版一樣。`rule/rng.rs` 是 Ruby 2.7 的 MT19937（`rand(n)`、`rand`、`shuffle`、`sample`），單一字的種子走 `init_genrand`。`duel-trace` 對應 `tools/legacy-server/duel.rb`：同樣的測試角色、固定種子與模擬時鐘，輸出可直接交給 `compare_trace.py`：

  ```bash
  cargo run --bin duel-trace -- ../app/server/data/csv/ja 2026 > trace.txt
  ```

  `tests/duel_trace.rs` 用原版錄下的種子 2026、1（18 回合平手）、11、15 對局做回歸測試。

- **混合堆疊**：用 Rust Auth 登入後，原版 Ruby Lobby 接受同一個工作階段金鑰並完成 `negotiation` 與 `login`。

  ```bash
  UNLIGHT_MIXED_DB=/path/to/legacy-run/app/server/data/game_dev2.db \
  UNLIGHT_MIXED_LOBBY=127.0.0.1:13002 \
  cargo test --test auth rust_auth_session_is_accepted_by_ruby_lobby
  ```

- **已有角色的登入**：`unlight-probe` 會登入任一組 Auth＋Data 並列出每個 Data 回覆的欄位。對同一份資料庫快照分別跑原版和 Rust，再比較輸出：

  ```bash
  cargo run --bin unlight-probe -- --auth 127.0.0.1:13001 --data 127.0.0.1:13003 --user NAME --pass PASS \
    --send cs_request_friend_list=1,0,10 --send cs_request_rank_info=1,0
  ```

  主資料用 `tools/legacy-build` 的 `import-tcn.rb` 與 `bootstrap-cpu.rb` 匯入（不需要 Flex），再以 `run.py serve --master ... --playtest-user NAME --playtest-first-quest` 建立有角色、牌組與任務的測試帳號。

重新產生 Ruby 參考資料（`srp_vectors.rb` 需要 `gmp` gem）：

```bash
ruby server-rs/tools/dump_protocol.rb > server-rs/protocol/commands.json
ruby server-rs/tools/protocol_vectors.rb > server-rs/fixtures/protocol_vectors.json
ruby server-rs/tools/srp_vectors.rb > server-rs/fixtures/srp_vectors.json
ruby server-rs/tools/dump_duel_events.rb > server-rs/protocol/duel_events.json
ruby server-rs/tools/dump_duel_constants.rb > server-rs/protocol/duel_constants.json
```

## 進度

| 服務 | 原版 | 埠 | 命令（收／送） | 狀態 |
| --- | --- | --- | --- | --- |
| Auth | `authserver.rb` | 12001 | 10／10 | 完成，原版斷言與混合堆疊皆通過 |
| Data | `dataserver.rb` + `data_controller.rb` | 12003 | 17／27 | 16 個收到的命令已完成並對原版比對一致：登入（`sc_avatar_info`、補償道具、成就訊息與 `sc_achievement_info`）、好友清單、邀請與回歸邀請、頻道清單、自己的排名與排行榜、他人角色資料、故事、查詢。剩下 `cs_get_profound`（取得渦），依賴 Raid 的渦模型，與 Raid 一起做 |
| GlobalChat | `globalchatserver.rb` + `global_chat_controller.rb` | 12020 | 5／5 | 完成：交握、登入、求援登記與每 10 秒的求援廣播（略過發起者與被封鎖者）；同一組測試對原版也通過 |
| Lobby | `lobbyserver.rb` + `lobby_controller.rb` | 12002 | 55／71 | 已完成全部 55 個收到的命令並對原版比對一致：登入（登入獎勵、免費對戰次數重設、每日與每週紀錄、`update_check` 與行動力回復）、更新檢查、牌組名稱／目前牌組／刪除、角色名稱檢查、牌組內角色卡與武器／事件卡的編輯（同角色重複、牌組上限、角色限制、欄位上限）、好友申請／許可／刪除／封鎖、成就檢查與成就資訊、通知清除、特賣剩餘時間、最愛角色、結算圖、牌組數上限、卡片編輯中檢查、商店清單與購買（道具、零件、武器／事件卡、角色卡，含金幣卡支付）、道具使用（回復、上限提升、重設戰績、寶石、新牌組、抽獎券）、複製券、零件裝備／丟棄／過期（含零件效果）、抽獎、卡片交換、建立角色（新手禮物、邀請獎勵與邀請紀錄）、武器合成（素材判定、經驗與等級、被動技能、上限、改造後卡號）、課金商品清單與付款紀錄發放（含牌組套組）、活動序號與 Infection 合作序號（含錯誤次數限制）、Clamps 出現與點擊、通知中的可選禮物、大廳角色對話（原版資料表為空，照原樣拋出例外）。待做：需要任務或渦的道具效果、`cs_new_profound_inventory_check` 的渦通知（等 Raid）、牌組費用中的合成武器費用 |
| Quest | `quest_server.rb` + `quest_controller.rb` | 12005 | 41／136 | 不需對戰的部分已完成並對原版比對一致：登入（重送持有任務）、地圖清單、取得任務（立即與探索）、探索完成檢查、確認、開始、前進到沒有怪物的地點（寶箱、終點結算、通關紀錄與任務點數排行）、放棄、刪除、贈送給好友、任務日誌、道具使用與購買；對戰相關命令在沒有對戰時照原版不動作。待做：有怪物地點的對戰（需要對戰引擎）、任務道具效果、人氣投票點數 |
| Game | `gameserver.rb` + `game_controller.rb`、`duel_controller.rb` | 12004 | 27／105 | 待做，需要對戰引擎 |
| Match、Chat、Watch | `matchserver.rb`、`chatserver.rb`、`watchserver.rb` | 12016、12010、12080 | 16／22、13／8、10／97 | 待做 |
| Raid 系列 | `raid_*` 四個伺服器 | 依部署設定 | 64／142 | 待做 |
| 對戰引擎 | `rule/`（含 `chara_card_event.rb` 約 2.6 萬行） | — | — | 事件框架、MultiDuel 各階段、Entrant、牌堆與事件牌堆、行動卡事件（機會、治療、詛咒等）、CPU AI（未開技能的等級）與角色卡狀態事件已移植；固定種子的 CPU 對局和原版逐事件一致（種子 1–120 全數比對）。待做：角色技能與被動（2,848 條事件定義與 `chara_card.rb` 的技能函式）、AI 技能判斷、武器、陷阱、報酬（Reward 高低遊戲） |

順序依前端目前會用到的服務排列：先完成登入後立即需要的 Data、GlobalChat、Lobby，再做任務與對戰。

### 已知與原版的差異

- 原版每次 `receive_data` 只解析當下收到的位元組，跨 TCP 封包的命令會被丟棄。Rust 版會緩衝到命令完整，原版接受的輸入都照樣接受。
- 原版 `COMEBACK_EVENT`、`RANDOM_SALE_FLAG` 在附帶的地區設定中為 `false`，登入時的回歸禮物與隨機特賣尚未移植。
- 刪除牌組時，原版只把牌組內的角色卡移回卡冊，Rust 版移動的是資料庫中目前屬於該牌組的卡（原版用的是可能較舊的關聯快取）。原版的事件卡顏色檢查把字元和整數比較，永遠不會擋下；裝備卡的欄位檢查寫成 `e_cards[pos][pos].length`，遇到存在的裝備卡一定拋出例外（附帶的主資料沒有裝備卡）。兩者 Rust 版都照原樣重現。`cs_request_exchangeable_info` 在原版呼叫了拼錯的 `exchageable`，卡片存在時一定拋出例外、不回覆；丟棄已裝備的零件時，原版會對另一個載入的角色物件再套用一次卸下效果（例如經驗倍率會被多扣一次）；抽到已持有的零件會一直重抽，若該抽獎只剩這個零件就會卡住。Rust 版都照原樣重現。課金商品清單的筆數以一個有號位元組送出，附帶的 6235 筆會變成 91，Rust 版照送。Infection 合作序號成功後，原版在記錄日誌時引用了未定義的變數 `s` 而拋出例外（回覆已送出），Rust 版同樣在回覆後結束該命令。兩版的 Lobby 都以資料庫交易發放整批付款紀錄。中途出錯會回滾付款狀態與庫存資料，先前已送出的事件仍會抵達客戶端。
- 成就檢查讀取的角色等級、勝場等欄位直接查資料庫，原版用的是 Sequel 物件上可能較舊的值；目前比對的情境沒有差別。
- 原版放在 memcached 的快取改為各服務自己的記憶體：他人角色資料（300 秒）、頻道清單（120 秒）、求援內容（10 天）。排行榜字串與前 1000 名名單的 5 分鐘快取沒有沿用，Rust 版每次都查資料庫，所以排名異動會立即反映，原版則最多晚 5 分鐘。原版的排名升降箭頭要靠其他伺服器更新排行時寫入的「前一次排名」，Data 伺服器本身不會產生，所以兩邊在這種情況下都送出空值。
- 原版有兩處把 `CAST(x AS varchar)` 和數字比較（週間對戰排行、推估排名），在 SQLite 上會變成字串比較（例如週間對戰排行只會取到 id 為 1、10、100 的列）。Rust 版沿用同一段 SQL，結果與原版相同。
- `cs_select_game_session`（Quest）的 `id` 宣告為 1 byte 的 `int`，原版會以 `nil` 呼叫處理函式；Rust 版目前視為無效命令並記錄。
