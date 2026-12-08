# 第八輪深審：panic、遞迴、除以零（rust-backend 1990ea3）

**結論：沒有找到會觸發、而 Ruby 在同一處不會拋錯的 panic。**

## Panic 盤點

範圍是計時器、tick、觀戰重播路徑上約 400 個明確的 panic 點，另外還有約 110 處除法、約 100 處以變數為參數的 rand、30 處轉型索引、25 處 remove/insert/slice，以及 10 處遇到 NaN 會 panic 的排序。

- **約 230 處與 Ruby 相同**：Ruby 在同一點也會拋錯，所以只剩例外範圍的差別，也就是第七輪的 F1、F2。其中 40 處逐行比對過，其餘依錯誤訊息的模式分類。
- **所有「not ported yet」分支都觸發不到**：duel_events.json 的 3,042 條規則都有對應的處理分支。
- **觀戰重播（RealDuel）沒有會觸發的 panic**：所以觀戰計時器不會像第七輪 F1 那樣停掉。

## 遞迴深度（P1，低）

- Rust 大約 600–700 層就會堆疊溢位，而且會直接中止整個程序，沒有 unbind，也不會寫入登出紀錄。
- Ruby 大約 1,500–2,000 層才會耗盡。耗盡時拋出的 SystemStackError 雖然逃出所有 rescue，但 reactor 收尾時仍會執行 unbind。
- 這個機制確實有差異，但目前找不到能達到這個深度的路徑：一般對戰約 60–100 層，Ruby 自我遞迴的方法也都只遞迴一層。

## 除以零

所有以變數為除數的地方都與 Ruby 相同。整數除以零兩邊都拋錯；Float 除以零兩邊都得到 Infinity 或 NaN。

## 出貨資料觸發不到的差異

- **P2 `rand(0)`**：Rust 回傳整數 0，Ruby 回傳 Float。
- **P3 Infinity/NaN 轉整數**：FEAT_HELL 與 FEAT_DOOMSDAY 在 Rust 會變成 `i64::MAX` 或 0，Ruby 則拋 FloatDomainError。需要 pow 為 0 才會發生。
- **P4 `transform_of_fire` 的 `unimplemented!`**：只有在 creator 卡是第一位參戰者時才會觸發，而唯一使用它的 CPU 牌組永遠是第二位。
- **P5 i64 溢位**：Rust 在 release 下會回繞，Ruby 會轉成 Bignum。沒有任何遊戲數值接近這個範圍。
