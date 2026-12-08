# 第十三輪盲審：複查 rust-backend 78b3098，並全庫搜尋漏修的重複移植

這一輪做兩件事：
- **複查 c0c9197 到 78b3098 的修正**：涵蓋 26 個檔案、117 段改動，同時複查第 9–12 輪的所有項目。
- **全庫搜尋重複移植**：同一段 Ruby 邏輯在 Rust 有好幾份，修正時可能只改到其中一份。這次搜了 14 種修正模式、約 190 個位置、10 組重複的輔助函式，也追了 client 端所有 59 個 `:char` 欄位。協定裡只有這種欄位能帶負數，`:int` 用 `unpack('N')` 解，是無號的。

完整報告在 `r13/*.md`。

## 結果：沒有高嚴重度，2 個中嚴重度，約 18 個低嚴重度

### 複查狀態
- **已修好**：約 40 項。
- **仍未修**：約 35 項，大多是日誌文字或需要手改資料。其中第十二輪的三項仍開著：
  - 中：`on_buff` 遇到負的角色索引。
  - 低：SRP 的 `trim_start`。
  - 低：牌組等級為負數。
- **部分修好**：
  - r7 F3：ErrorMAX 登出與 `exit_logouts` 仍不在 rescue 範圍內。
  - r10 A N3：Quest 修過頭（N13-1），`allocated_treasure` 則漏修（N13-2）。

### 中嚴重度（重複移植漏修，我已在程式碼確認）
1. **Skill Drain 遇到負的角色索引會 panic**（`rule/feats3.rs:2904/2915`、`rule/override_feats.rs:105`）
   - 觸發：對手送出 `cs_chara_change(-1)`。
   - Ruby 用 `chara_cards[-1]`，也就是最後一張卡，對戰照常進行。
   - Rust 把 -1 轉成 usize 後 panic，對戰凍結。PvP 時受影響的是正常玩家的那一場。
   - 和第十二輪的 `on_buff` 是同一個模式。
2. **`card_inventories.position` 為 NULL 時，Data 登入和 Quest 開戰都會壞**（`db/avatar.rs:104`）
   - 成因：`CardInv.position` 宣告成 `i64`，其他卡片列的型別都是 Option。
   - 觸發：client 送出截斷的 `cs_update_card_inventory_info(inv, 0, <沒有 position>)`，Ruby 和 Rust 都會寫進 NULL。
   - Ruby 能容忍這個 NULL。Rust 之後會出現 "unexpected null" 錯誤，壞在以下幾處：
     - Data 登入
     - 牌組 cost 計算，連帶所有有敵人的 Quest 戰鬥
     - cost 型 CPU 房間
     - cost 寶箱
     - 角色投票

### 低嚴重度
- **client 端可觸發**：
  - `deck_cards` 用 `COALESCE(position, 2)` 排序，所以 Raid profound 對戰在 Rust 能開始；Ruby 會在 `MultiDuel.new` 拋錯。這份 deck_cards 是六份移植裡唯一沒照 Ruby 拋錯的。
  - `removed_deck_remain_card_update` 遇到 nil position 時默默排序並編號為 0；Ruby 會拋 ArgumentError。
- **需要手改資料**：
  - **N13-1（修過頭）**：Quest 遇到 NULL `current_deck` 時，只要有敵人就拋錯；Ruby 只在 cost 分配的 CPU 資料有條件時才讀牌組。
  - **NULL `current_deck` 被當成 binder**：`allocated_treasure`、`duel_deck_cards`、`match_log` 三處仍是如此，Ruby 會拋錯。
  - **NULL 被當成 0**：`event_flag`（quest_progress 與另一處）、精選道具欄位、`story_no` 都把 NULL 當 0；另外 `cpu_deck_id` 的 cost 條件解析也還沒修。
  - **數值轉換的多份實作不一致**：`to_i`／`to_f` 有好幾份，`combine.rs`、`avatar.rs`、`profound.rs` 三處彼此不同，也和 Ruby 不同。
  - **`Num::to_i` 遇到 ±Inf 或 NaN**：Rust 取飽和值，Ruby 拋 FloatDomainError。只有 feat pow 為 0 時才會走到。
  - **N13-3**：真錢 DECK 道具的 `num` 為 NULL 時，Ruby 會先發完套組道具再拋錯，Rust 一開始就停。
- **其他**：
  - **N13-5**：啟動途中收到 TERM，Rust 會等初始化跑完才結束；Ruby 立刻結束。
  - **N13-6**：client 指令路徑上觀戰快取寫入失敗時，已產生的封包最多晚 0.3 秒送出。
  - **N13-4**：劇本 GiveItem 的少數字面值（`[]`、`[[]]`、`[[a,b]]`、Symbol），Ruby 接受、Rust 報錯。
  - 兩項只影響日誌。

### 查過沒問題的模式
- `ruby_split` 與 `ruby_range`：各份實作一致。
- 讀 `cpu_player` 快取。
- `World::rand`。
- `IS ?` 與 `= ?` 的綁定。
- 字元數與位元組數。
- 排名排序。
- 其餘的 `as usize`。

### 備註
- 產品程式碼裡仍有測試用的環境變數 `UNLIGHT_QUEST_FOE_DAMAGE`（`quest.rs` 約 412 行）。
