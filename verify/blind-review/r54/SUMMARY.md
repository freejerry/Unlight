# 第 54 輪盲審摘要（1122f7f → 89927e1：重驗全部開放項＋共用 memcached）

## 結論
- 16 個開放項：13 已修、N52-1 部分、R52C-3 未修。新增 4 項低（N54-1～4，其中 N54-3、N54-4 為 1122f7f 引入的回歸）。
- R52C-4 已修：Ruby 與 Rust 可共用同一個 memcached；剩 7 項低（多為位元組不同但讀回相等）與舊的 N47-1。

## 開放項重驗（A-recheck.md；容器重啟後以 89927e1 重跑，重啟前部分在 1122f7f）
- 已修：N52-1 同輪測試（Chat YX Rust 49/50、Lobby、Match 60/60）、N52-2、N52-3、N52-4、N52-6、N53-1（失敗重新協商後立即關 TCP，對戰照打完、資料庫一致）、R52E-1/2/3、R52C-5（accept：Ruby 283/300、Rust 284/300）、R52B-1/2/3（3 萬對、17,912 個整數、33 個 TEXT/BLOB 格 0 差）。
- **N52-1 部分**：Rust 依資料到達時間排序，EM 依就緒清單位置；上一輪回報的 socket 會留在清單前面。N52-6 積壓情境中舊連線收到回覆：Ruby 30/30、Rust 24/30。
- **R52C-3 未修**：avatars 欄位改名後，Ruby 送 [1,16,42,52]，Rust 只送 [1]。

## 新增（低；行號為 89927e1 net.rs）
- **N54-1**：佇列超過 10 塊（160 KB）的連線在同一輪再被讀一次，排在其他客戶端讀取與計時器之前（net.rs:922 `next_of_poll` / `me.0 <= p`）；EM 每次最多讀 10 塊就換下一個客戶端。Rust 在 W 的 4,992、5,008 則訊息之後才送 Z 的訊息（2/2）；Ruby 接收緩衝在此環境長不到那麼大，無對照實跑。
- **N54-2**：新接受連線的第一筆資料在接受的那一輪就讀，排在該輪變成就緒的資料之前；EM 要等下一輪。Auth 兩個 socket 用同名送 auth_start：Ruby 舊 socket 贏 24/24，Rust 新 socket 贏 40/40。
- **N54-3（回歸）**：只寫出佇列頁面的事件排在同輪更早到達的讀取之前，pushout 為它排入的頁面被丟。Match 重複登入：Ruby X 收到 `6 9 4 EOF` 10/10，Rust `6 9 EOF` 40/40（收不到 sc_channel_exit_success）；Chat d=1 ms Rust X 只收到 m1 29/40。
- **N54-4（回歸，罕見）**：閒置連線在自己的資料待讀的那一輪被推出時，net.rs:1452-1454 的 select! 可能先選推出訊息，丟掉該指令。Lobby d=1 ms 資料庫套用 Rust 86/90、Ruby 30/30（af8cf5f 時 60/60）。

## 共用 memcached（B-marshal.md；1c234f5，Ruby 與 Rust 用同一個 memcached）
- 46 個模型、1,134 個鍵：Rust 寫出的 Marshal 位元組、旗標、TTL 與 Ruby 完全相同；雙向讀取都得到相等物件、不覆寫。
- Lobby、Data、RaidData、RaidRank、RaidChat、GlobalChat 純 Ruby、純 Rust、雙向混合實跑無交叉讀取錯誤；1 MB 上限兩邊同點拒收。
- 38 組鍵：24 組位元組相同、5 組讀回相等但位元組不同、1 組鍵名不同、8 組只讀程式碼。
- 低項：percent_cash 鍵名（Ruby 由安裝路徑組成，混合部署各自重建）；treasure_list、achi_check_inv 位元組大小不同；watch_duel_command Rust 全寫 UTF-8、共享物件較少，較早到 1 MB；**N47-1 仍在**（duel_ctrl.rs:115 `v as u32`，-1 存成 4294967295，Ruby 觀戰者讀到錯值）；prf buffs `:limit` 時間 Rust 微秒、Ruby 奈秒；Rust 解碼器不支援 `IC:` 並丟掉編碼名與時區偏移（目前無值使用）；非 Dalli 格式的值 Rust 當未命中並覆寫、Ruby 回傳後失敗。
