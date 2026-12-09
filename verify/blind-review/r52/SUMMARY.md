# 第 52 輪盲審摘要（edc8c40 → af8cf5f：複查、注入錯誤、部署條件、#90）

基準：使用者決定以 2.7 之前的正式版 Ruby 為準；2.7 才有的 FrozenError 差異不列入。

## 結論
新增或仍開放：0 高、1 中（N52-1）、約 12 低（多數需手改資料、注入錯誤或部署差異）。R52C-1（中）已在 9d3ce14 修好。#90 字面值殘項全部對照完，無新差異。

## 網路（A-net.md；在 2a67c76 實跑，af8cf5f 未改相關檔案）
- 已修：A48-1（負載下切開框架 Rust 20/20 保留）、edc8c40 keep-alive 拋錯結束該次觸發。
- 部分：R51-3（讀到的關閉延到輪末，Match 8/8；凍結同輪 Ruby 30/30、Rust 26/30；回呼造成的關閉仍不受輪末約束）、R50-1/R51-1（Lobby 同輪 10/10 兩邊一致，Chat 同輪 Ruby 10/10、Rust 0/10）、R50-2/R51-2（Lobby 同輪已一致，Chat 仍不同）。
- **N52-1（中，實跑）**：Rust 同一輪的讀取依各任務搶到 reactor 鎖的順序執行，EM 依到達順序；任務晚醒的讀取被推到下一輪。上面 Chat 的剩餘差異都由此而來。
- N52-2（低）：`pages_turn` 只記最後一個排入輸出的輪次，C 輪關閉會連同更早輪次排入的頁面一起丟掉；EM 會先寫出。Chat：Ruby 兩則都送達 19/20，Rust 9/20。
- N52-3（低，推定，93f83fa 引入）：Match/Game keep-alive 計時器關掉逾時連線時，丟掉其先前頁面與 keep-alive、離開頻道封包。
- N52-4（低，推定）：回呼造成的關閉（pushout、錯誤上限登出、協商失敗、計時器）仍不在輪末 unbind。
- N52-5（僅紀錄）、N52-6（低，推定）：有未寫出輸出的被推出連線會略過同輪進來的資料，EM 照讀照跑。
- R51B-1：程式碼與 Ruby 一致，未端到端實跑（缺 Quest 對戰環境）。

## 時間／整數／成就同步（B-time-int.md）
- 已修 9：超大年份時間 82,512 比對 0 差、R48D-3/4/5/6/7、r43 N4、#49（75 個成就引擎呼叫點同步都不比 Ruby 新）。
- R52B-1（低）：Time#- 在小數超過 9 位的手改值上 353/30,000 對差 1 ULP（Ruby 以分子分母兩個 double 相除）。
- R52B-2（低）：超過 64 位元的整數欄，Rust 綁定正確捨入的 double，Sequel 寫十進位字串由 SQLite 轉換，捨入不同；接近最大 double 時 Ruby 存 Infinity。
- R52B-3（低）：整數欄存 TEXT（如 '12abc'）Ruby `to_i` 得 12，Rust 拋錯。R52B-4（備註）：gems 讀取仍限 128 位元。r43 N5 未改（不可達）。

## 注入錯誤與部署條件（C-fault-env.md、E-recheck.md）
- R52C-1（中，已修）：建角時 Binder 牌組插入失敗，Ruby after_create 在交易內整個回滾；Rust 原本留下沒有牌組的 avatar。9d3ce14 後 7 種錯誤下封包、資料庫、自增值、快取都與 Ruby 相同。
- #54、#83、#89、#82（僅程式碼）已修；#81/R52C-2 部分：先 quickmatch 再刪牌組再檢查時，Ruby 拋 Record not found、Rust 清成就 58（R52E-2，matching.rs:964-1011 未存牌組清單）。
- R52C-3（低，未修）：營運改名 avatars 欄位後 Ruby 登入照常，Rust 只送 login_cert。
- R52E-1（低）：下一個 avatar id 已有牌組列時 Ruby after_create 略過 Binder，Rust 一定插入。R52E-3：SRP rand_hex 仍用 chrono 時區（不可見）。R52E-4：Watch pack_int 2^64 以上（不可達）。
- 部署條件：
  - R52C-4：Ruby 與 Rust 不能共用 memcached（Rust 存 JSON、Ruby 存 Marshal；Ruby 讀到 Rust 值會崩潰），混合或滾動部署會壞。
  - R52C-5：資料庫鎖住時 Ruby backlog 100、只在事件迴圈內 accept，Rust 持續 accept（只影響連線時機）。
  - #32 crypt.rb：repo 只有 crypt.rb_orig（回傳 Array 會讓 Ruby 送不出協商），Rust 只在部署版 crypt.rb 回傳 String 時一致。
  - #69 constdata keys：Ruby 讀 script/constdata_keys.rb（repo 沒有），Rust 讀環境變數、預設空字串；未設定時 login_cert 內容不同。
  - SV_IP：Ruby 取 server_ip.rb，Rust 取 UNLIGHT_SV_IP（預設 0.0.0.0）；只部署 Ruby 檔會讓 Rust Match 當作沒有頻道列。
  - #33 zlib 同主機相同；#67 多實例相同；#25 零視窗、#44 MySQL（Rust 不支援）、#57 SQLite 版本（3.46.0 vs 系統 3.45.1，只影響無完整 ORDER BY 的同值排序）、#68 locale 非 _sb 時不同。

## #90 字面值殘項（D-literals.md）
C.1 262 個 def：182 相同、77 死碼、1 不適用、2 已報；C.2 279 對全相同（10 對改對到正確函式）；C.3 2,598 個呼叫點順序比對，129 個旗標逐一人工檢查無參數對調。0 新差異。
