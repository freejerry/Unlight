# 對戰命令的佇列格數

Flash 的對戰畫面一次只處理一筆伺服器命令。`Server.commandPush` 把每筆回覆排進佇列，`QuestView`／`GameView`／`RaidView` 的 `eventWait` 每輪以 `commandShift` 取一筆，再 join 一個裝著該命令 view sequence 的 `SerialExecutor`。libspark 的 Thread 每個舞台畫格走一步，結束（finalize）還要一格，新啟動的子 Thread 下一格才開始執行。所以同時收到的命令在畫面上永遠逐筆出現，間隔取決於命令的處理方式。 [佇列](../../../app/client/src/view/QuestView.as#L906) · [單筆取出](../../../app/client/src/net/server/Server.as#L180) · [Thread 執行](../../../app/client/lib/org/libspark/thread/Thread.as#L1006)

下表依 2026-12-09 的盤點（`QuestServer` 全部 100 種 `commandPush` 目標，追到 `Duel`／`Entrant` 發出的事件與各畫面的處理函式）。

| 處理方式 | 下一筆命令的間隔 | 命令 | 新版 |
| --- | --- | --- | --- |
| 直接改畫面（不排 view sequence） | 2 格 | 狀態增減與更新（`buffOn/Off/OffAll/Update`、`buffCharaOn`）、技能可用（`featOn/Off/Sealed`）、技能替換（`featChange`）、技能條件（`updateFeatCondition`）、被動標籤（`on/offPassive`）、卡片鎖定（`cardLock`、`clearCardLocks`）、卡值改寫（`plUpdateCardValue`）、場地狀態（`setFieldStatus`）、玩偶（`stuffedToysSet`）、限制（`constraint`）、對手手牌翻面（`cardRotate`）、戰鬥紀錄行，以及只改資料的階段、距離、回合、攻防點數命令 | 狀態、場上事件（場地狀態、玩偶）、加成訊息、紀錄行、技能可用、技能替換與技能條件都經 `createCommandPacer` 每筆隔 2 格。各畫面分開套用，但都帶 session 記下的收件序號 `commandOrder`，共用同一條佇列：序號較小、還在等的命令先出，兩筆之間沒有畫面變化的命令也各算 2 格。 |
| `addNoWaitViewSequence`（`ClousureThread` 啟動效果） | 4 格 | 陷阱發動與更新（`trapAction/Update`）、迷霧（`inTheFog`、`on/offLostInTheFog`）、隱藏距離（`setHideDistance`）、變身與還原（`StandChara.playerTransformHandler`；貓化從否變是時也走這裡） | 陷阱、迷霧、隱藏距離、變身、還原與貓化都佔 4 格（陷阱 890205b7，其餘本次）。 |
| `addViewSequence`，等動畫完成 | 動畫長度加上 Thread 步數 | 技能特寫（命令後 7 格掛上，連續兩筆相隔 9 格）、被動特寫（7 格）、發牌與補牌、掃牌與棄牌、扣血與回血（`HP.as` 含 `SleepThread`）、加成訊息、換角、結算 | 技能與被動特寫照步數（0227c932、d1e413b1、2c6f5b37）；其餘由各自的動畫佇列串接，已逐段用 Flash 佇列紀錄對照。 |

扣血與回血同時排入 `StandChara` 的 no-wait 受擊效果和 `HP.as` 的 view sequence，下一筆命令等 `HP.as` 的血條與 `SleepThread` 完成，所以受擊效果不另佔格數。

抽牌階段的被動標籤 `SC115/116` 原本每筆只等兩個瀏覽器畫格（約 33 ms），改為兩個舞台畫格（`drawBadgeFrame`）。

卡片鎖定與卡值改寫每張一筆命令（卡值雙方各一筆）。新版依 session 記下的命令順序 `commandOrder` 逐張套用，並與狀態、技能名稱等共用同一條佇列；解鎖是一筆命令，全部同時。原版 Ruby `--duel-events '1:lock=3;2:unlock,value=6:9'` 實跑：三張鎖定相隔約 48 ms（2 格），兩張改寫相隔約 196 ms（中間夾雙方共 4 筆命令，8 格）。

技能替換（SC109）與技能條件（SC120）也照收件時的回合與階段排隊。移動階段開始那批命令裡的替換，要等新版演完抽牌、出現移動按鈕後才逐筆換上，與 Flash 先跑完 SC43–46 的 view sequence 一致。同一格連換兩次（例如吸取技能先換成棺木再換回）也逐筆顯示。

原版 Ruby 實跑（2026-12-09，`capture_quest_buffs.py --roster 635 --map 1 --meek --host-trace`）：
- `--duel-events '1:drain=1/0,drain=1/1,drain=1/2'`：五筆 SC109 從移動按鈕出現那一刻開始，相隔 45、56、53、53 ms（2 格約 49 ms）。改之前五筆在收到時同一刻全部換上。
- `--duel-events '1:ease=0/369,ease=0/370,ease=0/368'`：兩筆 SC120 的卡背條件在移動按鈕出現後依序變更，相隔 47 ms。改之前在收到時（抽牌演出前約 3.5 秒）就變了。
- `--roster 721 --duel-events '1:toys=3,buff=1/1/3,toys=1'`：命令順序是玩偶、玩偶（對手）、狀態、SC36、狀態、SC36、玩偶、玩偶。新版依序在 0、107、206、305 ms 顯示（Flash 為 0、98、196、294 ms）。共用佇列之前，狀態會比玩偶先出。

原版 Ruby 實跑 `--roster 721 --duel-events '1:buff=1/1/3,lock=2,passive=0/33/1'`：命令依序是狀態、SC36、狀態、SC36、鎖定、鎖定、被動。新版依序在 0、100、200、250、299 ms 顯示（Flash 0、98、196、245、294 ms）。

限制（`constraint`）與抽牌以外的被動標籤（SC115/116）也照收件時的回合與階段排進同一條佇列：限制等到移動按鈕出現後，依它在批次中的位置晚 2 格的倍數才換成封住的影格。

`duel-event-probe.rb` 新增 `constraint=WHO/FLAG` 與 `passive=WHO/NO/0|1`。原版 Ruby 實跑 `--roster 721 --duel-events '1:passive=0/33/1,constraint=0/1,passive=0/33/0,constraint=0/5,passive=0/33/1'`：命令依序是 SC115、SC76、SC116、SC76、SC115。新版在移動按鈕出現後依序變更，相隔 49、49、50、50 ms；改之前五筆都在收到時（抽牌演出前約 3.5 秒）套上。

交換中途到達的狀態（帶 `exchangeKey`）由交換自己的佇列放出，不擋其他畫面的命令。佇列等一筆命令最多 8 秒，以免某個畫面沒放出命令時整條卡住。


## view sequence 內的 Thread 步數

同一筆命令排進 view sequence 的多個 Thread 依序執行時，前一個結束後還要經過 finalize 與父 Thread 接續，下一個才開始。依 libspark 的步數規則（新啟動的子 Thread 下一格才執行、finalize 多一格、父 Thread 在子 Thread finalize 那格接續），`SerialExecutor` 內相鄰兩個 Thread 之間是 2 格，每多包一層 `ParallelExecutor`／`SerialExecutor`，開始與結束各再多 1 格。新版依此在下列演出補上空檔（`stage-clock.js` 的 `STEP_FRAMES`、`sequenceSleep`）：

| 演出 | Flash 結構 | 新版空檔 |
| --- | --- | --- |
| 扣血、回血、HP 改變（`HP.as`） | 紀錄行 `ClousureThread` → `HPGauge` 0.1 秒 tween → `HPPoint` `ClousureThread` →（扣血與改變另有）`SleepThread(1000)` | 紀錄行到血條、血條到數字、數字到停頓、停頓到下一段各 2 格 |
| 擲骰（`DuelTable.battlePlayerResultHandler`） | `pExec(DiceManager pExec(淡入, 各顆骰子))` → `SleepThread(500)` → `pExec2(隱藏、結果)` | 命令後 4 格開始滾，滾完 4 格才開始停頓，停頓後 4 格才淡出與顯示結果 |
| 收桌（`DuelTable.sweepAll*`） | 兩段 `getWipeAllTableCardsThread`（Parallel → Serial → Parallel → tween） | 玩家側最後一張完成後，對手側 10 格才飛出；玩家側無牌時 2 格 |
| 移動箭頭（`MoveArrow.updateHandler`） | 揭牌 `pExec` → 己方箭頭 `addNoWaitViewSequence` → 對手箭頭 `addNoWaitViewSequence` → `SleepThread(800)` →（異號）抵銷 tween → `SleepThread(800)` → 收起 tween → 收桌 | 揭牌後己方箭頭 3 格、對手 5 格才開始淡入，停頓從第 6 格算起；抵銷、第二段停頓、收起之間各 2 格；收起後 6 格（沒有箭頭時揭牌後 7 格）己方收桌的牌才飛出 |
