# 第二十三輪盲審：複查 rust-backend 3d7b7bf

這一輪複查了 11 個未結項目，並逐段看過全部 42 段改動。完整報告在 `r23/recheck.md`。

## 結果：沒有高、中嚴重度的問題

11 個項目中，3 項已修好、4 項大致修好、4 項仍未修。另外新發現 1 個中低、3 個低嚴重度的問題。

### 已修好（3 項）
- **N21-1（TERM 期間死結）**：已登入的 client 自行斷線後，該連線會先去要 reactor 鎖。TERM 期間伺服器持有這把鎖，所以這條連線會照順序進行 trap 登出，再依序 unbind。結束程序時的 14 種交錯情況都推演過，沒有找到其他會互相等待的路徑。
- **N21-2**：連線 id 與 `LIVE` 的登記改在 accept 之後立刻完成。
- **狀態 F4（GlobalChat）**：清單內容過期或為空時，現在會和 Ruby 一樣拋錯。

### 大致修好（4 項）
- **N21-3**：TERM 與崩潰這兩種情況已修好。SIGINT 下仍有一個競態：先收到 EOF 的連線可能搶到空出來的鎖，比 id 較小的連線更早 unbind。
- **狀態 F3（同一條 socket 上第二次登入）**：Game 現在會保留原本的 avatar 與 duel，每份重複登記的 listener 也各送一次事件，和 Ruby 相同。
  - 仍有差異：開始配對時的牌組、名稱與 AP，AP 處罰，以及勝者名稱，Ruby 都讀 `@player.current_avatar`（也就是 B 的 avatar），Rust 用的是 A 的。
  - Match 部分沒有改動。
- **N20-1**：Quest 與 Watch 改用 `no_set` 追蹤，在 Ruby 存取 `entrants[nil]` 的地方會拋錯。殘留兩點：
  - 見下方 N23-1。
  - Quest 的 `cs_debug_code` 只有管理員能用，Ruby 在這裡會拋錯，Rust 仍會直接操作 entrants 0 與 1。
- **N20-2**：以下路徑現在都會同步 avatar：
  - Quest 與 Raid 的 tick
  - Game 的 tick，雙方都會
  - Game 的 `after_error`，包括對手
  - 新增的 RaidData `after_error`

  殘留部分見下方 N23-4。

### 新發現
- **N23-1（中低）**：Quest 與 Watch 的 `Service::logout` 遇到新加的 `@no` 為 nil 的錯誤時，只記錄、不往外拋。
  - Ruby 在 ErrorMAX 的登出中拋錯時，會離開 `EM.run`，整個程序結束；在 trap 中拋錯時，會中止整個登出迴圈。
  - Rust 伺服器會繼續運作，trap 也會繼續登出其餘玩家。
  - Raid 與 Game 在同樣情況下已經會呼叫 `reactor_crash`。
- **N23-2（低）**：ErrorMAX 或 trap 期間，`Service::logout` 內的 panic 沒有被接住。那條連線的 task 直接結束、不執行 unbind，trap 照樣繼續。Ruby 在這種情況下會中止 trap，那條連線仍會在 teardown 時 unbind。
- **N23-3（低）**：SIGINT 之後，以及 TERM 的 trap 完成之後，計時器在 teardown 的 unbind 之間仍持續執行，對戰可能繼續推進甚至結算並寫入獎勵。Ruby 進入 teardown 後，所有計時器都已停止。
- **N23-4（低）**：Game 的 `after_error` 在讀取這一側的 duel 與對手時，結算 handler 已經把它們清掉了。如果下指令的是 side 0，而 side 1 的結算 handler 拋錯，side 1 的 avatar 就不會被同步。

### 仍未修（4 項）
- 封包 F2、F3
- r19-A F7
- N22-1
