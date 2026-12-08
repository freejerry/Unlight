# 第四十輪盲審：全部處理器的封包送出順序（rust-backend 49999b8）

主題：Ruby 的每個 `sc_*` 呼叫立刻寫到連線，依程式順序；模型事件、對戰引擎 hook、對其他連線的呼叫也一樣。Rust 有多個佇列（角色事件佇列、對戰世界佇列、`Out` 批次、`ctx.send` 直接寫入、送給其他連線的 Control 訊息、成就引擎佇列），兩個送往同一客戶端的封包若來自不同佇列，就可能換順序。

涵蓋：對戰伺服器（Game、Quest、Raid、Watch）約 60 條處理路徑、456 個方法；其他伺服器（Auth、Lobby、Data、Match、Chat、GlobalChat、RaidChat、RaidData、RaidRank）147 個處理器與路徑。

## 結果：沒有新的高、中嚴重度；新發現 2 個低（都需要改過的客戶端或重新協商），1 個目前到不了

### 低
- **R40-1（Match）**：Match 的 `deliver`（matching.rs:645-659）把所有回覆（包括給送出指令的連線自己的）放進該連線的控制佇列，整個讀取回合（一個資料塊中的所有指令，最多 10 次讀取，net.rs:1104-1135）結束後才清空。三條路徑卻直接寫 socket：`cs_achievement_clear_check`（經 `flush`，matching.rs:1927-1940）、`Negotiation`（`nego_cert`）、`Login`（`login_cert`、`sc_channel_join_success`）。
  - 觸發：同一次 TCP 讀取中先 `cs_request_match_list_info`（或 `cs_room_exit`、`cs_create_room` 等），再 `cs_achievement_clear_check` 且達成紀錄。Ruby 先送 `sc_matching_info`，再送 `sc_achievement_clear`、`sc_update_achievement_info`；Rust 成就封包先送。
  - 官方客戶端不會在 Match 送 `cs_achievement_clear_check`（MatchView.as:425 已註解掉），只有改過的客戶端或在連線中重新協商才會看到。
  - 建議：這幾條直接寫入也走 `deliver`，像 `CsKeepAlive`（matching.rs:1915）那樣。
- **R40-2（Game）**：已登入客戶端自己的回覆排在連線內部佇列（game.rs:259-275），Negotiation 與 Login 的回覆卻直接寫入（game.rs:1568、1589、1637）。同一個 TCP 封包中先 `cs_keep_alive`（或任何會送封包的指令）再 `Negotiation` 或第二次 `Login`：Ruby 先送 `sc_keep_alive` 再送 `nego_cert`，Rust 相反；而且排隊的封包會用重新協商後的金鑰加密。Quest、Raid、Watch 都直接寫，只有 Game 有這個問題。

### 目前到不了
- **C40-1（Game）**：對戰結束時，結束標記之後的引擎封包，Rust 在獎勵遊戲封包之前送出（game.rs:583-591），Ruby 在之後；Quest、Raid 是 Ruby 的順序。主對戰鏈結束後沒有任何事件會暫停，所以這份清單一定是空的。日後若加入會暫停的事件才會有差異。

### 仍開著
- R38-1（中）：獎勵遊戲使用骰子道具時 `sc_use_item` 先於獎勵封包（game.rs:1339-1374、quest.rs:828-850，未改）。

### 確認一致
- Lobby：33 個事件監聽都進同一個佇列，在每次回覆前與出錯時清空；登入獎勵、建角、購買（取得道具 → 使用硬幣 → 寶石）、交換、合成、抽獎、複製、零件裝卸、序號都和 Ruby 同序。
- Data：`do_login` 依序送補償事件、卡片檢查事件、`sc_avatar_info`、`sc_achievement_info`。
- RaidData：渦庫存重送、道具與成就事件同序。
- Match 房間廣播：建房、一般與 CPU 加入、離房連鎖（先對手後自己）、快速配對計時器、登出與計時器的 unbind 都保持每個客戶端的 Ruby 順序。
- Auth、Chat、GlobalChat、RaidChat、RaidRank：PushOut、對戰聊天（對象 → 自己 → 對戰頻道）、求救廣播、keep-alive 都一致。
- Game：開賽（玩家、CPU、對手離線）、對戰指令與計時、結束（雙方成就封包、獎勵遊戲開始）、所有獎勵指令（含取消時的道具、槽位卡、成就封包）、keep-alive 與連線檢查計時器、兩種登出懲罰、登入 PushOut。
- Quest：所有地圖與任務指令、有無獎勵遊戲的對戰結束（含格子通關、任務完成、對話）。
- Raid：頭目對戰開始、十個階段處理覆寫、傷害紀錄處理中 `sc_raid_score_update` 在成就封包之前、增益與狂暴、結束、通知與庫存指令。
- Watch：開始、取消、結束、計時重播批次。

### 未涵蓋
個別模型方法內部的事件順序（set_exp、get_item、巢狀成就檢查）只抽查，之前的輪次已逐行比對。約 300 個單一封包的對戰與觀戰事件處理器以共用佇列程式一起檢查，未逐一看。

報告：A-duel-servers.md、B-other-servers.md。
