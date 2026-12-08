# 第三十四輪盲審：複查 rust-backend 9566c25（第三十一輪快取修正）

改動 11 個檔案、18 段全部審完，並列出每個新快取（Quest／Raid／RaidData 牌組清單與狀態、Data 保留的登入角色、`part_inventories`、`scenario_inventories`、FriendLink 狀態）的所有讀取點與失效點，逐一對照 Ruby 的 `refresh`、`reload`、關聯重設、存檔與物件替換。

## 結果：第三十一輪 9 項中 8 項修好、1 項部分修好；新快取造成 2 個中、4 個低（其中 3 個是退步）

### 已修好
R31B-2、R31B-3、R31A-1、R31A-2／R31B-4、C31-1、C31-2（營運資料的例外見 N5）、C31-3（只差紀錄等級，見 N6）、`point` 為 nil 的天梯排序。

### 中
- **N1（退步）：任務前進後，Ruby 會重新讀入牌組狀態，Rust 不會。**
  - Ruby 在每次 `next_land` 之後執行 `@avatar.chara_card_decks[deck_index].cards`（quest_controller.rb:127），`cards` 預設 `refresh`（chara_card_deck.rb:64-66），所以快取中這副牌組的 `status` 會換成資料庫的值。我已親自確認。
  - Rust 的 `deck_has_chara`（live_avatar_quest.rs:1044）只確認這列還在，不更新快取的 `DeckRow.status`。
  - 例：照 R31B-1 的情境，RaidData 把任務牌組在資料庫改回 NONE；接著連續兩次前進且中間沒有角色 refresh（例如沒有敵人的格子，2203 格中有 319 格）。Ruby 第一次前進後已讀到 NONE，第二次回 `ERROR_DECK_IS_ALREADY_QUESTED`；Rust 一直用快取的 QUEST，照樣前進。走到終點格時，Rust 的 `clear_quest_deck` 還會寫 `status = 0` 與新的 `updated_at`，Ruby 不寫。
  - 這個 commit 之前 Rust 每次重查，這裡反而和 Ruby 一致。
  - 建議：`deck_has_chara` 對應 `cards` 的 refresh，把該牌組的快取列（含 status）換成資料庫的值。
- **N2（R31B-1 主要路徑仍未修）：贏了對戰後，Ruby 的寶箱與成就程式會把 Quest 角色的牌組清單載入快取，Rust 不會。**
  - Ruby：對戰結束的最後一次 refresh（`set_gems`）之後，`land_clear` → `get_treasures` → `get_chara_card`／`get_slot_card` 用到 `binder = chara_card_decks[0]`（avatar.rb:338），`get_own_card` 用到 `duel_deck`，成就的 `chara_card_deck_check`、`get_rare_card_check` 用到 `avatar.binder`。這時載入的清單狀態是 QUEST，之後一直留在快取。TreasureDatas 1091 筆中 811 筆是角色卡寶箱、71 筆是槽位卡。
  - Rust：成就引擎用自己的查詢讀牌組（`binder_id`，achievement.rs:2216），不會填入 `LiveAvatar.decks`；快取在同一次 refresh 被清掉後就空著。
  - 所以第三十一輪的例子（之後 RaidData 把牌組 1 改回 NONE，再 `cs_quest_next_land`）在格子有卡片寶箱時仍不同：Ruby 用快取的 QUEST，接受前進；Rust 這時才載入，讀到 NONE，回 `ERROR_DECK_IS_ALREADY_QUESTED`。沒有卡片寶箱時兩邊都不載入，現在一致。
  - 建議：讓引擎的 `binder_id`、`get_own_vanguard_card_id`、`chara_card_deck_check` 讀取並填入所屬 `LiveAvatar.decks`（或經由 `sync` 交回清單）。

### 低
- **N3（退步）**：Ruby 的 `QuestClearLog::create_log` 透過 `i.avatar`（新載入的 Avatar）讀牌組；Rust 的 `create_clear_log`（live_avatar_quest.rs:1328）改用 Quest 角色的快取清單。沒有對戰的結束，以及在 Lobby 刪牌組後放棄／刪除任務（索引位移）時，記錄的角色卡 id 與 `quest_point` 會不同。
- **N4（退步）**：分配費用的寶箱（58 筆），Ruby 用 `player.current_avatar` 自己的牌組清單（第一次使用時新載入）；Rust 的 `allocated_treasure`（live_avatar_quest.rs:1128）改用快取清單，還順便把它載入。
- **N5（營運資料）**：Sequel 會快取 nil 的 `ScenarioInventory#scenario`，Ruby 會一直拋錯；Rust 重新查詢（scenario.rs:540），營運補上那列後就會成功。
- **N6（只差紀錄檔）**：好友連結已刪時 Ruby 記 `fatal`，Rust 記 `error`（social.rs:152）。

### 檢查過沒問題
- `set_deck_status` 會像 Ruby 的 `deck.status = X; save_changes` 一樣更新快取，值沒變時也不寫。
- `create_deck` 把新牌組加進快取，狀態從資料庫讀回，和 Ruby 存檔後一致。
- Data 的登入角色：登入時載入的庫存與登入後的列都正確帶入；Data 不讀牌組。
- `part_inventories` 只由 `parts_dupe_check`（refresh 之後）與 `send_quest` 載入，refresh 行為一致；Ruby 的 `get_part` 也不加入快取。
- `set_exp_r`／`set_gems_fr` 只改了 `r` 旗標。
- nil 天梯點數的拋錯時點正確（在任何修改之前）；CPU 配對排序本來就關閉（`RADDER_CPU_POP_ENABLE = false`）。

報告：recheck.md。
