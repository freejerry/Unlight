# 第三十一輪盲審：資料讀取時機全庫掃描（rust-backend 86d4fb4，結論在 4bc915a 上仍成立）

主題：Ruby 的 Sequel 物件（每條連線的 @avatar、@player、對戰中的角色）會把欄位值和關聯陣列（`chara_card_decks`、`achievement_inventories` 等）留在記憶體，直到 `refresh`。Rust 常直接查資料庫或 `refresh()`。若別的伺服器在中間改了資料，兩邊會讀到不同的版本。三位審查者分別看：
- 兩邊所有 refresh／sync／reload 呼叫點（Rust 125 處、Ruby 135 處，雙向對照）；
- 牌組、卡片、槽位、道具、零件的快取讀取（44 處）；
- 任務、成就、大渦、好友、玩家欄位的快取讀取（44 處）。

## 結果：沒有高嚴重度，新發現 3 個中、6 個低

### 中
- **R31B-1（Quest 伺服器每次重查牌組，一般遊玩會遇到）**：Rust 的 `deck_at`（live_avatar_quest.rs:737）與 quest.rs:408 每次都查 `chara_card_decks` 的 id 與 `status`。Ruby 的 Quest @avatar 在 `next_land`（avatar.rb:3136-3171）、quest_controller.rb:127/171/190/198 與 `clear_quest_deck` 用的都是快取中的牌組陣列，我已親自確認 `next_land` 沒有 refresh。
  - 例：用牌組 1 開始任務 → 打完一格 → 之前用牌組 1 打的渦結束、發獎勵時把牌組 1 改回 CDS_NONE（兩邊都會）→ `cs_quest_next_land`。Ruby 快取中仍是 QUEST，照常前進；Rust 讀到 NONE，送 `ERROR_DECK_IS_ALREADY_QUESTED`。
  - 任務中在 Lobby 刪除或新增牌組，兩邊也會指向不同的牌組；Ruby 的快取牌組被刪掉時會拋 Record not found。
- **R31B-2（舊 04 #16，狀態改變）**：RaidData 的 @avatar 在登入時載入牌組陣列並整條連線沿用；Rust 的 `send_prf_info(inv, false)`（live_avatar_profound.rs:136）重查。
  - 例：渦 P（牌組 1）結束並發獎勵 → 用牌組 1 開始任務 → 之後任何一次 RaidData `cs_request_update_inventory`。Rust 把牌組 1 寫回 `CDS_NONE`；Ruby 什麼都不寫，牌組在資料庫中仍是 CDS_QUEST。再加上 R31B-1，Rust 之後會擋下這個任務。
- **R31A-1（邊緣情況，需要 2014 年活動資料）**：Rust 的 Data 伺服器處理 `cs_get_profound` 時每次 `LiveAvatar::load` 一個新角色（data.rs:426）；Ruby 沿用 `do_login` 的 @avatar（data_controller.rb:135-142），它的 `achievement_inventories` 在登入時由 `get_achievement_info_set` 快取，之後不再更新。
  - 路徑：`get_prf_inv_num` → `is_vanished_profound` → `achievement_check([550,551,552])`（EVENT_PRF_SET_01 紀錄）。Ruby 檢查登入時的清單，Rust 檢查目前的資料表。
  - 例：Raid 伺服器達成 550、建立 551 之後，Ruby 送出 550 狀態 1 的更新、不檢查 551；Rust 檢查 551 並可能達成它，發獎勵、建立 552、送達成封包。Ruby 也可能用舊清單建立重複紀錄或重複判定逾時失敗。
  - 需要 EVENT_PRF 渦頭目（profound data 2034–2037、3023/3024/3026/3027）與紀錄 550–552，出貨資料有，但只是 2014 年的活動。

### 低
- **R31B-3**：Raid 的 `cs_update_current_deck_index` 比對的牌組清單載入時點不同。Ruby 用上一次 `send_prf_info(…, false)` 載入的清單；Rust 的 `send_prf_info` 不填 `LiveAvatar.decks`，第一次用時才載入。渦畫面中在 Lobby 新增牌組後，Rust 會寫入新的 `current_deck`，Ruby 不寫。
- **R31A-2 / R31B-4（同一點，只在競態下可見）**：Raid 對戰結束時 Ruby 呼叫 `set_exp(tmp_exp, false)`、`set_gems(tmp_gems, false)`（raid_controller.rb:590/592，不 refresh）；Rust 的 `set_exp`、`set_gems_f` 一律 refresh（raid.rs:949/951）。只有別的程序在這幾毫秒內寫了經驗或寶石才會不同。
- **C31-1**：`send_quest` 的聖誕零件檢查，Ruby 讀 Quest @avatar 快取的零件清單（avatar.rb:4814），Rust 重查（live_avatar_quest.rs:1467）。需要零件 200 的裝備狀態在同一次 Quest 連線中改變（過期或營運修改）。
- **C31-2（營運資料）**：Lobby 角色劇本，Ruby 用快取的 `scenario_inventories` 與各自的 `scenario`（avatar.rb:4943），Rust 每次重讀（scenario.rs:516）。伺服器不會寫這張表。
- **C31-3（幾毫秒的競態）**：好友清單中 `FriendLink#status` 會逐筆重新載入；若連結剛被刪，Ruby 送 0 並寫 fatal 紀錄，Rust 用清單查詢時的型別（social.rs:42）。

### 確認一致
- 雙向對照：Ruby 135 處中 112 處 Rust 在同一點 refresh 並清掉相同快取，19 處是死碼，只有 raid :590/:592 不同、F14 已知。Rust 39 處 `sync()` 都只是套用成就引擎已經讀到的列，對應 Ruby 的單一角色物件。
- 硬幣、票券、複製、交換、合成（卡冊槽位快取有模擬）、零件、`get_avatar_info_set`、所有 `duel_deck` 路徑、`use_item`、`set_result`；成就引擎的 `pending_row`、通知、大渦庫存（RaidRank 一次載入、RaidData refresh 時清掉）、Match 房間角色快照、Data `rank_points`。
- B30-1、B30-3 已在 4bc915a 修好（本輪審查的是 86d4fb4）。

### 順帶看到（範圍外，未和之前的輪次比對）
- 產品程式碼中的測試用環境變數：`UNLIGHT_QUEST_FOE_DAMAGE`（quest.rs:413，已知）、`UNLIGHT_WEAPON_SYNTHESIS_PLAYER`、`UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER`、`UNLIGHT_COMBINE_SRAND`（combine.rs）。
- Match 在 `point` 為 nil 時存 0（matching.rs:1031 `bp.unwrap_or(0)`），Ruby 存 nil。

報告：A-refresh-sites.md、B-decks-items-cache.md、C-quest-social-cache.md。
