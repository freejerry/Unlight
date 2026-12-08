# 第十六輪盲審：複查 rust-backend f5aaee4 與 fd2d3b3，並回頭檢查過去的 NULL 類發現

完整報告在 `r16/*.md`：
- `A-recheck.md`：f5aaee4 的 54 段改動，以及第 13、15 輪所有項目。
- `B-null-audit.md`：過去所有 NULL 類發現的回頭檢查。
- `defaults.txt`、`schema.tsv`：Ruby schema 的整理。

fd2d3b3 的 16 個檔案由我自己逐段對照 Ruby 審查。

## 結果：沒有高、中嚴重度，3 個低、1 個極低，另撤回 3 項舊發現

### 已修好
- **第十五輪的中嚴重度：負的房間 stage**（fd2d3b3）。
  - `create_deck` 改用 `ruby_index`；nil 以及超出範圍時 panic，對應 Ruby 對 nil 呼叫 `each` 拋錯。
  - Game、Quest、Raid、Watch 都改成傳入原始的 stage。
  - Ruby 的 Watch 也會用同一個 stage 呼叫 `MultiDuel.new`，所以超出範圍時兩邊都會拋錯，行為一致。
- **第十三、十五輪的中嚴重度：Skill Drain 的負索引**（f5aaee4）。
- **其他已修好的項目**：
  - r13 的 N13-1、N13-2、N13-3、N13-6（Game 與 Quest），以及 B F3–F11。
  - r10 A 的 N2、N3。
  - r15 B 的 F3b–d：quest 獎勵、野生道具的 slot_type、技能與被動的事件表，現在都照 Ruby 從表尾取值；野生道具的 value 與 num 保留 nil。
  - r15 N1：截斷封包留在 Ruby 記憶體裡的那張卡，改成在 save 之前就加入，和 Ruby 一致。
  - r15 N2、N3。
- **共用的 `ruby_to_i`、`ruby_to_inum`、`ruby_to_f`**：用 Ruby 2.7.8 實測約 38 萬個隨機字串加上所有邊界情況，除了下面 N16-1 的兩條規則以外全部一致。
- **`Num::to_i` 遇到 Inf 或 NaN**：37 個呼叫點都改成 panic。Sequel 4.49 在這種情況也會拋 FloatDomainError，兩邊一致。

### 新發現（低）
1. **N16-1**：`ruby_to_i` 不支援 `0d` 前綴（Ruby 的 `"0d12".to_i` 是 12），`ruby_to_f` 不支援帶正負號的十六進位（Ruby 的 `"+0x1A".to_f` 是 26.0）。
   - 唯一能從 client 觸發的地方是 `cs_get_notice_selectable_item` 參數 `"<id>,0d1"`：Ruby 發道具 1，Rust 發道具 0。
2. **N16-2**：`combine.rs:136` 用 `as u64` 截斷數值；Ruby 的 `NUM2ULL` 在超出範圍時拋 RangeError。只有營運資料會走到。
3. **N16-3**：N13-6 的修正沒有套到 Raid。在 `raid.rs:630`，引擎 panic 後，已排隊的封包要等下一輪才送出。
4. **N16-4（極低）**：Rust regex 的 `\d` 會比對 Unicode 數字，Ruby 只比對 ASCII 數字。共 5 處，都是 cost 條件之類的營運資料。

另有一項只影響日誌：N13-5 的殘留。CPU 牌組初始化途中收到 TERM 時，Rust 仍會綁定連接埠並記錄 Start。

### 回頭檢查 NULL 類發現
- Ruby schema 裡只有 32 個 NOT NULL 欄位：
  - `card_inventories.position`
  - `achievement_inventories.state`
  - `quests` 表的 30 個 land／next 欄位

  沒有任何 migration 改變欄位的 NULL 屬性，Rust 的 `model_migrations.json` 也和 Ruby 相同。
- 39 項仍開著的 NULL 類發現中，**撤回 7 項**，因為欄位是 NOT NULL：
  - r15 已撤回的 4 項
  - 新撤回的 3 項：r13 sweep 的 `avatar.rs:398`、r9 C F6、第一輪 07 F7 的 NULL position 部分
- **31 項成立，但只有營運端手改資料才會發生**：程式寫入時都有預設值，或一定會給值。
- **沒有任何一項是程式本身會寫出 NULL 的。**
- 截斷的 register 封包會讓 `players.server_type` 與 `avatars.server_type` 變成 NULL。我抽查了 Rust 讀取這兩欄的地方，好友、profound、排名都已改用 `IS ?`。排名更新傳入的是伺服器常數，不受影響。
