# 第九輪盲審：rust-backend c0c9197

這一輪複查第 6、7、8 輪的未結項目，並逐行審查 1990ea3 到 c0c9197 的全部改動（24 個檔案，約 1,100 行，包含新的事件鏈 ev_chain.rs，也就是 D37 那一批改動）。完整報告在 `r9/*.md`。

## 結果：沒有高嚴重度，2 個中低，其餘為低嚴重度

### 舊項目複查
- **已修好**：第六輪 N1、N2、N3、N5，劇本 N1、N2（含 `0o`、`:1a`），TG_OWN_CARD 的 id=0（道歉路徑），raid_data 好友連結 NULL；第七輪 F1、F5、F6、F8。
- **部分修好**：
  - F2：Quest 的 tick 在 panic 時仍會遺失獎勵（`quest.rs:577` 先取走 World）。
  - F4：殘留問題見下方 A-1。
- **改變**：
  - N6：負等級已照 Ruby 從表尾取值，殘留見 C-2。
  - GiveItem 非整數參數：已實作，但衍生出 B-1、B-2。
- **仍未修**：
  - 第六輪 N4：epoll 近似處理。
  - 第七輪 F3：`rescued` 範圍外的 panic。
  - 第七輪 N2：avatar 名稱為 NULL。
  - 純日誌項目：F7、B5、GlobalChat 少兩行 INFO。
  - 其他極低項目。
- 新的事件鏈與 Ruby 的 context.rb／BaseEvent 在所有有追蹤的情況下一致。約 75 個 handler 遇到 nil 的行為逐一核對過，監聽清單也和各 controller 的 `regist_avatar_event` 相同。

### 新發現（中低）
- **A-1 觀戰快取寫入失敗**：Ruby 在 handler 中途拋錯，Rust 這時已經把整步引擎跑完，`frozen` 只停住 tick。之後客戶端的指令作用在比 Ruby 更前進的狀態上。如果這一步剛好結束對戰，`finished` 為真，但 `apply_results` 不會執行。
- **C-1 例外發生在事件之前**：有兩處 Ruby 是在 avatar 事件內拋錯，Rust 在事件前就拋錯，所以事件鏈不會被標記為卡住。
  - 這兩處是 quest `land_clear` 找不到符合的 cost 分配（live_avatar_quest.rs:1047），以及 `send_prf_info` 遇到 deck status 為 NULL（live_avatar_profound.rs:152）。
  - 觸發條件：在目前牌組 cost 為 0 時拿到按 cost 分配的寶箱。
  - 之後 Ruby 每次拿寶箱都會拋錯，中止後續的前進流程；Rust 照常進行。

### 新發現（低）
- **A-2 競態**：計時器關閉若碰上正在等 reactor 鎖的讀取，最多可能讀 20 塊、寫 32 頁。EM 每輪上限是 10 塊、16 頁。
- **A-3 日誌**：Raid listener 錯誤會記錄兩次。
- **A-4／B-7 事件監聽時機**：Game 從登入起就把 `slot_card_get` 算成有監聽；Ruby 要到開始領獎勵才加上監聽。另外，Data 伺服器的 avatar 沒有登記 Ruby 的 4 個成就 listener。
- **B-1 GiveItem 的 id 查詢**：以下情況和 Sequel caching plugin 不同（已用 Sequel 4.49／4.0 實測）。
  - `false`、`[nil]`、`[false]`：Ruby 拋錯，Rust 不拋。
  - `[]`：Ruby 不拋錯，Rust 拋錯。
  - Symbol 欄位名稱（如 `:id`）：Ruby 能查到資料。
- **B-2 陣列 id 的寫入**：`GiveItem:[1,[5]]` 在 Ruby 寫入整數 5，在 Rust 寫入文字 `"[5]"`。
- **B-3 `*_lit` 發放失敗**：封包型別錯誤時，Rust 回傳錯誤但沒有把事件留在事件鏈裡。Ruby 會留下卡住的事件，之後同一個 Lobby 連線再領卡、道具或配件都會拋錯。
- **B-4／B-5 劇本字面值的邊緣寫法**（極低）：
  - Rust 不跳過 `\v`。
  - `;`、`__END__`、`:a=` 等寫法 Ruby 接受，Rust 拒絕。
  - 巢狀陣列等級在 Ruby 能查到卡，Rust 報錯。
- **C-2 負等級升級的邀請獎勵**：等級 -1 升到 0 等於 `INVITE_SUCC_LEVEL`，Ruby 會發邀請獎勵，Rust 不發。實際觸發不到。
- **C-3 交換條件遇到 NULL 卡片 id**：Ruby 會比對到卡片 id 為 NULL 的卡，Rust 當成 0。
- **C-4 `reset_result`／`reset_bp` 遇到 nil**：Ruby 在存檔前拋錯，Rust 照常存檔。建議改用 `push_vals`。
- **C-5 寶箱資料欄位為 NULL**：Rust 當成 0。Ruby 則會查 `level IS NULL`、`gems += nil` 拋錯，打包封包時也拋錯。
- **C-6 CPU 資料的 `chara_card_id` 為空字串**：Rust 不讀既有牌組，所以不會出現 Ruby 的 `positon` 拼字錯誤。

Ruby 2.7 的 FrozenError 仍等使用者決定，不計入。
