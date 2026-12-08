# 第三十輪盲審：四個新流程端到端（rust-backend 63cad72），並複查 86d4fb4

## 結果：沒有高嚴重度，新發現 1 個中、5 個低；86d4fb4 把第二十七輪的低項目修好

### 中
- **B30-1（牌組數會重新載入角色）**：Rust 的 `decks_num`（live_avatar.rs:443）先 `refresh()` 再數；Ruby 的 `Avatar#decks_num`（avatar.rb:613）只數快取中的 `chara_card_decks`，`get_all_deck_num_include_payment_log`（avatar.rb:2556）也沒有重新載入。我已親自確認。
  - 觸發點：Lobby 的 `cs_deck_max_check`（lobby_controller.rb:621），以及現金商品發牌組。一般遊玩就會走到。
  - 影響：別的伺服器（Quest、Raid、Game）改過這個角色後，Ruby 的 Lobby 仍拿著舊的 @avatar，Rust 則變成新的。之後：
    - `cs_avatar_update_check`：Ruby 會送 `sc_get_exp`、`sc_update_gems`、`sc_level_up`、`sc_update_result`，Rust 不送（因為已經同步了）。
    - `cs_update_current_deck_index`：Rust 可能寫入 `current_deck`，Ruby 不寫、保留 Raid 伺服器選的牌組。
  - 建議：`decks_num` 不要 refresh，只數目前快取的牌組。

### 低
- **B30-2**：把牌組改成和原本相同的非 ASCII 名稱時，Ruby 仍會 UPDATE（封包字串是 ASCII-8BIT，Sequel 視為不同；已用 Ruby 2.7.8 確認），Rust 跳過，只差 `updated_at`。
- **B30-3（需要改過的客戶端）**：`cs_update_slot_card_inventory_info` 帶不存在的庫存 id 時，Rust 在拋錯前先載入並保存所有牌組的槽位快照，Ruby 短路、之後才載入。若中間別的伺服器往卡冊加了武器，接著的 `cs_request_combine` 可能不同。
- **N30A-1（目前看不到效果）**：Rust 建立任務對戰時 `is_get_bp: true`（services/quest.rs:434），Ruby 傳 0（quest_controller.rb:173）。Rust 只存不讀，日後有人讀它才會出現差異。
- **C30-1（需要手改資料）**：好友的 `players.state` 為 NULL 時，Ruby 的 `nil & ST_LOGIN` 是 false、`false != 0` 為真，顯示為登入中（6）；Rust 當 0，送 2（social.rs:139）。欄位預設 0，伺服器不會寫 NULL。
- **C30-2（需要手改資料）**：`cs_room_friend_check` 對 `player_id` 為 NULL 的角色，Ruby 的 `friend?(nil)` 會比對到另一端為 NULL 的好友連結，Rust 比對 0（matching.rs:1694）。

### 各流程結論
- **任務地圖**（66 處，全部有對應）：封包順序、只寫變動欄位、亂數順序、無限塔樓層、通關／刪除時的旗標與次數、贈送任務的好友檢查與聖誕零件替換都一致。舊 07 F1–F6、F9、F10、F16、F17、F21、M3、H6 確認已修。
- **牌組與卡片庫存**（32 處、約 75 個方法）：移卡的遞迴重排、slot_check、刪除牌組、牌組經驗與等級、取得卡片都一致；H5 已修。
- **社交**（66 處、158 個方法）：好友申請／封鎖／確認／刪除、好友清單、通知系統（6 個 `sc_add_notice` 點）、邀請、Chat／GlobalChat／RaidChat 都一致；M7/F4、03-F3 已修。
- **新玩家第一次登入**（52 處）：註冊、SRP、各伺服器協商、建角、教學旗標、初始 AP、隔天登入獎勵（`LOGIN_BONUS_ITEM` 148 筆用 Ruby 求值後內容與順序相同）都一致，沒有新差異。

### 複查 86d4fb4（4 個檔案、31 行，我自己對照）
- **R27A-2 已修**：`cs_avatar_buy_part`、`cs_copy_card`、`cs_request_exchange` 最後一個欄位被截斷時改傳 nil；`copy_card(nil)` 失敗、紀錄檔印 `id:`；交換時 nil 對應到 NULL 卡片的 key。
- **R27A-3 已修**：`MAP_REALITY[time]` 用 `ruby_index`，負數從表尾取。
- **R27D-4 已修**：`congestion_rate` 改成向下取整。
- 沒有發現新的差異。

### 仍未修
B30-1、B30-2、B30-3、N30A-1、C30-1、C30-2、N29-1、N29-2、N28-1～3、N21-3、狀態 F3、N20-1、unlight-admin 技能檢查、R27A-1、R27D-3。

報告：A-quest-map.md、B-deck-inventory.md、C-social.md、D-new-player.md。
