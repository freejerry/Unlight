# 第二十八輪盲審：複查 rust-backend b4f2206（77d3a90..b4f2206）

改動 37 段（matching.rs、game.rs、rule/defs.rs）全部對照 Ruby 審完（100%）。Match 依 ulserver.rb、matchserver.rb、match_controller.rb、match.rb 重建 Ruby 的每連線模型，逐情境比對。

## 結果：4 項複查全部修好，一般遊玩沒有退步，新發現 3 個低嚴重度

### 已修好
- **N25-1**：同一連線從 A 重新登入成 B 後，Rust 現在和 Ruby 一樣保留舊 key A。頻道廣播送到這個連線兩次、訪客加入 A 的房間會開賽、以 A 排入的快速配對會以連線目前的玩家 B 行動，都和 Ruby 相同。
- **N25-2**：Negotiation 處理會更新連線的玩家（協商失敗時更新成沒有玩家），對手離房時使用的是該連線目前的玩家。
- **N23-4**：Game 指令失敗時，會在還持有狀態時同步雙方，不再漏掉對手的角色。
- **N26-1**：`feat_no` 為 NULL 時，`list_events_rb` 在 Ruby 拋 TypeError 的三個呼叫點都會失敗。

### 一致的情境
房間列表、建立、加入、離開、開賽、快速配對、CPU 快速配對、房間中斷線、PushOut；同玩家重登、A→B、A→B→A、只協商就登出的連線。Rust 的兩份線上清單（`conns` 正 key 與 `OnlineList`）在相同時間點變動。

### 新發現（低）
- **N28-1（已確認，N25-2 留下的最後一塊）**：`me()`（matching.rs:834）在連線沒有玩家時退回用 key。連線在重新協商失敗後，或重登成 B 再登出後，會留著舊 key 但沒有玩家。
  - Ruby：快速配對處理該筆時拋錯或加入失敗（每 5 秒拋一次，這組配對和佇列後面的都不會被處理）。
  - Rust：以玩家 A 建立或加入房間。活著的對手會和一個已經不在的連線開賽，Rust 還會寫 MatchLog、跑成就檢查、快取 `quickmatch_pair` key。
- **N28-2（已確認）**：連線沒有玩家時，Rust 的 `command()` 直接返回，忽略 CsMatchFinish、CsRoomExit、CsRoomJoin。Ruby 的 CsMatchFinish 仍會讓對手離房，另外兩個仍會清掉連線的房間。觸發方式：同一次讀取中先送未知 id 的 Negotiation，再送 CsMatchFinish（09-match-game.md #6 的變體）。
- **N28-3（可能，時序）**：`negotiation_nil` 只在 `try_lock` 成功時才清掉玩家；若另一條連線正在處理 `Control::Send` 而持有鎖，N25-2(a) 的差異會回來。

### 未計入
- 沒有正 key 時 `leave` 失敗，Rust 丟掉連線狀態（舊版也是如此）。
- 孤兒連線項目不會釋放，只多佔記憶體。
- Logout、PushOut、unbind、panic 路徑上 N23-4 的同步仍沒有保證，但找不到實際能走到 finish 處理的情況。

### 仍未修（之前留下的）
N21-3（SIGINT 競態）、狀態 F3（Game 的 current_avatar）、N20-1（cs_debug_code）、unlight-admin 不執行技能檢查，以及第二十七輪的 R27C-1、R27D-1 等。

報告：recheck.md。
