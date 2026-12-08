# 第十八輪盲審：複查 rust-backend 52236e9，並換三個角度追查

本輪做了四件事：複查 52236e9，另外從錯誤路徑、封包邊界、記憶體狀態的生命週期三個角度追查。完整報告在 `r18/*.md`。

## 結果：沒有高嚴重度；2 個中嚴重度、4 個中低、其餘為低

### 一、複查 52236e9（D-recheck.md）
- **已修好**：
  - N16-1 的 `0d` 前綴：用 60 萬個案例實測，0 個不一致。
  - N16-2 `NUM2ULL` 的範圍。
  - N16-3 的 Raid `duel_command` 與 `cs_debug_code`。
  - N16-4 的 `\d`：Rust 的 regex 裡已經沒有 `\d`、`\w`、`\s`。
- **大致修好**：有號十六進位的 `to_f`。剩下的不一致都含有 `_`，見 N18-1。
- **仍未修**：第十七輪全部項目，包括 T1「COMMIT 失敗沒有 ROLLBACK」和 T2 sqlx 的 max_lifetime，以及 N13-5 的日誌殘留。
- **新發現**：
  - **N18-2（低）**：新加的 `param1_value` panic 位在 Match 天梯的 5 秒計時器路徑上，而這個 tokio task 沒有 catch_unwind。觸發後計時器永久停止，整台 Match 的天梯配對都停擺。Ruby 只記一筆錯誤，下一輪照常執行。需要營運資料才會觸發。
  - **N18-3（低）**：對戰開始時拋錯，仍會跳過 `pump`。位置在 `raid.rs:841`、`game.rs:1008`、`quest.rs:491`。
  - **N18-1（極低）**：`ruby_hex_float` 對 `_` 的處理和 Ruby 不同。

### 二、錯誤路徑：拋錯後留下的狀態（A-error-state.md）
- **E1（中，client 可觸發）**：avatar 列在 Rust 有兩份，`LiveAvatar.row` 與成就引擎的 `pending_row`，只在每個方法結束時才 `sync()`。
  - **觸發**：改過的 client 送出 `cs_get_notice_selectable_item "<a1>,0,<a2>,-100"`。第一個通知會先發寶石，接著第二個拋錯。
  - **結果**：Rust 的 `row` 留下舊的寶石數。之後買卡時，Rust 可能誤回寶石不足；買成功時，則用舊值減去價格寫回，把剛發的寶石吃掉。Ruby 只有一份 `@avatar`，數值一直是最新的。
- **E2（中低）**：Quest 的 `cs_quest_next_land` 在對戰開始途中拋錯時，兩邊結果不同。Ruby 已經設好 `@duel`，玩家會卡住直到重新登入；Rust 到最後才存 duel，所以玩家可以重試，`next_land` 會再跑一次，再扣一次 AP、再推進一次進度。
- **E3（低）**：Data 的 `do_login` 太早把事件標成已登記。只有資料庫出錯時才會有影響。
- **E4（低）**：Watch 記錄觀戰對戰的時間比 Ruby 晚，所以之後送 `cs_watch_cancel` 時，兩邊的回應不同。

### 三、封包與輸入邊界（B-packet-bounds.md）
- **F1（中低，client 可觸發）**：牌組改名時名稱含有 NUL 位元組。
  - Ruby 把名稱當成 SQL literal 寫入，SQLite 會拒絕，資料庫保留舊名。
  - Rust（`live_avatar.rs:396`）用參數綁定，而且沒有 `sql_literal_check`，所以照樣存檔。
  - 其他所有 client 字串寫進 SQL 的地方都已經有這個檢查，只漏了這一處。
- **F2（低，觸發不到）**：`session_key` 為 nil 或空字串時，Ruby 的 `[nil].pack('H*')` 回傳 `""`，不會拋錯。這更正了第一輪的 F15。
- **F3（低，觸發不到）**：大於 2^63 的 Float 打包成 int 時，Ruby 取低 32 位，Rust 取飽和值。
- **已修好**：第一輪的 F5(a–d)、F6、F7b、F8，以及第五輪的 B1（Chat 部分）與 B2。其餘的長度標頭、未知指令、nil 解碼、pack/unpack 寬度、正負號與溢位繞回，全部和 Ruby 一致。

### 四、記憶體中狀態的生命週期（C-state-lifetime.md）
- **F1（中低）**：程序結束時，Ruby 按連線建立的先後順序登出，Game 裡先被登出的一方會受到斷線處罰，包括扣 AP。Rust 的登出順序不固定，所以受罰的人每次可能不同。這更正了第四輪「只影響日誌」的判斷。
  - 建議：改成依連線 id 由小到大登出。
- **F2（低，需要改過的 client）**：Quest 與 Raid 處理重複登入時，Rust 用的是新連線的玩家，Ruby 用的是舊連線自己的玩家。Watch 也有同樣的 id 混用。
- **F3（低，需要改過的 client）**：同一條 socket 上用另一個玩家第二次登入時，Game 與 Match 的狀態處理和 Ruby 不同。
- **F4（只影響日誌）**：GlobalChat。
- 其餘約 20 類狀態，包括殘留的幽靈項目與洩漏，都和 Ruby 一致。
