# 第 55 輪盲審摘要（89927e1 / ab3b1ac / cb3425a）

## 結論
- 6 個服務 125 個客戶端指令並排實跑差分：1,897 次，0 個未解釋差異。
- ab3b1ac 重驗：9 項中 5 已修、3 部分、1 未修；新增 2 項低（1 項不可達）。
- 觀戰快取 F3：cb3425a 與 Ruby 逐位元組相同。
- N47-1 撤回：determine-move 移動點已在 duel_ctrl.rs 1097-1098 以原值覆寫，實跑兩場也無負值。

## 指令差分（A-cmddiff.md；89927e1，真 Ruby 未改動）
- Lobby 55、Data 17、Match 16、RaidData 19、RaidRank 7、GlobalChat 5 個接收指令全跑，另每服務 3 個無效編號；1,037 個單向量、860 個 1–8 指令隨機序列，共 4,972 步；每次比對解密後框架、整個資料庫、連線狀態。
- Ruby 處理器內約 25 種例外，Rust 的框架、資料庫、連線狀態都相同。
- 26 個差異步驟全部歸因：亂數 22（抽獎、渦旋偵測、Match 房號 MD5）、Ruby C 擴充樁 3、計時器相位 1。
- **方法修正**：先前輪次用無作用樁替代 RubyInline C 函式，Ruby 在 `cs_request_combine` 會因 `param32_to_point` 未定義而崩潰，不代表正式環境；本輪寫了五個 C 函式的忠實 Ruby 版（scratchpad/r55a/stub/inline.rb），合成 20 次單跑、66 步序列全部一致。
- 限制：單一客戶端（無線上好友、無他人房間）、未觸及成功的隨機合成、序號表空、時間分支只在「現在」、未跑隨機登入獎勵。

## ab3b1ac 重驗（B-recheck.md）
| 項目 | 狀態 | Ruby | Rust |
|---|---|---|---|
| N52-1 剩餘（N52-6 積壓） | 部分 | 20/20 | 27/30 ×2 |
| N54-1 | 已修 | – | 7/7 在第 2,560 則 |
| N54-2 | 已修 | 8/8 | 26/26 |
| N54-3 Chat | 已修 | 10/10 | 29/30、30/30 |
| N54-3 Match 重複登入 | 未修 | `6 9 4 EOF` 9/10 | `6 9 EOF` 30/30 |
| N54-4 | 已修 | 10/10 | 60/60 |
| F1 PERCENT_CASH | 部分 | – | 設定 UNLIGHT_RUBY_SRC_DIR 時逐位元組相同；未設定時鍵名不同 |
| F4 prf buff `:limit` | 部分 | – | 值精確到奈秒、位元組不同（N55-1） |
| F6 `IC:` | 已修 | – | 往返逐位元組相同 |
- N54-3 Match 原因在 Match 服務：`leave` 把 sc_channel_exit_success 送進 X 自己的控制佇列（matching.rs:2086 → 672），X 處理時已關閉，send_frame 丟棄（net.rs:277）；Ruby 在關閉前直接寫進 X 的輸出頁面。
- 核心套件（Chat、Lobby、Match stop_m、N52-3、N52-4）無回歸。
- **N55-1（低）**：Rust 依固定順序寫奈秒 Time 的 ivar（nano_num、nano_den、submicro、zone，rmarshal.rs:350-379）；已開機的 Ruby 依行程內首次使用順序，zone 在前。讀回相等。
- **N55-2（不可達）**：`C:`/`IC:` 物件的回參照讀成普通 String。

## 觀戰快取（C-watch-dump.md、C2-watch-recheck.md）
真 Ruby Game 與 Rust 跑同一場被觀戰 PvP（種子 12345、固定客戶端順序）：run2 269 則 17,422 B、run1 139 則 9,085 B，cb3425a 兩者都與 Ruby 逐位元組相同（含 3 個 `@` 連結與編碼計數）。原始檔在 /mnt/project-files/blind-review/watch-dump/。未涵蓋：abort、部分訊息、3vs3 換角、負整數。
