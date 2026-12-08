# 第 49 輪盲審摘要（c13df93：實跑確認 socket 讀取時機）

## 結論
A48-1 實跑確認（低）；A48-2 機制確認，但無法端到端實測（推定，低）。

## 做法
- 從快取 .gem 編出 eventmachine 1.2.7 原生擴充；未改動的 Ruby ChatServer（埠 22003）與 Rust `--service chat` release 版（22013）並跑；SQLite 由 Ruby 模型自己的 create_table 建 72 張表（未用 fixtures）。AuthServer 因缺 gmp gem 無法啟動，改用 Chat。
- 探測：`cs_keep_alive` 框架 `00 02 00 03 0a`，TCP_NODELAY，在第 2 位元組後切開分兩次寫。

## 程式碼
- 兩邊都不緩衝半個框架：Ruby `ulserver.rb` data2command（124 行）與 Rust `frame.rs:78` 都丟掉不完整的尾段，下一塊從第 0 位元組當新標頭解析（`ClientFrameDecoder` 會緩衝但 net.rs 沒用）。
- Rust 在 net.rs:1122 的 select! 先讀，1130-1138 才等 REACTOR 鎖；期間到達的位元組在 1166-1176 另讀成一塊分開處理。EM 則在 reactor 輪到時才讀，兩段可能已都在核心緩衝。

## A48-1 結果（回覆數／試驗數）
| 狀況 | 間隔 | Ruby | Rust |
|---|---|---|---|
| 閒置 | 0 ms | 20/20 | 20/20 |
| 閒置 | 1、10、100 ms | 0/20 | 0/20 |
| 飽和（Ruby 忙約 500 ms、Rust 約 12 ms） | 1、10、100 ms | 20/20 | 0/20 |
| 相當負載（Ruby 約 21 ms、Rust 約 29 ms） | 1 ms | 17–26/30 | 0/30 |
| 同上 | 5 ms | 22/30 | 0/30 |
| 同上 | 10 ms | 9–28/30 | 0/30 |
| 同上 | 20 ms | 11/30 | 0/10 |
| 同上 | 50 ms | 1/30 | 0/10 |
- 三個 keep-alive 一次寫、切在第二個中間、間隔 5 ms：負載下 Ruby 17/20 三個全回，Rust 20/20 只回 1 個（錯位尾段吞掉後面完整框架）。
- 構造尾段解析成命令 0xFFFF：負載下 Ruby 9/10 全回且保持連線，Rust 10/10 經 ErrorMAX 登出斷線；閒置時兩邊同樣斷線。
- 可達性：改造客戶端容易；正常客戶端需一次寫入被拆成相隔數毫秒的兩段（如超過 MSS 約 1.4 KB 的框架），Unlight 框架通常遠小於此。

## A48-2
Linux 同一次讀取先給資料、再 ECONNRESET、再 0；EM 1.2.7（em.cpp:572）每輪先計時器、再讀、再 unbind，所以 unbind 在下一輪計時器前。Rust 錯誤結束讀取迴圈後在 net.rs:1207 取鎖、無輪次檢查，計時器或其他讀取可能先跑。Chat 無可觀察的計時器、加密登入的 Game/Raid 在此環境不易建立，未端到端實測。

## 附註
洪泛下 Rust 兩次因記憶體不足被殺；兩邊每連線輸出佇列都無上限，不算差異。腳本在 scratchpad/r49a（split.py、lat.py、craft.py、rst.py）。
