# 第二十輪盲審：複查 rust-backend 5a9a27b（第十八輪的修正）

完整報告在 `r20/recheck.md`。這次改動共 24 段，全部逐段審查過。另外重新核對了第 18、19 輪的 23 個項目：6 項已修好、2 項部分修好、15 項仍未修。

## 結果：沒有高、中嚴重度；新發現 1 個中低、1 個低

### 已修好（6 項）
- **N18-1 十六進位 `to_f` 的底線處理**：用 Ruby 2.7.8 實測 1,200,044 個案例，全部一致。
- **N18-2 Match 天梯計時器 panic 後停止**：計時器現在包在 `rescued` 裡，panic 只會記錄錯誤，計時器繼續跑。
- **N18-3 對戰開始拋錯時跳過 pump**：Game、Quest、Raid 現在都會先把封包送出，再重新拋錯。
- **E2 Quest 太晚存入 duel**：改成在 `do_determine_session` 之前存入，和 Ruby 一致。
- **E3 Data 太早標記事件已登記**：時機已修正。
- **封包 F1 牌組改名含 NUL 位元組**：已加上 `sql_literal_check`，資料庫會保留舊名。

### 部分修好（2 項）
- **E1 avatar 狀態不同步**：新增的 `after_error` 會在指令或控制訊息回傳錯誤時同步 avatar。第十八輪的 client 觸發方式已經修好，同步也不會把 Ruby 會保留的值改回去。沒有涵蓋到的路徑見 N20-2。
- **E4 Watch**：`cs_watch_cancel` 的回應已和 Ruby 一致，殘留部分見 N20-1。

### 新發現
- **N20-2（中低）**：以下路徑不會經過 `after_error`。如果在對戰結算中發放寶石或紀錄之後又拋錯，avatar 的狀態會停在舊值。
  - Quest 與 Raid 的 DuelTick／AiTick（`control()` 內部只記錄錯誤，然後回傳 Ok）
  - Game 的對戰 tick（結算雙方時，沒有對應的連線）
  - Game 的 `after_error` 只同步呼叫者自己，不會同步對手
  - RaidData 完全沒有 `after_error`

  觸發條件是對戰結算時資料造成拋錯。以 Quest 為例，之後的 `cs_avatar_update_check` 會多送出 Ruby 不會送的寶石／經驗更新。
- **N20-1（低）**：Ruby 的 `@no` 只在 `set_duel_handler` 裡設定。如果第一場對戰或觀戰在 `MultiDuel.new` 之後失敗，`@no` 會一直是 nil，之後存取 `@duel.entrants[@no]` 就會拋 TypeError：
  - Watch：下一次 `cs_watch_start` 會拋錯。
  - Quest：`do_logout` 會在送出 ERROR_GAME_QUIT 之前拋錯。

  Rust 則把這一側當成 0，照常執行。

### 仍未修（15 項）
這次改動都沒有碰到以下項目：
- 封包 F2、F3
- 狀態生命週期 F1–F4，包括結束程序時的登出順序
- 第十九輪存檔檢查的邊緣情況 F1–F7
- B19-1、B19-2
