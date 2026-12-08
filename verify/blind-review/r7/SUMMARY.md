# 第七輪深審：rust-backend 1990ea3

這一輪做兩項橫跨所有服務的審查：13 個服務的例外範圍，以及每個送出封包欄位的值型別流向。完整報告在 `r7/*.md`。

## 結果：1 個取決於 Ruby 版本的高嚴重度、4 中、5 低

### 待決定：以哪個 Ruby 版本為準

**N1（Ruby 2.7 以上為高嚴重度；2.6 以下沒有差異）**：Game CPU 對戰、Quest、Raid 的 AI 方都是把 `AI` 類別本身傳進去，所以 `avatar_names` 裡存的是 `AI.name`。從 Ruby 2.7 開始，`Module#name` 回傳凍結字串。`duel_controller.rb` 有四處對它呼叫 `.force_encoding("UTF-8")`，用 Ruby 2.7.8 實測會拋 FrozenError：

- 第 639 行，戰鬥結果
- 第 506 行，AI 取得先攻時
- 第 1187–1213 行，陷阱
- 第 1313 與 1323 行，buff

其中戰鬥結果每個回合都會走到，所以在 2.7 上每場 AI 對戰都會在第一回合卡住。Rust 的 `watch_name` 不會拋錯。原版是為 Ruby 1.9 寫的（`ulserver.rb:302`），實際上線時 `AI.name` 沒有凍結，兩邊沒有差異。

建議：以原版實際上線的 Ruby 版本（2.7 之前）為基準，不重現這個錯誤。所有和 FrozenError 有關的判斷都適用這個前提，例如 `nil.to_s` 也是 2.7 才開始凍結。

### 中嚴重度（例外範圍）

- **F1 Game 的對戰計時器可能永久停止**：`game.rs:311` 在計時器 task 裡直接執行 tick，`pump` 執行引擎程式碼時沒有接住 panic。只要一次 panic（例如讀取獎勵資料時遇到 SQLITE_BUSY），整台 Game 伺服器的所有對戰與 AI 都會停止更新，直到重啟。Ruby 只記錄錯誤，下一次計時器照常執行。
- **F4 Game 的觀戰紀錄寫入快取失敗**：Ruby 在 handler 內拋錯，對戰停在一致的狀態。Rust 到 `pump` 才失敗，這一方排隊中的其餘封包和另一方的整個佇列都沒送出，對戰卻繼續推進，造成兩邊 client 不同步。
- **F5 Raid listener 出錯後仍送出階段封包**：`duel_ctrl.rs:912-916` 在 `pre_phase` 失敗後仍會送出階段封包。Ruby 的例外會跳過 `super`，Raid 對戰就此凍結。Rust 自己已經模擬了會讓 Ruby 在這裡拋錯的情況，例如 profound 紀錄的 nil 名稱或傷害。
- **F6 觀戰遇到未定義的 handler 名稱**：Ruby 的 `duel_update` 用 `send` 呼叫未定義的名稱時，會進入 `ULServer#method_missing`，只記一條 WARN，這一批照常繼續。Rust 的 `watch.rs:1328` 則 bail，這位觀眾這一批剩下的封包和其他觀眾這一輪都被跳過。`pl_entrant_hide_move_action_handler`（迷霧中隱藏的角色移動）在一般遊玩就會觸發。這也更正了第一輪 `10-duelctrl-watch.md` 的判斷。

### 低嚴重度

- **F2 Quest/Raid 的 tick 走訪**：`pump` panic 後，走訪會繼續進行（Ruby 會停止），Quest 也會失去待處理的獎勵狀態。
- **F3 不在 `rescued` 範圍內的 panic**：會出現在 logout、unbind、擠線、TERM 的 `exit_logouts`。這些地方影響的範圍和 Ruby 不同：例如 Ruby 會讓整個程序崩潰，Rust 只結束一條連線。
- **F7 Auth 少一條 WARN 日誌。**
- **F8 GlobalChat 的封鎖檢查**：Rust 在收件人迴圈前只檢查一次，Ruby 每個收件人各檢查一次，只有 DB 出錯時才有差別。
- **N2 avatar 名稱為 NULL 時**：Ruby 送出封包時拋錯，Rust 送空字串。

## 確認一致

- **型別流向**：1,448 個型別化參數、320 處 Rust 送出點與 105 處預設值，Float、溢位與負數的編碼都相同。
- **字串編碼副作用**：13 處重複使用已送出字串的地方都不影響封包內容。
- **其他**：第五輪的 B2（Boolean 欄位）已修好；交易一定會關閉；Mutex 不會被 panic 毒化。
