# 第 51 輪盲審摘要（6b8ee76：實跑 Lobby/Match 時序＋未覆蓋項深挖）

## 結論
新增 0 高、1 中、3 低（另 1 項僅環境、不計）。r50 的 49 項未覆蓋中，本輪處理 49 項（A48-2 實跑、引擎 12 項、模型／快取／營運／環境 37 項）：大多數確認無差異，剩 7 項程式碼項仍開放（需資料庫錯誤或不可能的值、設定錯誤、範圍）、8 項依部署環境、引擎 #12/#75 未全部逐行。

## 實跑（A-run.md；未改動的 Ruby 伺服器與 Rust release 並跑，同一 SQLite 副本）
- **R51-3（中，A48-2 的實際形態）**：Match 房主 A 斷線（資料+RST、只有 RST、或 FIN），B 在 0–10 ms 後送 `cs_room_join`，有負載。Ruby：B 先加入並寫一列 match_logs，接著 A 的登出把 B 踢出房間（4,000 框架負載下各關閉方式、各間隔 8/8）。Rust：B 收到 `sc_error_no(50)`、不寫紀錄（各間隔 0–1/8，4,000 與 100,000 框架）。原因：EM 在輪末 `_CleanupSockets` 才 unbind，排在同輪所有讀取之後；Rust 立即 unbind（資料+RST 時持鎖到 unbind，net.rs:1165/1204/1236；單獨 RST/FIN 時 `lock_reactor` 不做 `read_may_run` 輪次檢查，net.rs:1236-1246）。原本擔心的「計時器先跑」對資料+RST 不成立（鎖一直持有），實際差異是方向相反：Rust 比同輪其他連線的讀取先 unbind。
- **R51-1（低，即 R50-1 在 Lobby）**：X、Y 同一玩家，Y 登入後 X 送 `cs_change_favorite_chara_id`。Ruby 經 pushout 保留的 @avatar 寫入資料庫（4,000 框架負載下 0/1/5/10 ms 皆 10/10），Rust 0/10。Match 不適用（pushout 登出舊玩家，房間指令都檢查 @player）。
- **R51-2（低，即 R50-2 在 Lobby）**：X 指令先、Y 登入後 0–5 ms，Ruby 的 X 收不到回覆（0/10），Rust 收到（10/10）；資料庫寫入兩邊都有。
- 負載比較：Ruby 4,000 框架時延遲 38–49 ms，Rust 100,000 框架仍 ≤1.9 ms，三項差異都表現為同輪時間窗大小不同。

## 引擎未覆蓋項（B-engine-gaps.md）
- **R51B-1（低，需改造客戶端）**：Quest/Raid 對戰中送失敗的協商（不存在的玩家 id 或 <4 位元組），Ruby 把 @player 設 nil，unbind 跳過 do_logout，對戰留在 MultiDuel.update 靠各階段逾時與 AI 打完，結束時以仍在的 @avatar 執行完成處理：Quest 給經驗、寶石、牌組經驗並寫 quest_all_clear/land_clear；Raid 給經驗、寶石與頭目擊殺紀錄。Rust 直接丟棄對戰，不寫任何東西、任務維持進行中。r41 C「停住且無寫入」的前提不成立。
- 其餘 11 項無差異：transform_of_fire 1v1 仍不可達、nil 實例變數同點拋出、Float `%` 550 萬例 0 值差、43 個條件實例變數真值、46 處拋出點、遞迴深度不可達、12 處 nil 進封包、7 個 droped_event 掛鉤、失敗開始前的 tick、Game 推送順序、模型方法事件順序（主要方法）。skill_drain 有一處拋出前副作用順序不同但不可觸發。

## 模型／快取／營運／環境未覆蓋項（C-model-gaps.md）
- 15 項無差異（含實跑：SQLite 親和性與 NUL、ruby_to_f 64 個邊界字串位元一致、Sequel 驗證失敗後髒欄位）；3 項歸為已知或範圍外；1 項已修（data.rs 指令失敗時送出佇列事件）。
- #81 有具體案例（推定低）：Ruby 的 Match avatar 快取了牌組清單，Lobby 刪牌組後 `cs_achievement_clear_check` 拋 Record not found，Rust 新讀不拋；取決於客戶端是否保持 Match 連線。
- 環境：Rust 表定義與 Ruby 建出的 72 張表一致；空 TZ 兩邊皆 UTC。N51C-1（僅環境）：TZ 無法解析且 /etc/localtime 非 UTC 時 Ruby 用 UTC、Rust 用系統時區。repo 的 crypt.rb_orig 回傳 Array 會讓 send_data 拋 TypeError，部署版必然不同。
