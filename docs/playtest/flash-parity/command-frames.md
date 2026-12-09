# 對戰命令的佇列格數

Flash 的對戰畫面一次只處理一筆伺服器命令。`Server.commandPush` 把每筆回覆排進佇列，`QuestView`／`GameView`／`RaidView` 的 `eventWait` 每輪以 `commandShift` 取一筆，再 join 一個裝著該命令 view sequence 的 `SerialExecutor`。libspark 的 Thread 每個舞台畫格走一步，結束（finalize）還要一格，新啟動的子 Thread 下一格才開始執行。所以同時收到的命令在畫面上永遠逐筆出現，間隔取決於命令的處理方式。 [佇列](../../../app/client/src/view/QuestView.as#L906) · [單筆取出](../../../app/client/src/net/server/Server.as#L180) · [Thread 執行](../../../app/client/lib/org/libspark/thread/Thread.as#L1006)

下表依 2026-12-09 的盤點（`QuestServer` 全部 100 種 `commandPush` 目標，追到 `Duel`／`Entrant` 發出的事件與各畫面的處理函式）。

| 處理方式 | 下一筆命令的間隔 | 命令 | 新版 |
| --- | --- | --- | --- |
| 直接改畫面（不排 view sequence） | 2 格 | 狀態增減與更新（`buffOn/Off/OffAll/Update`、`buffCharaOn`）、技能可用（`featOn/Off/Sealed`）、技能替換（`featChange`）、技能條件（`updateFeatCondition`）、被動標籤（`on/offPassive`）、卡片鎖定（`cardLock`、`clearCardLocks`）、卡值改寫（`plUpdateCardValue`）、場地狀態（`setFieldStatus`）、玩偶（`stuffedToysSet`）、限制（`constraint`）、對手手牌翻面（`cardRotate`）、戰鬥紀錄行，以及只改資料的階段、距離、回合、攻防點數命令 | 狀態、陷阱以外的場上事件、加成訊息、紀錄行與技能可用都經 `createCommandPacer` 每筆隔 2 格（17cf2dbc、e3cd25eb）。技能可用由 session 的 `feats.readyLog` 依收件順序逐筆亮起或熄滅。其餘直接命令仍依狀態同步一次套上，見下方待辦。 |
| `addNoWaitViewSequence`（`ClousureThread` 啟動效果） | 4 格 | 陷阱發動與更新（`trapAction/Update`）、迷霧（`inTheFog`、`on/offLostInTheFog`）、隱藏距離（`setHideDistance`） | 陷阱 4 格（890205b7）。迷霧與隱藏距離由移動畫面的距離演出負責，同一輪只有一筆。 |
| `addViewSequence`，等動畫完成 | 動畫長度加上 Thread 步數 | 技能特寫（命令後 7 格掛上，連續兩筆相隔 9 格）、被動特寫（7 格）、發牌與補牌、掃牌與棄牌、扣血與回血（`HP.as` 含 `SleepThread`）、加成訊息、換角、變身、結算 | 技能與被動特寫照步數（0227c932、d1e413b1、2c6f5b37）；其餘由各自的動畫佇列串接，已逐段用 Flash 佇列紀錄對照。 |

扣血與回血同時排入 `StandChara` 的 no-wait 受擊效果和 `HP.as` 的 view sequence，下一筆命令等 `HP.as` 的血條與 `SleepThread` 完成，所以受擊效果不另佔格數。

抽牌階段的被動標籤 `SC115/116` 原本每筆只等兩個瀏覽器畫格（約 33 ms），改為兩個舞台畫格（`drawBadgeFrame`）。

卡片鎖定與卡值改寫每張一筆命令（卡值雙方各一筆）。新版依 session 記下的命令順序 `commandOrder` 逐張套用，與第一張相差幾筆就晚幾個 2 格；解鎖是一筆命令，全部同時。原版 Ruby `--duel-events '1:lock=3;2:unlock,value=6:9'` 實跑：三張鎖定相隔約 48 ms（2 格），兩張改寫相隔約 196 ms（中間夾雙方共 4 筆命令，8 格）。

待逐一比照：技能替換、技能條件、抽牌以外的被動標籤、場地狀態、玩偶與限制目前在新版仍隨狀態同步一次套上。這些命令很少在同一批連續出現，若同批出現，新版會比 Flash 早 2 格的倍數。
