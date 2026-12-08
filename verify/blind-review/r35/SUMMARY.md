# 第三十五輪盲審：Ruby 語意全庫掃描之二（rust-backend 9566c25）

三種語意掃過全部伺服器：走訪與排序順序、SQL 列順序與查詢形狀、真假值與 nil 轉型。每項行為都用 Ruby 2.7.8、Sequel 4.49、sqlite3 實際執行確認。

## 結果：沒有高、中嚴重度，也沒有一般客戶端能觸發的差異；新發現 4 個低，全部需要非出貨的營運資料

### 低（只有營運資料）
- **C35-1**：布林欄位存了 0／1／NULL 以外的值。存 `'t'`、`'true'`、`''`、`'yes'` 時 Sequel 讀成 true，Rust 的 sqlx `Option<bool>` 讀取（duel_load.rs:111-115 的 `event_cards.filler`、渦的 found/defeat）整個查詢失敗（mismatched types）。存 2 時 Sequel 讀成 true，`rule/live.rs` 的 `ec_of` 讀成 false（而 Rust 自己的 sqlx 路徑讀成 true，前後不一致）。出貨資料與兩個匯入工具都只寫 0/1。
- **C35-2（可能）**：`cpu_room_datas.cpu_card_data_no` 或 `rule` 為 NULL。Ruby 的 `cpu_card_data_no != ""` 對整數永遠為真，不會走 101 的備援，nil 照用；nil id 讓 `cpu?` 為真，房間變成 CPU 房，之後在 nil id 失敗。Rust 的 `unwrap_or(0)` 變成玩家對戰房（matching.rs:1510-1514）。
- **C35-3**：`achievements.set_end_type` 為 NULL。Ruby 的 `get_end_at` 執行 `nil.split`，在 `check_new_achievement` 中拋錯；Rust 當成 "0"（achievement.rs:525）。
- **B35-F1（出貨資料到不了）**：渦頭目的 Rage 被動把 `pow` 當成角色傷害排名的 LIMIT（profound_log.rb:141 對 db/profound.rs:1943）。`pow` ≤ 0 時 Sequel 拋錯；Rust 執行 `LIMIT 0`（空結果，Rage 失效）或 `LIMIT -1`（不限）。出貨資料 pow 是 3。

### 確認一致
- **順序**（112 處，100%）：Ruby 2.7.8 在這台 glibc 2.39 上 `sort`／`sort_by` 對相同值保持輸入順序（10、1,000、100,000 筆都測過）；`max_by`／`min_by` 取第一個；Hash 重新指定保留位置、刪除再插入移到最後；`uniq`／`&`／`|` 保留第一次出現的順序；`each` 中刪除會跳過下一個。Rust 在順序看得到的地方都重現：線上清單的位置、Match 房間清單（最新在前、同時清空只留最後一個）、對戰與 AI 走訪的建立順序與跳過、技能中的相同值選擇（含 Ruby 自己的索引比較器）、以有序清單移植的 Hash。另外查了 Rust 41 處 HashMap、BTreeMap、排序、max/min、dedup，沒有洩漏順序。
- **SQL**（64 組，涵蓋 152 處 filter/where/exclude、21 個關聯讀取、約 20 處 `order(:updated_at).last`）：用 Ruby 載入完整程式建出真正的 schema，58 個索引與 Rust 的 `model_migrations.json` 逐位元組相同且都是單欄。21 個關聯讀取的 EXPLAIN QUERY PLAN 都是單欄索引等值查詢或全表掃描，兩者都依 id 順序回傳，所以 Rust 加的 `ORDER BY id` 結果相同。`exclude` 排除 NULL、空陣列 `(1 = 0)`、`[nil, x]`、範圍、`= 1`、LIKE 的 ESCAPE、`limit(0)` 與負 offset 拋錯，Rust 都一致。
- **真假值**（60 組；Ruby 165 處欄位條件、約 330 處變數條件、29 處 `||=`、94 處 `|| 預設`、115 處快取寫入、306 處布林協定欄位）：伺服器全域修改了 `TrueClass#to_i`／`FalseClass#to_i`／`NilClass#to_i`（command.rb:186-203），布林欄位以 `[v.to_i].pack('C')` 送出，Rust 重現（含整數截成一位元組、nil 送 0）。`is_get_bp` 每個讀取點都正確。

### 前提與殘留
- Ruby 的相同值順序依賴 glibc `qsort_r` 走合併排序；換成 musl、BSD 或沒有這條路的 glibc，排名、技能目標、卡片排序的相同值順序都可能改變。
- Ruby 的 sqlite3 gem 連系統 SQLite 3.45.1，Rust 內建 3.46.0；相同形狀的查詢計畫相同。若正式環境跑過 ANALYZE，好友連結的 OR 查詢可能換計畫，而 Rust 那裡用 `server_type IS ?`、Ruby 用 `= n`。
- `part.power`、`deck_cost` 為 NULL 時 Ruby 拋錯、Rust 當 0，但兩欄都有預設值（r16/defaults.txt），不計入。

報告：A-order.md、B-sql-order.md、C-truthiness.md；證據在 scratchpad r35b/（Ruby 建出的 schema.db、關聯查詢計畫 assoc.txt）。
