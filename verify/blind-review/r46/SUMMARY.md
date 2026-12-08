# 第 46 輪盲審摘要（958e7bd，新角度：同一程序內處理器的原子性）

## 結論
新增 0 高、1 中（需改造客戶端，依程式碼判定、未實跑）、0 低。除此之外，Rust 的處理器在程序內與 Ruby EventMachine 一樣是原子執行。

## 執行模型
- Ruby：app/server/src 沒有 defer、next_tick、add_timer、執行緒或 Fiber，每個回呼跑完才換下一個；唯一明確交易是 avatar.rb:2573。
- Rust：多執行緒 tokio，但每次讀取、計時器回呼、unbind 都持有全域 `REACTOR` 互斥鎖（net.rs:512），18 個計時器都查過；處理器內的 await 不會讓其他讀取／計時器插隊。對其他連線的控制訊息在取鎖前由 `settled()`（IN_FLIGHT == 0）等完。三個 SQLite 交易都在同一回呼內開始與提交。
- 約 20 個競態點（Match 搶最後房位、Raid 同一 tick 兩人擊殺頭目、13 服務同玩家同時登入、好友申請交錯、商店、各聊天與觀戰名單）結果與 Ruby 序列執行相同。

## 中
- **R46-B1 單一 Match 連線可凍結整個 Match 程序**：已登入的 Match 連線 unbind 時，`leave` → `deliver` 送 `sc_channel_exit_success` 給自己（matching.rs:2054、665-667、871-881）。這則控制訊息沒人讀，IN_FLIGHT 要等 `run_conn` 結束才歸零，而 `run_conn` 先 `writer.await`（net.rs:1270-1271）等所有輸出寫完。這段期間程序內所有讀取與計時器都卡在 `settled()`。觸發：登入後縮小接收緩衝、要求大量回應不讀、半關閉 socket；對方 OS 持續回應零視窗探測就能無限期卡住。Ruby 的 EM 在使用者空間緩衝、unbind 時直接丟棄，不會卡。正常斷線（RST）或凍結客戶端被逾時計時器踢掉時不會發生。Game（關閉的一方仍在 st.sides 收 send_to，game.rs:401、1177）與 Watch（gone 的觀眾仍收 1 秒更新，watch.rs:1491）可能同樣，但未追到必定送出的訊息。
