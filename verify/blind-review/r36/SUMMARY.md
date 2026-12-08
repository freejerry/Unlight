# 第三十六輪盲審：複查 rust-backend eab6d9f（第三十三輪修正）

用 Ruby 2.7.8 對照測試：一個測試程式逐字複製 num.rs 的新函式，另一個直接連結 unlight-srp 與 unlight-protocol crate。測試程式與輸出在 scratchpad r36h/。

## 結果：9 項中 6 項修好、2 項部分修好、1 項修好但有新的低；一般遊玩沒有退步；新發現 3 個低

### 修好
- **B33A-2**：序號密碼只在純 ASCII 時以文字比較，與 Ruby 的 UTF-8 對二進位 `String#==` 一致（含空字串）。
- **B33A-3**：非法 UTF-8 名稱在渦留言、傷害紀錄（兩個呼叫點）、兩條通知寫入路徑都在 Ruby 存檔拋錯的同一點拋錯。
- **B33A-4 / F1**：10 個特製客戶端公鑰，u、session key、matcher、cert 全部相同（salt 為 ASCII 時）。
- **F2**：`Float#to_s` 15,475 個值（十的次方、x.5、±0.0、±Infinity、NaN、次正規數、1e15/1e16 附近、隨機位元）0 個差異。
- **F4**：浮點包進整數欄位 26 種情況相同，Infinity、NaN 在 Ruby 拋錯的同一點拋錯。
- **C33-2**：CPU 牌組在 Game、Quest、Raid、Watch 都在和 Ruby 相同的時點、相同順序重新載入；頭目名稱與刪光牌組的情境都和 Ruby 一樣。

### 部分修好
- **B33A-1（gsub 跳脫）**：新函式在 56 個測試名稱上都和 Ruby 相同（`\0 \& \' \` \\ \1-\9`、`\k<>`、`\k<x>`、`\k<x`、結尾單一反斜線、多位元組、非法 UTF-8）。但有兩個呼叫點拋錯的時點不同：
  - **R1（中）**：戰鬥結果處理（duel_ctrl.rs:1127-1140，在 bbea24e 仍是如此，我已親自確認）。Ruby（duel_controller.rb:638）第一行就無條件執行 gsub；Rust 只在 `ret[0]` 為空時才執行，而且是在送出結果訊息與 `sc_duel_battle_result_phase` 之後。名稱含 `\k<>` 的玩家拿到先攻時，`ret[0]` 不為空的情況 Ruby 拋錯、Rust 繼續；`ret[0]` 為空時，Rust 在拋錯前多送了兩個 Ruby 不會送的封包。
  - 陷阱處理（duel_ctrl.rs:1383-1385 對 Ruby 1187-1213）：Rust 先送 `sc_entrant_trap_action_event` 再拋錯，Ruby 在送出前就拋錯。
  - 移動決定、增益、觀戰重播三處一致。
- **F3（rand(-n)）**：負的上限現在和 Ruby 抽法相同。**R2（低，殘留）**：上限為 0 時 Rust 整個合成失敗；Ruby 的 `rand(0)` 回傳浮點數，合成照常進行。

### F5（商店大數）
回報的情況已修，但見 N2。

### 新發現（低）
- **N1（改過的客戶端）**：儲存的 salt 不是 ASCII 時 SRP 仍不同（第三十三輪沒跑這個變體）。salt 非 ASCII、客戶端公鑰為 ASCII：Ruby 的 `hex2array` 以字元索引，Rust 以位元組索引，matcher 不同（Ruby `e04b…`、Rust `bb2f…`）。公鑰也非 ASCII 時，Ruby 在 `get_matcher` 拋 `Encoding::CompatibilityError`，Rust 不拋。
- **N2（營運資料，極大的負價格）**：新的 `i64::try_from`（live_avatar_items.rs:141）在發道具前就拋錯；Ruby 完成購買（SQLite 把 10**19 的寶石存成 REAL，Sequel 4.49 讀回整數，已確認）。硬幣數量（第 139 行）在 i64 仍可能繞回。
- **N3（只有營運修改）**：保留的 CPU 牌組快照變空後，Ruby 每次以名稱查牌組，保留的物件永遠是空的；Rust 依牌組 id 重新整理保留項，於是回到比資料庫晚一場的快照。

### 不計入
- `utf8_literal_check` 對合法的 U+10FFxx 字元也拋錯，Ruby 接受；屬已知的 r5 B1，這次又多了四個這類位置。
- AI 對戰中，Ruby 2.7 會先在 AI 名稱上拋 FrozenError（r7 N1，仍待使用者決定以哪個 Ruby 版本為準）。
- quest.rs:415-420 讀取 `UNLIGHT_QUEST_FOE_DAMAGE` 環境變數（已知，產品程式碼中的測試掛鉤）。

報告：recheck.md。
