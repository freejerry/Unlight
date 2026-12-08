# 第 48 輪盲審摘要（c13df93：慢速連線新角度＋複查 7de99c1、c13df93）

## 結論
- R46-B1 已修（Match，以及 Game、Watch、Auth/Lobby/Data 推出後、同 socket 重登、TERM 等同機制的變體）。
- N47-2 夏令時空隙已修；N47-6 memcached 上限、N47-5 無法解析時間皆部分修正。
- 新增或仍存在：0 高、0 中、9 低（多數只有手改資料或極端時機）。

## 慢速／停滯／半關閉連線（A-slowpeer.md，依 EM 1.2.7 原始碼推論，未實跑）
- c13df93 寫出端改為非阻塞，連線消失時 `gone.notify_one()` 讓 writer 在第一次會阻塞時丟棄剩餘輸出，與 EM 釋放頁面相同；任何停滯的對端都不再拖住其他連線或計時器。推出／CheckSec 到停滯對端、廣播含停滯成員、寫入錯誤、資料後半關閉、半個框架後停住等兩邊一致。
- **A48-1（低，推定）**：Rust 一有資料就讀，EM 等 reactor 輪到才讀；負載下被拆成多個 TCP 段的指令，兩邊切分不同，可能 Ruby 整段解析、Rust 丟掉並把剩餘當成亂碼指令。
- **A48-2（低，推定）**：資料與 RST 同一次讀到時 EM 同一輪 unbind，Rust 可能先跑一個計時器（如對戰步進）再處理斷線懲罰。

## 複查（D-recheck.md，以 c13df93 實際程式碼建測試，對 Ruby 2.7.8＋Sequel 4.49＋constants.rb 修補、Dalli 2.0.5＋memcached 1.6.24）
- N47-2：四個夏令時區每次轉換前後 ±90 分鐘每一秒、1970–2037 每次轉換每分鐘，約 75 萬字串，另 7 個不規則時區，全部一致（除 R48D-4 的字尾問題）。
- memcached 實際上限：48＋(鍵長+1)＋4＋(Marshal 大小+2)＋8 ≤ 1,048,576；鍵長 9/30/108/250 實測吻合，Rust `set_sized` 拒收點相同。
- **R48D-1**：Raid 排名 `all` 項只做 Dalli 1 MiB 檢查，未套 memcached 實際上限；落在約 1,048,488～1,048,576 時 Ruby 拋 Response error 3、Rust 存入。
- **R48D-2**：memcached 拒收過大項時會刪掉該鍵舊值，Ruby 之後讀到 nil；Rust 在送出前就拒絕，舊值保留（觀戰指令清單、Raid 留言快取）。
- **R48D-3**：Ruby 讀得懂的字串現在讓 Rust 整列載入失敗（720 筆清單中 81 筆，如 `2026-02-29`、`24:00:00`、`20261205`、RFC 2822、小寫 utc、`+9`、AM/PM）；例如 players.login_at 是這種值時 Rust 無法登入。EST/PST/BST 讀值仍不同。
- **R48D-4**：Ruby 拒絕的部分字串 Rust 仍讀（日期欄內空白、缺分隔、第一個 `T` 當分隔、兩位數年份、開頭 `/`）；字尾 `Z` 的單字 Rust 失敗、Ruby 當本地時間。
- **R48D-5**：Ruby 對 `SELECT *` 載入的每個時間欄都檢查，Rust 只檢查有標註的欄；`model_cache::to_row` 完全不檢查，updated_at、use_at、match_logs 時間等未檢查。
- **R48D-6**：整數／浮點存值的邊界（1582 年前儒略曆、早期帶秒偏移、年份超過 ±262,143、寫回格式）。
- **R48D-7**：`raid_all_damage_check` 現在檢查該 avatar 所有 profound_logs 列的時間；Ruby 在 SQL 篩選只轉換一列彙總，壞的舊紀錄 Ruby 不受影響、Rust 載入失敗。
