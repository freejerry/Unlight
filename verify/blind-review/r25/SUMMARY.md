# 第二十五輪盲審：複查 rust-backend cbdb7d6

這一輪逐段審查了全部 40 段改動，並複查 11 個未結項目：3 項已修好、1 項有變化、7 項仍未修。完整報告在 `r25/recheck.md`。

## 結果：沒有高、中嚴重度。新發現 2 個低嚴重度。

### 從 EventMachine 1.2.7 原始碼重新推導的行為
- 計時器只會在 `RunOnce` 裡執行。
- 一旦離開 `run_machine`（無論是例外、`exit` 或 Interrupt），`release_machine` 就依索引順序 unbind 所有連線，期間不會再觸發任何計時器。
- ErrorMAX 或 trap 裡的登出拋錯時，會離開 `EM.run`。trap 停在拋錯的那一項，不會記錄 `[ShutDown!]`。接著 teardown 會 unbind 所有連線，包括拋錯的那一條，然後程序以非零狀態結束。
- Rust 在 TERM、SIGINT、崩潰、ErrorMAX 四種結束路徑下都已和上述一致，只剩 SIGINT 的競態（N21-3）。這次沒有發現新的死結，也沒有漏掉 unbind。

### 已修好
- **N23-1**：Quest 與 Watch 的登出遇到 `@no` 為 nil 的錯誤時，會和 Ruby 一樣讓程序崩潰。
- **N23-2**：新增的 `logout_rescued` 會接住登出時的錯誤與 panic，這條連線之後仍會依序 unbind。
- **N23-3**：一偵測到停止就設定 `STOPPING`，`reactor()` 會停住所有計時器。18 個計時器迴圈都確認過會經過 `reactor()`。

### 仍未修
- **N23-4**：新的 `touched` 清單修好了 tick 路徑，指令路徑還沒修好。
  - 指令執行時，`pump` 會送 `Control::Send` 給對手 D。
  - D 的 `run_control` 接著呼叫 `after()`，`after()` 會先搶到鎖並清空 `touched`。
  - 等到 C 的 `after_error` 執行時，D 已經不在清單裡，所以 D 仍不會被同步。
- **N21-3（SIGINT）**：仍是競態。不只 EOF，資料讀取也會受影響，搶到鎖的指令會在停止之後才執行。
- **其他**：N20-1 的 `cs_debug_code`、N24-1、N24-2、N24-3、`unlight-admin` 的技能資料檢查。

### 有變化：狀態 F3
Game 的部分仍未修。Match 的部分重寫了，但帶來一個退步與一個殘留問題，分別是下面的 N25-1 與 N25-2。

### 新發現（低）
- **N25-1（已確認）**：Match 的同一條 socket 以另一個玩家再次登入時，Rust 的 `do_login` 會從 `conns` 移除舊玩家 A 的 key；Ruby 則保留 `@@online_list[A] = self`。影響有三：
  - 頻道廣播只送到這條 socket 一次，Ruby 會送兩次。
  - 其他玩家加入這條 socket 以 A 身分建立的房間時，Rust 回 `ERROR_DUEL_ALREADY_START`，Ruby 會開始比賽。
  - 以 A 身分排隊的快速比賽會被跳過。

  上一版保留了 A 的項目，廣播的部分原本和 Ruby 一致，所以這是這次改動造成的退步。
- **N25-2（可能）**：Match 項目的 `player` 只有在這條 socket 自己下指令時才會更新。其他 socket 的動作影響到它時（例如對手離開），`room_exit` 用的是舊的玩家 id；Ruby 用的是當下的 `@player`，也就是 B，協商失敗時則是 nil。
