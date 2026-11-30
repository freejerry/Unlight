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
```

`RUST_LOG=debug` 可看到每個命令。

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
- **Data**：`tests/data.rs` 用 `UNLIGHT_TARGET_AUTH`、`UNLIGHT_TARGET_DATA` 指向其他伺服器即可重跑同一組測試。

- **混合堆疊**：用 Rust Auth 登入後，原版 Ruby Lobby 接受同一個工作階段金鑰並完成 `negotiation` 與 `login`。

  ```bash
  UNLIGHT_MIXED_DB=/path/to/legacy-run/app/server/data/game_dev2.db \
  UNLIGHT_MIXED_LOBBY=127.0.0.1:13002 \
  cargo test --test auth rust_auth_session_is_accepted_by_ruby_lobby
  ```

- **已有角色的登入**：`unlight-probe` 會登入任一組 Auth＋Data 並列出每個 Data 回覆的欄位。對同一份資料庫快照分別跑原版和 Rust，再比較輸出：

  ```bash
  cargo run --bin unlight-probe -- --auth 127.0.0.1:13001 --data 127.0.0.1:13003 --user NAME --pass PASS
  ```

  主資料用 `tools/legacy-build` 的 `import-tcn.rb` 與 `bootstrap-cpu.rb` 匯入（不需要 Flex），再以 `run.py serve --master ... --playtest-user NAME --playtest-first-quest` 建立有角色、牌組與任務的測試帳號。

重新產生 Ruby 參考資料（`srp_vectors.rb` 需要 `gmp` gem）：

```bash
ruby server-rs/tools/dump_protocol.rb > server-rs/protocol/commands.json
ruby server-rs/tools/protocol_vectors.rb > server-rs/fixtures/protocol_vectors.json
ruby server-rs/tools/srp_vectors.rb > server-rs/fixtures/srp_vectors.json
```

## 進度

| 服務 | 原版 | 埠 | 命令（收／送） | 狀態 |
| --- | --- | --- | --- | --- |
| Auth | `authserver.rb` | 12001 | 10／10 | 完成，原版斷言與混合堆疊皆通過 |
| Data | `dataserver.rb` + `data_controller.rb` | 12003 | 17／27 | 進行中：交握、登入、新角色註冊選項、故事、查詢完成；已有角色登入時的 `sc_avatar_info`、補償道具發放、成就的新增／達成／獎勵訊息與 `sc_achievement_info` 已對原版逐則比對一致（首次登入、再次登入、帶補償道具三種情境，資料庫結果也相同）。好友、排行榜、頻道、渦與其餘命令待做 |
| GlobalChat | `globalchatserver.rb` + `global_chat_controller.rb` | 12020 | 5／5 | 待做 |
| Lobby | `lobbyserver.rb` + `lobby_controller.rb` | 12002 | 55／71 | 待做 |
| Quest | `quest_server.rb` + `quest_controller.rb` | 12005 | 41／136 | 待做，需要對戰引擎 |
| Game | `gameserver.rb` + `game_controller.rb`、`duel_controller.rb` | 12004 | 27／105 | 待做，需要對戰引擎 |
| Match、Chat、Watch | `matchserver.rb`、`chatserver.rb`、`watchserver.rb` | 12016、12010、12080 | 16／22、13／8、10／97 | 待做 |
| Raid 系列 | `raid_*` 四個伺服器 | 依部署設定 | 64／142 | 待做 |
| 對戰引擎 | `rule/`（含 `chara_card_event.rb` 約 2.6 萬行） | — | — | 待做，以 `tools/legacy-server/fixtures/trace-2026.json` 等固定種子對局比對 |

順序依前端目前會用到的服務排列：先完成登入後立即需要的 Data、GlobalChat、Lobby，再做任務與對戰。

### 已知與原版的差異

- 原版每次 `receive_data` 只解析當下收到的位元組，跨 TCP 封包的命令會被丟棄。Rust 版會緩衝到命令完整，原版接受的輸入都照樣接受。
- 原版 `COMEBACK_EVENT`、`RANDOM_SALE_FLAG` 在附帶的地區設定中為 `false`，登入時的回歸禮物與隨機特賣尚未移植。
- 成就條件中 `get_rare_card_check`、`raid_all_damage_check`、`other_duel_cnt_check` 與獎勵類型 `TG_OWN_CARD` 尚未移植（登入時不會觸發，會記錄警告）。成就檢查讀取的角色等級、勝場等欄位直接查資料庫，原版用的是 Sequel 物件上可能較舊的值；目前比對的情境沒有差別。
- `cs_select_game_session`（Quest）的 `id` 宣告為 1 byte 的 `int`，原版會以 `nil` 呼叫處理函式；Rust 版目前視為無效命令並記錄。
