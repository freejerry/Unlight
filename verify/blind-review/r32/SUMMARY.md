# 第三十二輪盲審：複查 rust-backend bea462e、4bc915a（86d4fb4..4bc915a）

改動 9 個檔案、228 行，我自己逐段對照 Ruby 審完（net.rs 的計時器／讀取模型、matching.rs、ticks.rs、live_avatar.rs、social.rs、quest.rs）。第三十一輪（資料讀取時機全庫掃描）仍在進行，另外回報。

## 結果：9 項全部修好，沒有發現新差異

### 第二十八輪（Match）
- **N28-1 已修**：沒有 `@player` 的舊 key 參與快速配對時，`create_quickmatch_room` 在 `rand(STAGE_GATE)` 之前拋 `undefined method 'id'`（Ruby 依參數由左到右求值，`@player.id` 先拋）；`cpu_quickmatch_join` 不設定 `@match`、照樣檢查懲罰並送錯誤，再拋 `current_avatar` 錯；`join_quickmatch_room` 不設定 `@match`、不加入房間。三者都和 match_controller.rb:354/375/697 一致。
- **N28-2 已修**：沒有玩家時，`CsRoomJoin` 送 WRONG_ROOM 並清掉 `@match`（match_controller.rb:770）；`CsRoomExit` 只清 `@match`；`CsMatchFinish` 先讓對手執行完整的離房，再清自己（match_controller.rb:816），和 Ruby 一致。
- **N28-3 已修**：`negotiation_nil_shared` 改成等待鎖，不再用 `try_lock`。

### 第二十九輪（計時器時序）
- **N29-1 已修**：新增 EM 的「回合」模型（`EM_TURN`：回合開始時間與輪詢時間，`READS`：等待中的讀取）。只有在回合開始時就到期的計時器會在本輪讀取前執行；之後才到期的，要等本輪輪詢到的讀取處理完、下一輪才跑。這對應 EventMachine 的 `_RunTimers` 以 `MyCurrentLoopTime` 判斷，再 epoll 讀取。
- **N29-2 已修**：ticks.rs 改成對戰與 AI 各一個計時器，兩個一直都在到期表中，一個走訪結束時另一個若已到期，會在讀取前接著跑。期限相同時對戰先跑（建立順序較早），和選擇 `next_duel <= next_ai` 一致。
- 我檢查了互等與餓死：讀取等待時不持有任何鎖；計時器任務結束或被丟棄時會離開到期表；停機或程序崩潰時不再等待；回呼結束後才重新排下一次期限，所以和 EM::PeriodicTimer 一樣不會連續佔住。

### 第三十輪
- **B30-1 已修**：`decks_num` 不再 refresh，只數快取的牌組（avatar.rb:613）。
- **B30-2 已修**：牌組改名比較改成 Ruby 的編碼規則：純 ASCII 名稱照常比較；非 ASCII 名稱只有快取值也是之前封包寫入的二進位字串時才算相同。重新載入的牌組回到 UTF-8，與 Sequel 一致。
- **B30-3 已修**：找不到槽位庫存時先拋 `wrong card inventory id`，不再載入槽位快照（avatar.rb:1378 的 `a &&` 短路）。
- **N30A-1 已修**：任務對戰 `is_get_bp` 改為 false。Ruby 傳 0，而所有讀取點都是 `== 1` 或 `!= 0`，所以 false 才是對的。
- **C30-1、C30-2 已修**：好友 `state` 為 NULL 時視為登入中；`friend?(nil)` 會比對到另一端為 NULL 的連結（Match 房間好友檢查、配對紀錄、任務贈送三處）。

### 仍未修（之前留下的）
N21-3、狀態 F3、N20-1、unlight-admin 技能檢查、R27A-1、R27D-3。
