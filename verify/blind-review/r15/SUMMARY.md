# 第十五輪盲審：全庫搜尋 NULL 與負索引（rust-backend 94fb1df）

這一輪做了兩項全庫搜尋，完整報告在 `r15/*.md`。

- **NULL 欄位**：檢查了 32 個 FromRow 結構、304 個 `query_as`／`query_scalar` 查詢，以及約 77 處快取 model 的讀取。
- **負索引**：檢查了 171 處 `as usize`，加上所有 `.get`、`try_from`、`ruby_index`、`ruby_range` 呼叫點。同時追了 client 端全部 59 個 `:char` 欄位、33 處 `current_chara_card_no` 比較，以及約 70 個以變數當下標的 Ruby 常數。

## 更正第十三輪
**r13 F2（`CardInv.position` 為 NULL）撤回，實際不會發生。**

Ruby 的 schema 在 `card_inventory.rb:24` 宣告了 `:position, :default => 0, :null => false`。截斷的封包嘗試寫入 NULL 時，Ruby 和 Rust 的 UPDATE 都會違反 NOT NULL 而失敗，所以這個欄位裡不可能出現 NULL。

同樣的理由，以下各項也觸發不到：
- r13 F3（`COALESCE(position, 2)`）
- r13 的 `removed_deck_remain_card_update`
- r10 R10B-8 與 R10B-9：`quests` 表的 land 與 next 欄位也都是 NOT NULL。

## 結果：2 個中嚴重度（1 個新的、1 個仍未修），4 個低嚴重度

### 中（新，client 可觸發，我已核對）
**房間 stage 為負數時，Rust 的 PvP 對戰無法開始。**

- **觸發**：`cs_create_room` 的 `stage` 是 `:char`，範圍 -128 到 127，Ruby 和 Rust 都沒有檢查。改過的 client 建一個 stage -1 的房間，正常玩家加入後，兩人都拿不到對戰。
- **Ruby**：`action_card.rb:311` 讀 `STAGE_DECK[stage]`，這張表有 16 項，所以 -1 到 -16 會從表尾取到真正的牌組，對戰照常進行。
- **Rust**：`services/game.rs:900`（以及 964）用 `stage as usize`，-1 變成 usize::MAX，接著 `rule/deck.rs:225` 的 `stage_deck[stage]` 在建立對戰時 panic。指令層會接住這個 panic，但對戰不會建立。
- **Watch**：`watch.rs:1553` 用 `stage.max(0)`，所以 -1 到 -16 會用 stage 0 重建畫面，而不是從表尾取。另外，stage 小於 -16 時 Ruby 會拋錯，Rust 照常繼續。
- **建議**：改用 `ruby_index(stage_deck.len(), stage)`。`quest.rs:431` 與 `raid.rs:785` 也照同樣方式處理。

### 中（第十三輪，仍未修）
**Skill Drain 遇到負的角色索引會 panic。** 位置在 `rule/feats3.rs:2915` 的 `t as usize`，以及 `rule/override_feats.rs:105`。

### 低
1. **N1（client 可觸發）：截斷的 `cs_update_card_inventory_info` 會在 Ruby 的記憶體裡留下一張不存在的卡。**
   - Ruby 的 `a.chara_card_deck =` setter 在 `save_changes` 失敗之前，就已經把這張卡加進 avatar 快取中的牌組清單。Rust 要等 UPDATE 成功才加入。
   - 之後 Ruby 再把卡移進該牌組時，會因為快取裡的張數多一張而回 `ERROR_DECK_MAX`；Rust 則正常存檔。
2. **duel_load.rs:145/150 預先讀取卡 20011 的 `feat_id`、`passive_skill_id`，型別不容許 NULL。**
   - 資料有誤時，Rust 的所有對戰伺服器每場對戰都無法載入。
   - Ruby 只有在火之變身實際觸發的那場才會失敗。
   - 只有營運端資料錯誤才會發生。
3. **`scripts.rs:124` 把 CPU 玩家的名稱讀成 String。** 名稱為 NULL 時 Rust 的刪除腳本會中止，Ruby 根本不讀這個欄位。只有營運端腳本會走到。
4. **負數或超出範圍的 DB 數值**：以下幾處 Ruby 會從表尾取值，Rust 則當成沒有或 panic，只有手改資料才會發生。
   - quest／raid 的 stage
   - `SEND_QUEST_BONUS[rarity]`
   - `SLOTS2REWARD[slot_type]`（兩份移植）
   - `CHARA_FEAT_EVENT_NO`、`CHARA_PASSIVE_SKILL_EVENT_NO`
   - Raid boss 的 buff id

### 確認已修好
- `on_buff` 的負索引。
- 牌組等級表的負數等級。
