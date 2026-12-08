# 第二十七輪盲審：新角度（rust-backend 77d3a90，結論在 b4f2206 上仍成立）

這輪不是複查，而是從四個之前沒有端到端走過的流程重新對照 Ruby：Lobby 商店與抽獎、Raid（渦）生命週期與獎勵、成就判定、定時與週期性工作。

## 結果：沒有高嚴重度，新發現 2 個低偏中、6 個低

### 低偏中
- **R27C-1（成就）：別人擊倒渦頭目時，發現者的紀錄獎勵少了通知。**
  - Ruby（raid_controller.rb:627）：`Avatar[finder_id]` 是另外載入的角色，沒有 `@event`，所以 `achievement_check` 把獎勵寫成 ACHI_SUCC 通知。
  - Rust（raid.rs:975）：`LiveAvatar::load` 的 `no_event` 預設是 false，所以會發出 Clear 事件到一個隨後就被丟掉的佇列，不寫通知。
  - 例：紀錄 943（道具 3/367/1/0）。Ruby 的發現者拿到道具 367 加一則 `1:943,3_367_1_0` 通知；Rust 只拿到道具。紀錄 985 只有可選獎勵，兩邊一樣。
  - 其他對非連線角色做成就檢查的地方（matching.rs、regist.rs、player.rs、live_avatar_quest.rs、global_chat.rs）都設了 `no_event = true`，只有這裡漏了。我已親自在 b4f2206 上確認。
- **R27D-1（定時）：Rust 的計時器沒有優先於已排隊的指令。**
  - Ruby（EventMachine）每一輪先跑所有到期的計時器，才讀 socket。
  - Rust 的對戰與 AI tick 是獨立 task，同一時間到達的玩家指令可能排在 tick 前面處理。只影響時序，結果不固定。

### 低
- **R27A-1（只差紀錄檔）**：Lobby 事件處理器的紀錄行（`[sc_get_item]`、`[sc_use_coin]` 等）與 `[sc_exchage_result]`、`[sc_copy_card_success]` 沒有寫。封包相同。
- **R27A-2（需要營運資料有誤）**：`cs_avatar_buy_part`、`cs_copy_card`、`cs_request_exchange` 最後一個欄位被截斷時，Ruby 傳 nil、Rust 傳 0（lobby.rs:1032/1055/1093）。只有零件 id 或卡片 id 為 NULL／0 的資料才會讓狀態不同；空的 `cs_copy_card` 會讓紀錄檔印 `id:0` 而不是 `id:`。
- **R27A-3（目前資料到不了）**：大渦稀有度抽選的 `pow` 為負時，Ruby 從表尾取，Rust 用稀有度 1（live_avatar_quest.rs:417）。出貨資料都傳 0。
- **R27D-2**：幾乎同時到期的計時器，Ruby 依微秒期限排序，Rust 順序不固定。
- **R27D-3（只差紀錄檔）**：Match 的 CPU_POP 計時器沒有移植。
- **R27D-4（營運資料）**：`congestion_rate` 用 `div_euclid`，`max` 為負時與 Ruby 的向下取整不同。

### 確認一致
- 商店：價格與硬幣檢查（都是 `<=`）、抽獎亂數順序與次數（空池耗一次 float、一筆的池不耗）、重抽時機、DB 寫入順序、所有錯誤碼與封包順序。購買中成就給的寶石被覆蓋的 Ruby bug 也保留了。
- Raid：生命週期、傷害排名、獎勵分配與結束流程沒有新差異；舊 F1/F3/F8/F11 已修，F4 部分修好。
- 成就：43 種判定全部對過，每種至少走一筆出貨資料（Achievements.csv 共 1,205 筆）；Ruby 70 處 `achievement_check` 呼叫與 6 個週／日／進度入口全部對到 Rust；96 筆目前有效的紀錄在達成時機、進度、獎勵、封包都一致。M8/F3、M9/F1、F2、r11 A4、r11 A2 確認已修。
- 定時：所有 EM 計時器與排程腳本都有對應（見 D-scheduled.md 表 A）。

### 涵蓋率
- 商店與抽獎：78 個 Ruby 方法全看，66 個有移植，12 個是死碼。
- 成就：43/43 種、76/76 個呼叫點。

報告：A-shop-lottery.md、B-raid-rewards.md、C-achievements.md、D-scheduled.md。
