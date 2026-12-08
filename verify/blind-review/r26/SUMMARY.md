# 第二十六輪盲審：複查 rust-backend 77d3a90

本輪改動共 4 個檔案、64 行，我自己逐段對照 Ruby 審完。

## 結果：沒有高、中嚴重度，新發現 1 個低嚴重度

### 已修好
- **N24-1**：開機時的技能資料檢查，現在依 SQLite 的儲存型別判斷，和 Sequel 的讀法一致：
  - TEXT 讀成 UTF-8 字串。
  - BLOB 讀成 binary 字串，用位元組比對。
  - 條件或 caption 是數值時，照 Ruby 拋錯。
  - 只有 `feat_no` 為 NULL 或空字串，而且條件帶有 `__FEAT__` 卡片代號時，才會中止開機。
- **N24-2**：`feat_no` 為 NULL 時，Rust 改用 `FEAT_NO_NIL` 代表 nil，`change_feat_event` 會送出 nil；Ruby 在打包時拋錯，兩邊一致。
- **N24-3**：crypt 長度為 0 時，`send` 會和 Ruby 的 `@crypt.encrypt` 一樣拋出 `divided by 0`。

### 新發現（低，只有營運資料有誤才會發生）
- **N26-1**：如果角色卡帶有 `feat_no` 為 NULL 的技能（而且這筆資料通過了開機檢查），兩邊在對戰中使用這張卡時的行為不同：
  - Ruby：`CharaCard#init_event` 執行 `CHARA_FEAT_EVENT_NO[fno]`，`fno` 是 nil，`Array#[nil]` 拋 TypeError（已用 Ruby 2.7.8 確認）。
  - Rust：`chara.rs:178` 的 `list_events_rb("CHARA_FEAT_EVENT_NO", FEAT_NO_NIL)` 回傳空清單，照常繼續、不註冊任何 hook。
  - 覆寫技能路徑上的 `CHARA_FEAT_EVENT_NO[f_no]`（chara_card.rb:21913/21923）也有同樣的差異（`override_feats.rs`）。
  - 建議：`list_events_rb` 遇到 `FEAT_NO_NIL` 時 panic，比照 Ruby 的 TypeError。

### 仍未修（第二十五輪留下的）
- N23-4：指令路徑上對手沒有同步。
- N21-3：SIGINT 下的競態。
- 狀態 F3：Game 的 `current_avatar`。
- N25-1：Match 重新登入後移除舊的 key（這次改動造成的退步）。
- N25-2：Match 的 `player` 沒有即時更新。
- N20-1：`cs_debug_code`。
- `unlight-admin` 不執行技能資料檢查。
