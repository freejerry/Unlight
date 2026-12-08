# 第二十九輪盲審：複查 rust-backend 63cad72（b4f2206..63cad72）

改動 15 個檔案、162 行，我自己逐段對照 Ruby（EventMachine 1.2.7 的 RunOnce／_RunTimers 與各伺服器的 EM::PeriodicTimer）審完。

## 結果：第二十七輪 3 項修好，沒有高、中嚴重度，新發現 2 個低（只影響時序）

### 已修好
- **R27C-1**：別人擊倒渦頭目時，載入的發現者現在設 `no_event = true`（raid.rs:977），紀錄 943 的獎勵會和 Ruby 一樣寫成 ACHI_SUCC 通知。
- **R27D-1**：新增 `net::Timer` 與全域到期表 `DUE`。連線讀取在取得 reactor 後，若有計時器到期就先放手等它跑完，所以到期的計時器先於讀取執行，和 EM 每輪先跑 `_RunTimers` 再讀 socket 一致。所有週期計時器（Auth、Game、GlobalChat 四個、Raid、Watch 兩個、ticks.rs 的對戰／AI 走訪，以及其他服務的 keep-alive）都改用它。
- **R27D-2**：`timer_reactor` 讓期限較早的計時器先拿 reactor（期限相同時依建立順序），對應 EM 依微秒期限排序的 `Timers` multimap。

### 檢查過沒問題
- 計時器任務結束、被丟棄或 panic 時，`Drop` 會把它從 `DUE` 移除並喚醒等待者，不會卡住讀取。
- 讀取端等待時先釋放 reactor，計時器端只在比自己早的計時器到期時讓出，沒有互等。
- 停機中（`STOPPING`）或程序已崩潰時不再等計時器，與「離開 run loop 後計時器不再觸發」一致。

### 新發現（低，只影響時序）
- **N29-1**：Ruby 的 `_RunTimers` 只跑在本輪開頭（`MyCurrentLoopTime`）就到期的計時器，計時器跑的過程中才到期的，要等本輪的讀取處理完才跑；同一輪內多個連線的讀取之間也不會插入計時器。Rust 每次讀取都以當下時間檢查，所以在長的計時器回呼或多個讀取之間新到期的計時器會先跑。例如 Quest／Raid 的 0.3 秒對戰走訪耗時較長時，接著到期的 AI 走訪在 Rust 會排在已經可讀的指令前面，Ruby 則在後面。
- **N29-2**：ticks.rs 的對戰與 AI 走訪共用一個 `Timer`。對戰走訪結束、釋放 reactor 後，AI 計時器要等同一個任務回到迴圈頂端才放進 `DUE`。在多執行緒 runtime 上，另一個執行緒的讀取可能剛好在這個空檔拿到 reactor 而先讀；Ruby 中兩個都已到期的計時器會在同一輪讀取前連續跑完。機率很低。

### 仍未修（之前留下的）
N28-1（沒有玩家的連線以舊 key 參與快速配對）、N28-2（沒有玩家時忽略 CsMatchFinish 等）、N28-3（`negotiation_nil` 的 try_lock）、N21-3、狀態 F3、N20-1、unlight-admin 技能檢查、R27A-1～3、R27D-3、R27D-4。
