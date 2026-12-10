# 差分模糊測試結果

對象：`rust-backend` 分支 `c2403c8`；原版基準 `master` `015d92e`。
範圍：第一輪（D1–D13）Auth、Lobby、Data、Quest（不含對戰內容）、GlobalChat；第二輪（D14–D19）與第三輪（D20）加上 Chat、Match、Game、Watch、Raid、RaidChat、RaidData、RaidRank 與對戰（Quest 對 CPU、雙人 PvP、觀戰、Raid 首領戰）。

規則：原版的 bug 也要保留，所以每一項只寫「原版怎麼做、Rust 怎麼做」，不判斷哪邊比較好。每一項都在「兩套原版結果一致、Rust 不同」的條件下確認過，並在新快照上重現（第一輪用 `repro.py`，對戰用 `replay_duel.py` 或固定種子的 `pvpfuzz.py`）。

重現前提：三套伺服器用同一份快照啟動（`stack.sh up ruby|rust|ruby2 seed4.db`），帳號 `fzNNNN` 的密碼是 `pwfzNNNN`。`repro.py 帳號 服務 '命令 參數…'`，`s:` 表示字串、`x:` 表示十六進位位元組、`raw:十六進位 命令編號` 送原始內容。

## 差異一覽

| # | 類別 | 影響的命令 | 原版 | Rust |
| --- | --- | --- | --- | --- |
| D1 | 資料庫相容 | Lobby `cs_create_avatar`（任何讀到 `charactors.parent_id`、`chara_cards.next_id` 的地方） | 正常 | 用原版匯入工具建的 SQLite 會解碼失敗，建角後的回覆全部沒送 |
| D2 | 封包框架 | 所有服務 | 丟掉這次讀到的剩餘資料，下一次讀取恢復 | 整條連線失步，之後的命令全部不回 |
| D3 | 欄位不足 | 22 個命令（列在下面） | 缺的欄位變成 `nil` 照樣執行（會建角、註冊、取得任務） | 整個命令忽略 |
| D4 | 字串含 NUL | 11 個命令 + 2 張紀錄表 | SQL 字面值在 NUL 截斷，丟例外，不回覆、不寫入 | 正常執行並寫入 |
| D5 | 名稱搜尋 | Data `cs_find_avatar` | 大小寫有別，結果依名稱排序 | 大小寫不分，結果依 id 排序 |
| D6 | 分頁參數 | Data `cs_request_friend_list` count=0 | `limit(0)` 丟例外，不回覆 | 回覆空清單 |
| D7 | 超大次數 | Lobby `cs_notice_clear`、`cs_profound_notice_clear` 的 n 為負數或極大 | 迴圈 42 億次，整個 Lobby 卡住並吃光記憶體 | 配置 103 GB 失敗，整個 Lobby 程序立即中止 |
| D8 | 程序崩潰 | Data `cs_create_avatar_success` 之後送 5 個無效命令編號 | 整個 Data 程序結束（所有玩家斷線） | 只關掉這條連線 |
| D9 | 沒有角色的帳號 | Quest `cs_get_quest` | 用臨時的空角色執行，地圖錯誤時回 `sc_error_no(31)` | 不回覆 |
| D10 | 字串長度 | Auth `register`、`cs_open_social_register` 的 salt | 以位元組計算（8 位元組以上合格） | 以字元計算，多位元組 salt 被拒（結果 4），帳號沒有建立 |
| D11 | 驗證 | Auth `cs_reregister` | salt 少於 8 位元組時驗證失敗，不更新 | 直接寫入，之後登入用的是新 salt |
| D12 | 快取 | 所有用 memcached 的地方 | 快取在 memcached | 快取放在同一個 SQLite 的 `rs_cache` 表，資料庫多一張原版沒有的表（啟動時一樣清空） |
| D13 | 迭代中刪除 | Data 登入時的 `quest_all_out`（avatar_quest_inventories） | 邊走訪邊從陣列刪除，緊接在被清掉那筆後面的一筆會被跳過，留在清單裡 | 每一筆都檢查，該清的全部清掉 |
| D14 | 設定 | Match 找自己的頻道 | `matching.rb` 設 `SV_IP="0.0.0.0"`，但接著載入的 `server_ip.rb`（原始碼附的 `_orig` 是 `"localhost"`）把它蓋掉，實際用 `channels.host = 'localhost'` 找 | 固定用 `'0.0.0.0'` 找，不看 `server_ip.rb` |
| D15 | 回覆順序 | Match（送給已登錄連線的回覆都經過佇列） | 依命令順序回覆 | 命令後緊接 `cs_keep_alive` 時，`sc_keep_alive` 先送出，前一個命令的回覆排在後面 |
| D16 | 快取到期 | 所有有 TTL 的快取（例：RaidChat 留言清單 10 秒） | memcached 以整秒時鐘計算，項目在設定後 9～10 秒間失效 | 精確到微秒，滿 10 秒才失效；邊界上 Rust 仍回舊清單 |
| D17 | 字串編碼 | Chat `cs_message_audience` | 觀戰房間名稱與訊息都含非 ASCII 時，記錄 log 的字串串接丟 `incompatible character encodings`，不送訊息 | 正常送出 |
| D18 | 對戰例外 | Game／Raid 的 `cs_move_card_add`、`cs_attack_card_add`、`cs_deffence_card_add`，卡片 id 不存在（0、-1） | `ActionCard[id]` 是 `nil`，在事件包裝內丟 `NoMethodError`，事件 context 沒有收尾；同一名玩家下一次同類命令（即使是合法卡）被吞掉，沒有任何訊息 | 無效 id 忽略，下一次合法的出牌照常成功（多一則 `sc_entrant_move_card_add_action`，移動結果的 `list` 也不同） |
| D19 | 對戰例外 | Game／Raid `cs_set_direction` 送 -1、0、1、2、3 以外的值（例如 5） | `@direction` 照存；移動決定時 `get_direction` 回 `nil`，`determine_move` 丟 `undefined method '*' for nil`，整場對戰停住，兩邊都不再收到訊息 | 當成 0，照常進入移動決定與戰鬥 |
| D20 | 程序崩潰 | Data：`cs_create_avatar_success` 之後送 `logout` 命令 | `do_logout` 對 `nil` 丟例外，在 `docommand` 裡被攔下，只寫 FATAL log，Data 照常服務 | 整個 Data 程序結束（所有玩家斷線）。D8 修正後兩條路徑都結束程序，原版只有在斷線（unbind）時才結束 |
| D21 | 欄位不足 | Raid／Game／RaidData `cs_avatar_use_item`、RaidData `cs_request_profound_hash`（空內容或 int 少一位元組），RaidData／RaidChat `cs_update_boss_hp`、Match `cs_create_room`（最後一個欄位少一位元組） | 缺的欄位變成 `nil` 照樣執行，回 `sc_error_no`（72、109、3）或 `sc_update_boss_hp(prf_id, 0)` | 整個命令忽略，不回覆（同 D3，這幾個命令在 0059eca 還沒照做） |
| D22 | 快取重新整理 | Match `cs_add_quickmatch_list`、`cs_create_room`、加入房間（一般、CPU、CPU 快速比賽），之後同一連線的 `cs_achievement_clear_check` | 檢查行動力的 `duel_check_energy` 先呼叫 `Avatar#refresh`，清掉角色的關聯快取；下一次成就檢查從資料庫重讀成就清單，已過期而被移出角色的活動成就（例：288、429）不再出現 | `duel_check_energy` 只查 `avatars` 兩欄，沒有清掉 `Achievements` 的快取；下一次成就檢查仍列出這些成就（狀態 2） |
| D23 | 快取重新整理 | Match 第一次 `cs_achievement_clear_check` 有達成成就時的下一次檢查（e6b03bb 帶入，72d44cc 已修） | 下一次檢查仍列出快取裡已過期的成就（狀態 2） | 第一次檢查結束時多清一次成就清單快取，過期成就不再列出 |
| D24 | 關機 | Auth 收到 SIGTERM（d5b57a22 已修）（`stack.sh down` 用 pkill，即 TERM） | `AuthServer.exit_server` 在 trap 裡呼叫 `Player.auth_off_all`，Sequel 丟 `ThreadError: can't be called from trap context`，`auth_off_all`、`logout_all` 都沒做，玩家狀態留在 1／2／3；重啟後 Auth 啟動時的 `auth_off_all` 只清掉 ST_AUTH，ST_LOGIN 的玩家仍可用舊工作階段直接進 Lobby | 關機時把所有玩家清成 0；重啟後舊工作階段進不了 Lobby |
| D25 | 關機 | Match、Game 收到 SIGTERM（d5b57a22；f92d3c13 已修） | 和 D24 同一個原因：`exit_server` 在 trap 裡第一次碰資料庫就丟 `ThreadError`，程序直接結束。Match：`Channel#shut_down` 存檔失敗，`channels.state` 留在 0（DSS_OK），到重啟前頻道仍顯示可連。Game：對戰中的玩家 `do_logout` 在 `duel_energy_use` 的 `refresh` 失敗，沒有扣免費對戰次數，對手也收不到任何訊息 | Match 把頻道存成 1（DSS_DOWN）；Game 把對戰中的玩家正常登出：一方 `free_duel_count` 少 1，對手收到 `sc_error_no(4)` |
| D26 | 關機 | 所有服務收到 SIGTERM 時仍連著 Auth 的玩家（f92d3c13 帶入；6382a7a9 已修） | Auth 的 trap 丟 `ThreadError` 後，EventMachine 收尾時對每條還開著的連線呼叫 `unbind`，這時已不在 trap 裡：`auth_off`、`logout` 成功，玩家 `state` 變 0、`logout_at` 寫入關機時間（Auth log：`Player: Logout id:7`、`Connection unbind`） | 第一次碰資料庫就結束程序，`unbind` 的登出沒有發生，`state` 留在 1、`logout_at` 不變 |
| D27 | 關機 | 所有服務收到 SIGUSR1、SIGUSR2、SIGALRM（d5b57a22、f92d3c13 都有；6382a7a9 已修） | Ruby 對這些訊號丟 `SignalException`，例外離開 `EM.run` 時對還開著的連線呼叫 `unbind`，連著 Auth 的玩家被登出（`state` 0、`logout_at` 為當下） | 程序依訊號預設動作直接結束，沒有任何收尾，`state` 留 1、`logout_at` 不變 |
| D28 | 資料庫鎖 | 其他行程（同一個 SQLite 檔的另一個服務、管理腳本、備份）持有寫鎖超過 5 秒時的任何指令（f92d3c13；6382a7a9 已修） | Sequel SQLite 轉接器預設 `busy_timeout(opts.fetch(:timeout, 5000))`：等 5 秒後丟 `SQLite3::BusyException: database is locked`，由 docommand 記 FATAL，這個指令沒有回覆也沒有寫入 | `db/mod.rs` 設 `busy_timeout(10 s)`：等到 10 秒，鎖在 5–10 秒間放開時指令照常完成（回覆與寫入都有） |
| D29 | 連線 | 用戶端送出一批指令後關閉寫入端（`shutdown(SHUT_WR)`，半關閉），回覆超過 16 則（6382a7a9；b62644b4 已修） | 指令全部執行，但 EventMachine 一次 `writev` 最多 16 個輸出頁（ed.cpp:1081），下一輪讀到 EOF 就關閉連線，其餘回覆丟掉：用戶端只收到前 16 則 | 全部執行並把全部回覆送完才關閉 |
| D30 | 程序設定 | 13 個服務啟動時的檔案描述符上限（b62644b4；3194829f 已修） | 每個入口檔在 `EM.run` 前呼叫 `EM.set_descriptor_table_size(10000)`，把 `RLIMIT_NOFILE` 軟上限設成 10000（硬上限允許時）：從預設 1024 啟動也能同時開約 10000 條連線；軟上限原本更高時反而降到 10000 | 不改上限，沿用啟動時的值：一般環境軟上限 1024 時，同時約 1000 條連線後 `accept` 失敗（`Too many open files`），新玩家登不進來 |
| D31 | 啟動 | 資料庫檔不存在，或是空檔（新安裝）時啟動服務（b62644b4；cafee856 已修） | 檔案不存在時 SQLite 自己建檔，各 model 的 `create_table unless table_exists?` 建好全部資料表，13 個服務都啟動。`initialize_CPU_deck` 只對每筆 `CpuCardData` 查 CPU 玩家，資料表是空的就什麼都不做，所以 Quest、Game、Watch、Raid 也會啟動，`players` 維持空的 | 檔案不存在時 13 個服務都結束（`unable to open database file`，`create_if_missing(false)`）。空檔時會建表，但 Quest、Game、Watch、Raid 啟動時一定先找 CPU 角色，找不到就插入一筆 CPU 玩家後結束（`undefined method charactor_id ... (no CPU avatar)`）。13 個同時啟動時，Chat、Game、Match 還會因為搶著建表而結束（`table ... already exists`） |
| D32 | 時間戳記 | 用 `before_create`／`before_save` 設時間的 model 新增一列時（cafee856；f46ea273 已修）：friend_links、invite_logs、comeback_logs、profound_comments、profounds 等 | Sequel 先跑 `before_save`（`updated_at = Time.now.utc`），再跑 `before_create`（`created_at = Time.now.utc`），兩次分別取時間，所以 `updated_at` 比 `created_at` 早約 20–50 µs。`Profound` 的 `close_at = Time.now.utc + ttl` 在 `Profound.new` 區塊裡取時間，比兩者更早（約 0.15 ms） | 同一列的 `created_at`、`updated_at`（以及 `profounds.close_at − ttl`）用同一個時間，三者相等 |
| D33 | 閒置連線 | Match、Game 的閒置連線檢查（`check_connection_sec`），伺服器時鐘被調整時（NTP 校時跳動、手動改時間）（f46ea273；a7c86706 已修） | `last_connect = Time.now`，檢查時比 `last_connect < Time.now − 180`，用的是牆上時鐘。時鐘往前跳 10 分鐘，下一輪檢查（約 20 秒內）就切斷；往後跳 10 分鐘，要再等 13 分鐘才切 | `last_connect` 用 `Instant`（單調時鐘），一律在最後一次 keep-alive 後約 180 秒切斷，不受時鐘調整影響 |
| D34 | 資料驗證 | Auth `auth_start`（以及任何 `Player` 存檔），玩家的 `salt` 是 NULL 或少於 8 個字元時（38c8a2a1；fec02d6a 已修） | `Player` 有 `validates { length_of :salt, :minimum=>8; uniqueness_of :name }`，`auth_on` 的 `save_changes` 驗證失敗丟 `ValidationFailed`（紀錄 `fatal error salt is too short`），`state` 不寫入、不回 `auth_return`；接著的 `auth_get_matcher` 因 `@rnd` 是 nil 再丟例外，什麼都不回、`penalty` 不變 | 沒有驗證：回 `auth_return`，`state` 存成 2；送 matcher 後回 `sc_request_reregist` 並把 `penalty` 存成 2（PN_PASS_FAIL） |
| D35 | NULL 語意 | 成就「好友數」（37–42 `friend_num_check`）等以 `FriendLink::get_link(id, server_type)` 查好友的地方，`players.server_type` 是 NULL 時（38c8a2a1；fec02d6a 已修） | `filter(:server_type=>nil)` 產生 `server_type IS NULL`，好友連結（server_type 0）一筆都找不到，成就不達成 | `db/achievement.rs` `confirmed_friend_num` 把 NULL 當 0，找到好友，成就 37 達成並送 `sc_get_item`、`sc_achievement_clear`、新成就 38 |
| D36 | NULL 語意 | avatars 的整數欄位是 NULL 時（fec02d6a；1990ea30 已修）：`level`／`win`／`quest_flag` → Lobby `cs_achievement_clear_check`；`energy`、`quest_inventory_max` → Quest `cs_get_quest`；`quest_point` → Quest `cs_quest_abort`；`sale_type` → Lobby `cs_request_sale_limit_info` | 對 nil 做比較、加法或 `[nil].pack('c')` 丟例外，該命令到例外為止（成就檢查只回第一個 `sc_update_achievement_info`；`cs_get_quest`、`cs_request_sale_limit_info` 什麼都不回；`cs_quest_abort` 不回 `sc_quest_finish`） | 把 NULL 當 0 繼續：成就照常檢查並達成（fz0009 拿到成就 37 獎勵）、`cs_get_quest` 回 `sc_error_no(1)` 或照發任務、`cs_quest_abort` 回 `sc_quest_finish`、`sc_update_sale_rest_time(0, …)` |
| D37 | NULL 語意 | 其他玩家資料表的欄位是 NULL 時（1990ea30；c0c9197d 已修）：`item_inventories.state` → RaidData `cs_avatar_use_item`；`avatar_quest_inventories.status` → Quest `cs_get_quest`；`chara_card_decks.avatar_id` → Lobby 登入 | `cs_avatar_use_item` 回 `sc_error_no(72)`；`cs_get_quest` 回 `sc_error_no(30)`；登入只回 `nego_cert`、`login_cert` 就停（之後的成就資料也因此不同） | `cs_avatar_use_item`、`cs_get_quest` 都不回；登入照常送登入獎勵、`sc_free_duel_count_info`、成就 |
| D38 | 訊號 | Game／Raid 啟動中建 CPU 牌組（CPU 玩家沒有角色時要重建 1614 組）時收到 TERM（78b3098f；f5aaee46 已修） | `Signal.trap(:TERM){exit_server}` 在任何 Ruby 步驟之間都會 `exit`，正在建的那組停在一半（`Monster: 401` 只有 1 張卡、1 個 slot，完整是 18 個） | 只在每組之間檢查停止，最後一組永遠完整 |
| D39 | NULL 語意 | `profound_inventories.score` 是 NULL 時，RaidRank／RaidData `cs_request_ranking_list`（c0c9197d、78b3098f；f5aaee46 已修） | `rank_list` 的分數 join 成空字串（`av0023 Lv.1,,`） | 寫成 0（`av0023 Lv.1,,0`） |
| D40 | 資料列消失 | 登入中的角色那一列被刪掉之後（b49eeeba；bbea24e4 已修） | 繼續用記憶體裡的 `@avatar`：Data `cs_get_profound("0")` 回 `sc_error_no(101)`，Lobby `cs_deck_max_check` 回 `sc_deck_max_check_result(1)` | 每個命令重新載入角色，載不到就什麼都不回 |
| D41 | 時間解析 | datetime 欄位存成浮點數（如 1764583200.5）時（93f83fae；9d3ce14d 已修）。Sequel sqlite 走 `DateTime.jd(s).to_s` 得到 `"4826552-08-09T12:00:00+00:00"` | 照樣解析成 4826552 年的時間繼續執行：players 任一時間欄是浮點數時 Auth 照常回 `auth_return`；avatars 的時間欄是浮點數時 Lobby 登入照送登入獎勵，之後的命令照常回 | 報 `invalid datetime`：Auth 的 `auth_start` 不回；Lobby 登入只到 `login_cert`，之後很多命令不回（10 人 25 步中 108 步不同） |
| D42 | 連線關閉時的寫出（極端） | Match 房主在別人 `cs_room_join` 之後 2–10 毫秒內送 `logout`（89927e1d，`mrlogout.sh`；d89223ee 已修） | 房主照樣收到 `sc_matching_info_update`、`sc_match_join_ok`、`sc_channel_exit_success` 才斷線（2、5 毫秒各 12/12，10 毫秒 7/12；EM 在同一輪先把待送資料寫出再關） | 房主什麼都收不到（2、5 毫秒各 12/12），10 毫秒以上只收到前兩則，從來沒收到 `sc_channel_exit_success`（48 次中 0 次） |
| D43 | 斷線處理順序（極端） | PvP 對戰過了 `DUEL_PENALTY_TURN` 之後，用戶端先關房主、緊接著關加入者的連線（d89223ee，`pvpclose.sh`；9d3ce14d 也一樣；c28dd1d3 已修） | 先處理房主的 unbind：房主 `[Abort Game]`、被扣免費對戰次數（3→2）並設懲罰快取，加入者只記 `abort_match`（兩套原版 9/9 組都這樣） | 先處理加入者的 unbind：被扣的是加入者，房主不扣（9/9 組）。兩次關閉間隔 0.1 秒時三套一致 |

## 分類：遊戲邏輯與極端情況（2026-12-09 使用者決定）

使用者改定驗收標準為「邏輯 100% 等價」：極端情況回歸底層行為，不必讓 Rust 為了 Ruby 在極端情況下的表現硬配合。依此把 D1–D43 分成兩類（全部都已修好，分類只決定之後是否還要追）：

- 遊戲邏輯／正常資料與部署（正常客戶端、正常資料就會遇到）：D1（原版匯入工具產生的資料）、D5（名稱搜尋大小寫與排序）、D12（快取位置）、D13（`quest_all_out` 邊走訪邊刪除）、D14（頻道查詢的 host 設定）、D17（觀戰房名與訊息含非 ASCII）、D20（建角後登出）、D22、D23（成就快取重新整理）、D31（新安裝空資料庫啟動）、D32（建立時間欄位的寫入順序）。
- 極端情況（之後不再回報同類差異）：
  - 畸形封包、缺欄位、NUL：D2、D3、D4、D21；
  - 客戶端不會送的值：D6、D7、D8、D9、D10、D11、D18、D19；
  - 回覆與到期的毫秒級時序：D15、D16；
  - 訊號、關機、行程設定：D24–D27、D30、D38；
  - 資料庫鎖、半關閉連線、時鐘跳動：D28、D29、D33；
  - NULL 或外部改壞的資料：D34–D37、D39、D40、D41；
  - 同時斷線、毫秒級競態：D42、D43。

之後的模糊測試以遊戲邏輯為主：difffuzz 加 `FZ_LOGIC=1`（只送客戶端會送的值：已知 id 與小數量，不送邊界值、亂數字串），`--malformed 0`，並開 `FZ_KERNEL_SRAND` 固定亂數。

## 每一項的細節與重現

以下指令都在 `verify/fuzz` 目錄執行。每段前提是三套伺服器剛用 `seed4.db` 重新啟動（`verify_findings.sh` 會自動做，並把 D2–D11 與 D8 全部重跑一次；D8 會讓原版 Data 程序結束，所以放在最後）。輸出 `SAME/DIFFERENT` 時，原版欄位的值是兩套原版都相同的那一份。

### D1 原版匯入工具建的資料庫

原版 `script/import_csv_data.rb` 把 CSV 空欄存成 `''`（TEXT），寫進 INTEGER 欄位：`charactors.parent_id` 300 筆、`chara_cards.next_id` 910 筆。原版 Sequel 讀到 `''` 不出錯；Rust 用 `Option<i64>` 解碼失敗。

```
sqlite3 X.db "update charactors set parent_id='' where parent_id is null; update chara_cards set next_id='' where next_id is null"
./stack.sh up ruby X.db; ./stack.sh up ruby2 X.db; ./stack.sh up rust X.db
python3 repro.py fz0252 lobby "cs_create_avatar s:d1av s:1,5,10 s:1 0"
```

原版回 `sc_create_avatar_success`、兩個 `sc_update_achievement_info`、`sc_avatar_info`。Rust 只回 `sc_create_avatar_success`，log 有 `error occurred while decoding column "parent_id": mismatched types`。其餘測試的快照都先把 `''` 改成 NULL，避免這一項蓋掉其他差異。

### D2 封包框架

原版 `ULServer#receive_data` 每次讀到的資料各自解析，長度不對時丟掉這次剩下的位元組，下一次讀取從新封包開始。Rust 跨讀取緩衝，長度一錯就永遠對不上。

```
python3 framing_probe.py 140 lobby 0,1,4,5,6
```

| 情況 | 原版 | Rust |
| --- | --- | --- |
| 長度少 1 | 下一個 `cs_keep_alive` 有回 | 之後全部不回 |
| 長度多 1 | 同上 | 同上 |
| 半個封包後停頓 | 同上 | 同上 |
| 完整封包後接垃圾 | 同上 | 同上 |

長度為 0、沒有結尾換行、一次寫入兩個封包，兩邊行為相同。Quest 服務結果一樣。

### D3 固定長度欄位不足

原版用 `unpack` 取欄位，少的欄位是 `nil`，命令照樣執行。Rust 解析失敗就整個命令不處理。掃描方法：每個命令把參數截短到每一個可能長度（`sweep_trunc.py`），只列兩套原版一致、Rust 不同的命令。

| 服務 | 命令 | 原版的結果 |
| --- | --- | --- |
| Lobby | `cs_update_card_inventory_info` | `sc_error_no(6)`、`..._finish` |
| Lobby | `cs_create_avatar`（少 invite_code） | 建立角色並送出完整回覆 |
| Lobby | `cs_request_exchange` | `sc_exchange_result` |
| Lobby | `cs_avatar_buy_item`、`cs_avatar_buy_slot_card`、`cs_avatar_buy_chara_card`、`cs_avatar_buy_part` | `sc_error_no` |
| Lobby | `cs_friend_apply`、`cs_friend_delete`、`cs_copy_card`、`cs_set_avatar_part` | `sc_error_no` |
| Lobby | `cs_achievement_special_clear_check`（0 位元組） | 兩個 `sc_update_achievement_info` |
| Data | `cs_request_friend_list` | `sc_friend_list` |
| Data | `cs_request_rank_info` | `sc_update_rank` |
| Quest | `cs_get_quest`（少 find_time） | 取得 3 個任務（寫入 avatar_quest_inventories） |
| Quest | `cs_avatar_use_item`、`cs_send_quest` | `sc_error_no` |
| Quest | `cs_quest_start` | `sc_quest_deleted`、`sc_error_no` |
| Quest | `cs_quest_abort` | `sc_deck_state_update`、`sc_quest_finish` |
| Quest | `cs_quest_next_land` | `sc_quest_deleted` |
| Auth | `register`（少 server_type） | `regist_result(0)`，建立玩家 |
| Auth | `cs_open_social_register` | `regist_result` |

Rust 對以上全部不回。代表性重現：

```
python3 repro.py fz0130 lobby "raw: 36"
python3 repro.py fz0251 lobby "raw:00026e6e000531352c3130000131 10"
python3 repro.py fz0000 quest "raw:00000001 5"
python3 repro.py fz0131 auth  "raw:000474727531000161000831323334353637380001ab 0"
```

### D4 字串含 NUL

原版 Sequel 把字串直接寫成 SQL 字面值，SQLite 在 NUL 處截斷，丟出 `unrecognized token: "'"`，命令中斷，不回覆也不寫入。Rust 用參數綁定，照常執行。

| 服務 | 命令（含 NUL 的參數） | Rust 的回覆 |
| --- | --- | --- |
| Lobby | `cs_create_avatar`（name） | 建立角色 |
| Lobby | `cs_check_avatar_name`（name） | `sc_check_avatar_name` |
| Lobby | `cs_request_combine`（inv_id_list） | `sc_combine_result` |
| Lobby | `cs_event_serial_code`（serial）、`cs_infection_collabo_serial_code`（serial） | `sc_error_no` |
| Data | `cs_find_avatar`（avatar_name） | `sc_result_avatars_list` |
| Data | `cs_get_profound`（hash） | `sc_error_no` |
| Auth | `register`（name） | `regist_result(0)`，建立玩家 |
| Auth | `auth_start`（name） | `auth_fail` |
| Auth | `cs_open_social_auth`（user_id） | `sc_open_social_not_regist` |
| Auth | `cs_open_social_register` | `regist_result` |

另外 Data `cs_send_comeback_friend`、`cs_friend_invite` 帶 NUL 時，Rust 會在 `comeback_logs`、`invite_logs` 多寫一筆，原版不寫。

```
python3 repro.py fz0132 data  "cs_find_avatar x:610062"
python3 repro.py fz0133 lobby "cs_check_avatar_name x:610062" "cs_create_avatar x:610062 s:1,5,10 s:1 0"
python3 repro.py fz0134 auth  "register x:6e00 s:a s:12345678 s:ab 0"
```

### D5 名稱搜尋

原版 Sequel 連 SQLite 時設 `PRAGMA case_sensitive_like=1`，所以 `LIKE` 大小寫有別，而且會走 `avatars.name` 索引，結果依名稱排序。Rust 用預設的 SQLite（大小寫不分），結果依 id 排序。

```
python3 repro.py fz0135 data "cs_find_avatar s:A"
```

原版回空清單；Rust 回所有名稱含 `a` 的角色。名稱有大小寫混用或排序與 id 不同時（例如名為 `aa` 的角色），兩邊列出的順序也不同。

### D6 好友清單 count=0

```
python3 repro.py fz0136 data "cs_request_friend_list 1 0 0"
```

原版 `limit(0)` 丟 `Limits must be greater than or equal to 1`，不回覆。Rust 回 `sc_friend_list`（清單為空）。

### D7 超大次數

`cs_notice_clear(num, args)`、`cs_profound_notice_clear(num)` 的 num 以 `N`（無號）解析，-1 就是 4294967295。

```
python3 repro.py fz0141 lobby "cs_profound_notice_clear -1"
```

原版跑 42 億次迴圈，Lobby 程序 CPU 滿載、記憶體一路漲到數 GB，所有玩家的 Lobby 都卡住。Rust 一開始就配置陣列，`memory allocation of 103079215056 bytes failed`，整個 Lobby 程序中止。兩邊都會讓 Lobby 不能用，但表現不同（卡住 vs 立刻結束）。**這一條會弄壞伺服器，要單獨跑。**

### D8 Data 程序崩潰

Data `cs_create_avatar_success` 會把 `@avatar` 換成沒有初始化事件的物件。之後連續送 5 個無效命令編號，原版判定不正常連線並登出；`do_logout` 呼叫 `@avatar.remove_all_event_listener` 時 `@event` 是 nil，例外發生在 rescue 外，整個 Data 程序結束，所有玩家斷線。Rust 只關閉這一條連線。

```
python3 repro.py fz0139 data "cs_create_avatar_success" "raw: 18" "raw: 18" "raw: 18" "raw: 18" "raw: 18"
```

之後原版 13003 埠沒有回應，Rust 14003 仍在。

### D9 沒有角色的帳號進 Quest

```
python3 repro.py fz0120 quest "cs_get_quest 2147483647 0"
```

fz0120 沒有角色。原版 `current_avatar` 給一個暫時的 `Avatar.new`，命令照常執行，地圖不存在時回 `sc_error_no(31)`。Rust 不回覆。

### D10 salt 長度以位元組或字元計算

原版從 socket 讀到的字串是 ASCII-8BIT，`salt.length` 是位元組數。Rust 用字元數。

```
python3 repro.py fz0137 auth "register s:mb1 s:a s:日本語テスト s:ab 0" "register s:mb2 s:a s:éééé s:ab 0"
```

原版兩個都 `regist_result(0)`，建立玩家；Rust 都是 `regist_result(4)`，不建立。`cs_open_social_register` 同樣。

### D11 cs_reregister 的 salt 驗證

```
python3 repro.py fz0138 auth "register s:rr1 s:a s:12345678 s:ab 0" "cs_reregister s:rr1 s:bc s:00 0" "auth_start s:rr1 s:ab"
```

原版 `cs_reregister` 的 salt 少於 8 位元組時驗證丟 `salt is too short`，不更新；之後 `auth_start` 回的 salt 還是 `12345678`。Rust 直接寫入，`auth_start` 回 `bc`。

### D12 快取

原版用 memcached。Rust 把同樣的鍵放在同一個 SQLite 的 `rs_cache(key, value, expires_at)` 表，所以資料庫多一張原版沒有的表。Rust 每個服務啟動時也會清空這張表（對應原版 `CACHE.flush_all`），第一輪報告寫「重啟後仍保留」是錯的，已更正。序號輸入錯誤鎖定（`serial_error:uid`）在 Rust 是記憶體內，測過「錯 22 次、重啟、再試」兩邊一樣。到期時間的精度另見 D16。

### D13 Data 登入清理任務時跳過一筆

Data 登入時原版呼叫 `Avatar#quest_all_out`：

```ruby
avatar_quest_inventories.each do |a|
  if a.status == QS_INPROGRESS|| a.status == QS_SOLVED||a.status == QS_FAILED
    a.clear_all(false)
    ...
    self.avatar_quest_inventories.delete(a)   # 走訪中從同一個陣列刪除
```

刪掉一筆後，`each` 會跳過緊接在後面的那一筆。Rust 的 `quest_all_out`（`db/avatar.rs`）每一筆都檢查。

```
python3 repro.py fz0002 data
sqlite3 <各自的資料庫> "select id,avatar_id,before_avatar_id,status from avatar_quest_inventories where id=7"
```

fz0002（角色 4）的任務依序是 5（狀態 6）、6（進行中）、7（失敗）、8（未發現）。原版清掉 6，跳過 7，7 留在 `sc_avatar_info` 的任務清單裡，資料庫 `avatar_id=4`。Rust 把 6、7 都清掉（7 變成 `avatar_id=0, before_avatar_id=4`），清單裡沒有 7，也多寫一筆 `quest_clear_logs`。fz0034 的 71/72 同樣。

### D14 Match 用哪個 host 找頻道

`matching.rb` 先設 `SV_IP = "0.0.0.0"`，接著 `require 'unlight'` 載入 `server_ip.rb`，再設一次 `SV_IP`（Ruby 只警告 `already initialized constant`，值被換掉）。原始碼附的 `server_ip.rb_orig` 是 `"localhost"`，所以原版用 `Channel.filter(host: "localhost", port: 埠)` 找頻道。Rust 的 `services/matching.rs` 固定查 `host = '0.0.0.0'`。

在同一份 `channels` 資料下兩邊只有一邊找得到頻道：只有 `host='0.0.0.0'` 時，原版 log 是 `MatchServer: not regist Channel!!`，之後每個命令都丟 `undefined method ... for nil`；只有 `host='localhost'` 時換 Rust 找不到。測試環境因此在每套伺服器的資料庫各放一列自己的頻道（`stack.sh` 的 `chan`）。`server_ip.rb` 是部署時的設定檔，實際影響取決於部署時填的值。

### D15 Match 的回覆順序

Rust 的 Match 把要送給已登錄連線的封包放進該連線的佇列，`cs_keep_alive` 的回覆則直接寫出。命令與 `cs_keep_alive` 連著送時，順序會反過來：

```
python3 b2b.py fz0009
13000 [('sc_error_no', 3.01), ('sc_keep_alive', 3.01)]
14000 [('sc_keep_alive', 3.01), ('sc_error_no', 3.01)]
```

（`cs_create_room` 帶規則 -1 之後立刻送 `cs_keep_alive`。）原版依命令順序回覆。模糊測試工具的「keep-alive 當分界」因此在讀到 `sc_keep_alive` 後再多等 0.25 秒收齊；沒有這樣做時，Match 的每個回覆在比對上都會錯開一格。

### D16 快取到期的精度

memcached 的時鐘以秒為單位：在第 r 秒（小數部分 f）設定、TTL 10 的項目，在 r + (10 - f) 秒失效，也就是設定後 9～10 秒之間。Rust 的 `rs_cache` 用微秒時間，剛好 10 秒才失效。在邊界上，原版已重新查資料庫，Rust 仍回快取。

可觀察的例子是 RaidChat 留言清單（`prf_comment_#{id}`，TTL 10 秒；快取不存在時查最近 5 分鐘的留言）：

```
python3 ttl_probe.py fz0163 779
set A            兩邊都回 A-old
t+298.1 request 1  兩邊都回 A-old（清單被快取）
t+307.9 request 2  原版：不回覆（快取已失效，重新查詢時 A-old 已超過 5 分鐘）
                   Rust：回 A-old（快取還在）
```

隨機序列裡也遇到一次（raid-chat，原版的清單少了 5 分鐘前的三則留言）。

### D17 觀戰聊天室的編碼例外

```
python3 repro.py fz0161 chat "cs_audience_channel_in s:日本" "cs_message_audience s:abc" "cs_message_audience s:漢"
```

原版 `cs_message_audience` 第一行寫 log：`"... #{msg.force_encoding("UTF-8")} : #{@watch_room_id}"`。房間名稱是從封包讀的 ASCII-8BIT 字串，訊息被轉成 UTF-8；兩者都含非 ASCII 時串接丟 `incompatible character encodings: UTF-8 and ASCII-8BIT`，訊息沒有送出。房間名稱或訊息其中一個是純 ASCII 就正常。Rust 兩種情況都送出。原版其他地方也有把封包字串和 UTF-8 字串串接的 log，這一輪只在這個命令觀察到。

### D18 出牌命令帶不存在的卡片 id

```
# 兩套重播用伺服器（stack.sh up ruby3|rust2 /tmp/fz/raid.db，FZ_DUEL_SEED=12345）都剛啟動時：
python3 replay_duel.py cases/raid_fz0038.jsonl fz0038 16000 17000 --mode=raid
```

第 27 步 `cs_move_card_add [-1, 0, True]`：原版 `Entrant#move_card_add` 第二行 `ActionCard[cards[0]].event_no` 對 `nil` 丟例外（log：`RaidServer: [docommand:] fatal error undefined method 'event_no' for nil`），例外發生在 `regist_event` 產生的 `move_card_add_action` 裡、`event_finish` 之前，`@move_card_add_action_context` 留著沒有清。第 28 步合法的 `cs_move_card_add [16, 0, False]`（16 在手牌裡）原版沒有任何訊息，Rust 回 `sc_entrant_move_card_add_action(player 1, index 0, id 16)`，之後回合結束的 `sc_duel_determine_move_phase` 原版 `list=""`、Rust `list="16"`，整場訊息數 131 對 132。兩份原版一致。`battle_card_add`（攻擊、防禦出牌）是同樣的寫法，id 0 時原版 log 也有相同例外。

### D19 移動方向超出範圍

```
python3 pvpfuzz.py --pairs 108-108 --steps 200 --seed 1 --watch   # 指令序列存在 cases/pvp_fz0108_dir5.json
```

第 192 步 B 送 `cs_set_direction [5]`。原版 `set_direction` 只檢查 `forbidden_direction?`，5 照存；回合的移動決定 `MultiDuel#determine_move` 算 `@alpha.get_direction*@alpha.move_point.abs`，`get_direction` 的 `case` 沒有對應值回 `nil`，丟 `undefined method '*' for nil`（log：`GameServer: [DUEL:] fatal error ... multi_duel.rb:382`）。之後這場對戰不再前進，兩名玩家與觀眾都停在 `sc_duel_move_card_drop_phase_finish`／`sc_entrant_move_action`。Rust 的 `get_direction` 對其他值回 0，繼續送出 `sc_duel_determine_move_phase`、攻擊階段開始等 7 則訊息（觀眾也一樣）。兩份原版一致。

### D20 明確送 logout 時的 Data 例外

```
python3 repro.py fz0142 data "cs_create_avatar_success" "logout" "cs_keep_alive"
```

和 D8 同一個例外（`Avatar#method_missing` → `remove_all_event_listener` for nil），差在觸發點：D8 是錯誤次數到上限斷線，`unbind` 呼叫 `do_logout`，例外沒人接，原版整個程序結束；這裡是 `logout` 命令經過 `ULServer#do_command`，例外被它的 `rescue` 接住，原版繼續服務，之後的 `cs_keep_alive` 也有回覆。1abd065 的 Rust 兩種都結束程序。745d88b 起已一致。

### D21 Raid、Game、RaidData、RaidChat、Match 的欄位不足

```
./trunc_probe.sh                      # 新快照 raid.db，重現 Raid 與 RaidData 的兩個命令
python3 trunc_sweep.py fz0031 raid-data   # 每個命令送空內容與少一位元組，列出不同的
```

`trunc_sweep.py` 對 12 個服務的每個命令各送「空內容」與「完整內容少最後一個位元組」，兩份原版一致而 Rust 不同的只有這幾個（0059eca）：

| 服務 | 命令 | 送法 | 原版 | Rust |
| --- | --- | --- | --- | --- |
| Raid、Game、RaidData | `cs_avatar_use_item(inv_id)` | 空、少一位元組 | `sc_error_no(72)` | 不回 |
| RaidData | `cs_request_profound_hash(id)` | 空、少一位元組 | `sc_error_no(109)` | 不回 |
| RaidData、RaidChat | `cs_update_boss_hp(prf_id, now_dmg)` | 少一位元組 | `sc_update_boss_hp(prf_id=1, damage=0)` | 不回 |
| Match | `cs_create_room(name, stage, rule, option, level)` | 少一位元組（沒有 level） | `sc_error_no(3)` | 不回 |

Lobby、Data、Quest、Chat、Watch、RaidRank、GlobalChat 沒有不同（D3 已修好的部分維持一致）。

### D22 Match 檢查行動力時的 Avatar#refresh（e7d6f69）

```
./achi.sh RUSTBIN fz0045 match cs_achievement_clear_check "cs_add_quickmatch_list 2" cs_achievement_clear_check
./achi.sh RUSTBIN fz0045 match cs_achievement_clear_check "cs_create_room s:fz 0 0 0 0" cs_achievement_clear_check
```

`achi.sh` 用 `raid.db` 重新啟動三套伺服器後依序送出。快照裡有 `end_at` 已過的活動成就（288、429，到期 2026-12-04 00:00），所以這是和時間有關的重現：要有已過期的成就才看得到。

- 原版 `match_controller.rb` 的 `cs_add_quickmatch_list`、`cs_create_room`、`normal_join`、`cpu_join`、`cpu_quickmatch_join` 都呼叫 `@player.current_avatar.duel_check_energy(ap)`，而 `model/avatar.rb` 的 `duel_check_energy` 第一行是 `self.refresh`。`current_avatar` 與 `@avatar` 都是 `@player.avatars[0]`，同一個物件，所以 Sequel 的 refresh 清掉了 `achievement_inventories` 的快取。
- 第一次 `cs_achievement_clear_check` 裡 `check_time_over?` 把過期成就改成 `state=2`、`avatar_id=0`（移出這個角色），但快取裡的陣列還有這兩筆。中間沒有 refresh（例如換成 `cs_room_friend_check`）時兩邊都照快取回覆，一致。中間有上面任何一個命令時，原版第二次檢查重讀資料庫，`sc_update_achievement_info` 不含 288、429；Rust 仍列出它們（狀態 2）。
- Rust `services/matching.rs` 的 `duel_check_energy` 只 `SELECT free_duel_count, energy`，沒有呼叫 `Achievements::refresh`（Lobby 的 `live_avatar.rs` 有這個機制，Match 沒用到）。6e5a283 也一樣，與 memcache 快取的修改無關。

### D24 Auth 的 SIGTERM 關機處理（2ee927b；d5b57a22 已修）

```
./d24b.sh /tmp/fz/seed4.db 101 0-2 auth    # Auth 隨機序列後印出狀態不為 0 的玩家：執行中、TERM 之後、各自用關機後的資料庫重啟之後
./d24c.sh 2                                # 接著用資料庫裡玩家 2 的 session_key 不經 Auth 直接協商進 Lobby
```

- 執行中三套相同：`2|1 3|1 4|1 210|2 211|2 212|2`（隨機序列裡 Auth 登入過、沒有走到登出的玩家）。
- TERM 之後：兩份原版不變；Rust 全部為 0。原版 `ruby-auth.out` 有 `player.rb:287:in auth_off_all` → `authserver.rb:213:in exit_server` → `ulserver.rb:32:in block in setup` 的 `ThreadError: can't be called from trap context`（Ruby 2.0 起 trap 裡不能拿 Mutex；Sequel 的 dataset 快取要拿）。Lobby、Quest 等其他服務的 `exit_server` 逐一 `logout` 線上玩家是成功的（`d24.sh SNAPSHOT USER lobby|quest`：三套的 `logout_at` 都寫入），只有 Auth 的整表更新失敗。
- 重啟後：原版 Auth 啟動時呼叫 `auth_off_all`，ST_AUTH 被清掉，但 `2|1 3|1 4|1`（ST_LOGIN）留著；Rust 沒有。`d24c.sh`：原版用舊 `session_key` 直接 `negotiation` 進 Lobby 成功（`nego_cert`、`login_cert`、登入獎勵…），Rust 失敗。
- 這是原版在本環境 Ruby 2.7.8 下的實際行為；若以 Ruby 1.9（trap 內可用 Mutex）為準則兩邊一致。是否照做請改寫方決定。
- d5b57a22 重驗：TERM 後三套都留 `2|1 3|1 4|1 210|2 211|2 212|2`，各自重啟後兩邊都剩 `2|1 3|1 4|1`；`d24c.sh` 兩邊都能用舊 `session_key` 進 Lobby。一致。

### D25 Match、Game 的 SIGTERM 關機處理（d5b57a22）

```
./d25.sh /tmp/fz/seed4.db                                       # 只對三套的 Match 送 TERM，印關機前後的 channels.state
./termrun.sh term1p pvp /tmp/fz/pvp.db 10 100 102 104 106       # PvP 對戰中途對三套全部服務送 TERM（FZ_DROP=term），比對關機後資料庫
```

- Match：關機前三套 `channels.state` 都是 0；TERM 後兩份原版仍是 0，Rust 是 1。原版 `ruby-match.out`：`channel.rb:110:in shut_down` ← `matching.rb:46` 的 `ThreadError: can't be called from trap context`，`super`（逐一登出線上玩家）也沒有執行。
- Game：4 組 PvP 都一樣。原版 `ruby-game.out`：`avatar.rb:3801:in duel_energy_use` ← `game_controller.rb:363:in do_logout` ← `ulserver.rb:230:in exit_server` 的同一個 `ThreadError`，資料庫沒有變化。Rust：後加入的一方（fz0101、0103、0105、0107）`avatars.free_duel_count` 3 → 2，先建房的一方 Game 連線多收到 `sc_error_no(4)`。
- 同樣在對戰中途 TERM 的任務（fz0002–0005，duel.db）與 Raid（fz0023–0026，raid.db）三套資料庫一致：這兩個服務的登出在碰到資料庫之前沒有可觀察的效果。
- 和 D24 一樣，這是原版在 Ruby 2.7.8 的實際行為（Ruby 1.9 的 trap 裡可以拿 Mutex）。是否照做請改寫方決定。

### D26 關機時仍連著 Auth 的玩家（f92d3c13）

```
./termsweep.sh tsw2 /tmp/fz/seed4.db fz0005 lobby data quest chat match game watch raid raid-chat raid-data raid-rank global-chat
./d24.sh /tmp/fz/seed4.db fz0005 lobby      # 單一服務版：fz0005 連著 Auth 與 Lobby 時對三套全部服務送 TERM
```

- f92d3c13 的 D25 修正（關機期間第一次碰資料庫就結束程序）讓 Match 頻道與 PvP 對戰中關機都和原版一致（`d25.sh`：三套 `channels.state` 都留 0；`termrun.sh` PvP 4 組、任務 2 場、Raid 2 場一致；D24 `d24b.sh` 一致）。
- 但 12 個服務各跑一次（玩家同時連著 Auth 與該服務）全部出現新的不同：兩份原版 `players` 該列 `state` 0、`logout_at` 是關機當下；Rust `state` 1、`logout_at` 留在快照的 2026-12-03。d5b57a22 時三套一致（`tsw1`）。
- 原版過程：Auth 的 `exit_server` 在 trap 裡 `Player.auth_off_all` 丟 `ThreadError`，例外離開 `EM.run` 時 EventMachine 對還開著的連線呼叫 `unbind`；`AuthServer#unbind` 不在 trap 裡，`@player.auth_off`、`@player.logout` 都成功（`AUTH_SV13001.log` 有 `Player: Logout id:7`、`[online num] 0`、`Connection unbind`，沒有 `log writing failed`）。D24 的 `d24b.sh` 裡那些玩家關機時已經沒有連線，所以留下 1／2／3。
- `dbdiff.py` 把 `players.state`／`logout_at` 當成時間或狀態欄位略過，這一項要看 `d24.sh` 印的那一列。
- Game 也一樣（`termrun.sh term2p pvp /tmp/fz/pvp.db 10 100 102 104 106`，f92d3c13；`FZ_WATCH=1 … term3w … 11 100 102 104` 加觀戰者）：PvP 對戰中途 TERM，原版 `match_logs` 那一列 `state` 3、`turn_num` 1（`GameServer#unbind` → `logout` → `do_logout` 在 trap 外再跑一次，`abort_match` 成功），Rust `state` 1、`turn_num` 0。兩名對戰者與觀戰者的 `players` 也是上面的情形（原版 0 與關機時間，Rust 1 與舊時間）。對戰與觀戰串流三套相同。d5b57a22 時 `match_logs` 一致（當時 Rust 的差異是 D25）。

### D27 TERM、INT 以外會結束程序的訊號（d5b57a22、f92d3c13）

```
./sigsweep.sh sig1_USR1 USR1 /tmp/fz/seed4.db fz0005 match game     # 也可換 USR2、ALRM；lobby 等其他服務相同
```

- `sigsweep.sh`：fz0005 連著 Auth 與指定服務時，對三套全部服務送指定訊號，4 秒後列出還活著的程序與當下的 `players` 那一列（`pre.txt`），之後再用 TERM 收掉。
- INT：三套都結束、玩家都被登出，一致。HUP、QUIT、PIPE：三套都不結束（`nohup` 啟動忽略 HUP；QUIT、PIPE 兩邊都不理會），收尾前那一列三套相同。
- USR1、USR2、ALRM：三套都結束；原版 `AUTH_SV13001.log` 在訊號當下有 `Player: Logout id:7`、`Connection unbind`，`players` 為 0 與當下時間；Rust 為 1 與舊時間。d5b57a22（`sig2_USR1old`）與 f92d3c13 都是這樣。
- 這幾個訊號正式環境不常用，是否照做請改寫方決定。

### D28 資料庫被鎖住時的等待時間（f92d3c13）

原版 `Sequel.connect("sqlite://...")` 沒給 `:timeout`，sequel-4.49.0 `adapters/sqlite.rb:113` 用 `db.busy_timeout(opts.fetch(:timeout, 5000))`，所以 SQLite 忙碌時等 5 秒就丟 `SQLite3::BusyException`。Rust `server-rs/crates/unlight-server/src/db/mod.rs` 的 `connect_with` 設 `.busy_timeout(Duration::from_secs(10))`。13 個服務共用同一個 SQLite 檔，任何一方（或外部腳本）持有寫鎖 5 到 10 秒時，原版這段時間內的指令失敗，Rust 照常完成。

重現（`lockrun.sh`、`dblock.py`：difffuzz 開始 6 秒後，另一個行程對三套資料庫同時 `BEGIN EXCLUSIVE` 並持有 7 秒）：

```
FZ_RSBIN=.../unlight-server ./lockrun.sh lk1 /tmp/fz/seed4.db 6 7 --seed 401 --players 0-2 --steps 30 --services lobby --malformed 0 --exclude cs_draw_lot,cs_clamps_click
```

鎖在 09:49:47.6 取得、09:49:54.6 放開。fz0000 第 13 步 `cs_create_avatar`：兩份原版都沒有回覆，Lobby log 在 09:49:53.07 記 `FATAL ... SQLite3::BusyException: database is locked`；Rust 在 09:49:54.74 放鎖後完成建角，回 `sc_create_avatar_success` 等訊息，資料庫多出角色、卡片、道具、成就等 90 列。同樣參數改持有 3 秒（`lk2`）：原版沒有 BusyException，三套都等到放鎖後完成；剩下的差異是登入獎勵亂數（difffuzz 沒有固定 `login_at`）帶出的卡片編號，與鎖無關。超過 10 秒的情況沒有跑（fuzzlib 的 barrier 只等 8 秒）。修正方向：`busy_timeout` 改成 5 秒。

### D29 半關閉時送出的回覆數（6382a7a9）

原版 `ULServer#receive_data` 在同一次讀取裡執行完所有指令，回覆以每次 `send_data` 一頁排進 EventMachine 的輸出佇列。下一輪事件迴圈先寫一次（eventmachine-1.2.7 `ext/ed.cpp:1080`：`// Max of 16 outbound pages at a time`，`writev` 最多 16 個 iovec），再讀到 EOF，`unbind` 並關閉連線，佇列裡剩下的回覆丟掉。Rust 會把全部回覆寫完才關閉。指令的副作用兩邊相同（Lobby log 都執行了 100 次 `cs_request_achievement_info`），只有送到用戶端的回覆數不同。

重現（`pipeprobe.sh`、`pipeprobe.py`：Lobby 登入後，把 N 個指令（`cs_request_achievement_info`、`cs_event_serial_code`、`cs_keep_alive` 輪流）一次寫出，接著 `shutdown(SHUT_WR)`，讀到伺服器關閉為止）：

```
FZ_RSBIN=.../unlight-server ./pipeprobe.sh /tmp/fz/seed4_nb.db fz0013 "half 15 3" "half 18 3" "half 60 3"
```

N=15：三套都收到 15 則。N=18：原版 16 則，Rust 18 則。N=60：原版 16 則，Rust 50 則（序號錯誤超過 20 次後不再回覆，所以不是 60）。N=300（fz0012）：原版 16 則，Rust 221 則。

同一批指令最後接 `logout`（伺服器自己 `close_connection`）時，三套都是 0 則（`lo` 模式），Rust 這部分已照原版；`logout` 隔 0.5 秒才送時三套都收到全部回覆（`lo2`）。Flash 用戶端不會半關閉，影響只在自寫的用戶端或代理。

### D30 檔案描述符上限（b62644b4）

原版 13 個入口檔（authentication.rb、lobby.rb 等）都在 `EM.epoll` 前呼叫 `EM.set_descriptor_table_size(10000)`。eventmachine-1.2.7 的 `set_rlimit_nofile` 把軟上限設成 10000（超過硬上限時也試著提高硬上限，沒有權限就不會成功）。Rust 沒有對應的設定，沿用啟動時的上限。

重現（`fdflood.sh`、`fdflood.py`：三套在 `ulimit -Sn 1024`（硬上限 20000）下啟動，對 Lobby 開 1100 條閒置連線，同時讓 fz0019 登入 Lobby 並送 keep-alive，之後關掉閒置連線再試一次）：

```
FZ_RSBIN=.../unlight-server ./fdflood.sh 1024 1100
```

`/proc/PID/limits`：兩份原版的 Lobby 是 10000／20000，Rust 是 1024／20000。連線開著時，兩份原版登入成功；Rust 登入失敗，log 是 `LobbyServer: accept failed Too many open files (os error 24)`。關掉閒置連線後三套都能登入。用 `ulimit -n 1024`（軟、硬上限都是 1024）啟動時，原版也提高不了，三套都失敗，結果一致。修正方向：每個服務啟動時照 EM 的做法把軟上限設成 10000。

### D31 新資料庫啟動（b62644b4）

原版 `QuestServer.setup` 等四個服務呼叫 `CharaCardDeck::initialize_CPU_deck`，內容是 `CpuCardData.all.each do |ccd| ... Player.get_cpu_player.current_avatar ... end`。`cpu_card_datas` 是空的時迴圈不執行，不會碰 CPU 玩家。Rust `db/duel_load.rs` 的 `initialize_cpu_decks` 一開始就找 CPU 角色，找不到時插入 CPU 玩家並 bail，程序結束。另外 Rust 開資料庫用 `create_if_missing(false)`，原版 Sequel 的 SQLite 會自己建新檔。

重現：
- `bootseq_rb.sh`／`bootseq_rb.sh empty`：原版逐一啟動 13 個服務，資料庫檔不存在或是 0 位元組。兩種情況 13 個都在聽埠，`players` 0 筆。
- `bootseq.sh`／`bootseq.sh empty`：Rust 逐一啟動。檔案不存在時 13 個都失敗（`(code: 14) unable to open database file`）。0 位元組時 auth、lobby、data、chat、match、raid-chat、raid-data、raid-rank、global-chat 啟動，quest、game、watch、raid 結束。
- `bootdb.sh /tmp/fz/empty.db`：三套同時啟動。原版兩份 13 個都在聽；Rust 除了上面四個，chat、game、match 也因 `table ... already exists` 結束（stack.sh 的 `chan` 先建了 0 位元組檔，所以 Rust 不是開檔失敗）。
- 資料庫檔是亂碼（`bootdb.sh /tmp/fz/garbage.db`）或 memcached 沒開（`bootmc.sh`）：三套 13 個服務都起不來，結果一致。

只影響全新安裝；正式資料庫裡有 CPU 資料時兩邊都正常。

### D32 新增列的時間戳記先後（cafee856）

原版每個 model 都寫成：

```
before_create do
   self.created_at = Time.now.utc
end
before_save do
   self.updated_at = Time.now.utc
end
```

Sequel 4.49 的 `save` 先呼叫 `before_save`，再呼叫 `before_create`，各自取一次 `Time.now`，所以新列的 `updated_at < created_at`（差幾十微秒）。`Profound.get_new_profound_for_map`／`_for_group` 在 `Profound.new do |pr| ... pr.close_at = Time.now.utc + data.ttl.to_f*60*60 ... pr.save end` 裡先算 `close_at`，所以 `close_at − ttl < updated_at < created_at`。Rust 這些欄位用同一個值。

重現：
- `chanrun.sh ts1 "" /tmp/fz/seed4_nb.db --seed 801 --players 0-19 --steps 40 --services lobby,data,quest,raid-data,raid-chat --malformed 0 --exclude cs_draw_lot,cs_clamps_click`，然後 `python3 tsorder.py /tmp/fz/runs/ts1 "2026-12-05 13:"`（第二個參數是這次執行開始的時間）。結果：comeback_logs 15 列、invite_logs 13 列、friend_links 1 列、profound_comments 80 列。兩份原版全部是 `created_at > updated_at`，Rust 全部相等。quest_clear_logs 在原版的 `QuestClearLog.new` 區塊裡自己設定兩個欄位，三套都相等，一致。
- 渦（第二十四輪的 `profdist.sh`）：原版例子 `close_at 13:03:56.015840`、`created_at 12:33:56.015988`、`updated_at 12:33:56.015970`；Rust `13:03:55.204711`、`12:33:55.204711`、`12:33:55.204711`。0.5 小時的渦用 `round((close_at − created_at) 小時)` 算出的 0／1 比例因此不同（第二十四輪，Rust 對 ruby2 p = 0.004）。
- 其他執行（`ch_none`、`ch2_dup`、`mf1`，`tsorder.py DIR "2026-12-05 0"`）中，同樣不同的表還有 avatars、chara_card_decks、event_quest_flag_inventories、part_inventories、card_inventories、item_inventories、achievement_inventories、avatar_quest_inventories。
- 既有列在執行中有沒有被改到 `updated_at`（`tstouch.py SNAP DIR`，比快照）：ts1、ch2_dup、ch2_wrong、ch_none、mf1 每張表被改到的列 id 集合三套相同；只有 mb2（memcached 每 4 秒重啟）有 2 列不同，是第十八輪記錄過的時序差異。

### D33 閒置連線檢查用哪一個時鐘（f46ea273）

原版 `ulserver.rb`：`regist_connection` 與 `cs_keep_alive` 設 `@last_connect = Time.now`；`check_connection_sec`（Match、Game 每 6 秒一次）比 `s.last_connect < time_now - GAME_CHECK_CONNECT_TIME_INTERVAL`（180 秒），兩邊都是牆上時鐘。Rust `services/matching.rs`、`services/game.rs` 的 `last_connect` 是 `std::time::Instant`，判斷用 `t.elapsed() > 180 s`。正常情況兩者一樣，系統時鐘被調整時就不同。

重現（`clockjump.sh`、`clockjump.py`；stack.sh 的 `FZ_FAKETIME` 用 libfaketime 只調牆上時鐘，`FAKETIME_DONT_FAKE_MONOTONIC=1`）：fz0050 登入 Match、Game、Lobby，前 25 秒每 10 秒送 keep-alive，之後只讀不送；第 30 秒把伺服器時鐘調 ±600 秒。

```
FZ_KA_STOP=25 FZ_END=260 ./clockjump.sh 600 fz0050 match game lobby
FZ_KA_STOP=25 FZ_END=260 ./clockjump.sh -600 fz0050 match game lobby
```

切斷時間（跳動後幾秒）：

| | 原版 | Rust | 原版二 |
| --- | --- | --- | --- |
| +600 秒 | Match 24、Game 19 | Match 203、Game 203 | Match 24、Game 24 |
| −600 秒 | 260 秒內都沒切 | Match 209、Game 209 | 260 秒內都沒切 |

原版紀錄：`GameServer: [unbind] last_connect:2026-12-05 13:28:53 +0000`（跳動後的時鐘為 13:39）。Lobby 沒有這個檢查，三套都不切。持續送 keep-alive 時（每 10 秒）三套都不切，這部分相同。

### D34 Player 的驗證（38c8a2a1）

重現（`saltprobe.sh`；`SALTSQL` 換成 `substr(salt,1,7)` 也一樣）：快照把 fz0000–fz0009 的 `salt` 設成 NULL，fz0000 送 `auth_start` 後再送一個假的 `auth_get_matcher`。

| | 原版（兩套） | Rust |
| --- | --- | --- |
| auth_start 後 | 沒有回覆；state 0、penalty 0 | `auth_return`；state 2 |
| auth_get_matcher 後 | 沒有回覆；state 0、penalty 0 | `sc_request_reregist`；state 2、penalty 2 |

`uniqueness_of :name` 也一樣：兩個同名玩家時原版每次存 `Player` 都會驗證失敗（這部分還沒實跑）。

### D35 players.server_type 是 NULL 時的好友查詢（38c8a2a1）

重現：`nullsweep.sh players` 的 `nl_players_server_type`（fz0000–fz0009 的 `server_type` 設 NULL，seed 841），fz0009 在 Lobby 第 14 步送 `cs_achievement_clear_check(0)`：原版兩套只回成就列表（37 的 state 0），Rust 先回 `sc_get_item(5823, 3)`、`sc_achievement_clear(37, 3, 3, 1, 0)`、`sc_add_new_achievement(38)`，資料庫多一筆 item_inventories 與 achievement_inventories。其他用 `server_type` 過濾的查詢（`get_link`、`get_all_link`、`get_link_offset` 等）在 NULL 時都該是 `IS NULL`。

### D36 avatars 整數欄位 NULL（fec02d6a）

重現：`nullsweep.sh avatars`（`recheck34.sh` 的後半；fz0000–fz0009 該欄設 NULL，seed 841，20 條 25 步序列），結果 `nullsweep_avatars_fec02d6a.txt`，各欄執行在 `/tmp/fz/runs/nl_avatars_COL`。原版兩套一致、Rust 不同的步驟：

| 欄位 | 命令（玩家、步驟） | 原版 | Rust |
| --- | --- | --- | --- |
| level、win、quest_flag | Lobby `cs_achievement_clear_check`（fz0007 第 0／19／23 步、fz0009 第 14 步） | 只有第一個 `sc_update_achievement_info` | 多送成就列表、`sc_add_notice`；fz0009 達成成就 37 |
| energy | Quest `cs_get_quest(3004, 11)`（fz0006 第 17 步） | 無回覆 | `sc_error_no(1)` |
| quest_inventory_max | 同上 | 無回覆 | 3 個 `sc_get_quest` 加 `sc_error_no` |
| quest_point | Quest `cs_quest_abort`（fz0002、fz0004、fz0006） | `sc_deck_state_update` | 再加 `sc_quest_finish` |
| sale_type | Lobby `cs_request_sale_limit_info`（fz0007、fz0009） | 無回覆（`sc_update_sale_rest_time(nil, …)` 打包時丟 TypeError） | `sc_update_sale_rest_time` |

不算差異的：`name`、`server_type`、`sale_limit_at` 那幾步只是兩個玩家同時拿道具時 `inv_id` 5823／5824 對調，以及登入獎勵亂數。其他欄位（gems、exp、energy_max、recovery_interval、current_deck、lose、draw、point、free_duel_count、friend_max、part_inventory_max、quest_clear_num、exp_pow、gem_pow、quest_find_pow、favorite_chara_id、floor_count、last_recovery_at、created_at、updated_at、player_id）在這個工作量下沒有差異。D34、D35 在 fec02d6a 重驗通過（`saltprobe.sh` NULL 與 7 字元三套都無回覆、state／penalty 0；players.salt／server_type／penalty／state 掃描 0 差異）。

### D37 其他資料表的 NULL（1990ea30）

資料（`d37data.sh`，`FZ_ALLREC=1` 讓 difffuzz 把每一步都記下）：`verify/fuzz/d37data/`，每個案例有全部步驟 `steps.jsonl`、兩套原版全部服務的紀錄檔 `ruby_logs/`、`ruby2_logs/`，以及 `seed4_rows_fz0006_fz0007.txt`（快照中兩名玩家的 players、avatars、chara_card_decks、avatar_quest_inventories 列）。任務 status 這例在重跑中重現：第 16 步 `cs_quest_abort(1, 4)` 時原版在 `sc_deck_state_update` 打包 nil 丟例外（紀錄 `[sc_quest_deck_state_update] [1, nil, 0, 0, 0]`），第 17 步 `cs_get_quest` 原版沒有例外、正常回 `sc_error_no(30)`。牌組 avatar_id 那例原版 Lobby 例外是 `avatar.rb:1475 update_check` 的 ``undefined method `level' for nil``，但三套哪一套會走到是不確定的，撤回。

同名玩家：`players.name` 在資料庫上有 UNIQUE 索引，做不出同名玩家；同名角色（`dupname.sh`，4 個角色改成同名，30 步）三套 0 差異。

重現：`nullsweep.sh TABLE`（`FZ_COLS` 指定欄位；fz0000–fz0009 的資料列該欄設 NULL，seed 841），例如 `FZ_COLS=state ./nullsweep.sh item_inventories`、`FZ_COLS=status ./nullsweep.sh avatar_quest_inventories`、`FZ_COLS=avatar_id ./nullsweep.sh chara_card_decks`（`recheckA.sh`）。

| 欄位 | 命令 | 原版（兩套） | Rust |
| --- | --- | --- | --- |
| item_inventories.state | RaidData `cs_avatar_use_item(1)`、`(4)`（fz0000 第 2、23 步） | `sc_error_no(72)` | 無回覆 |
| avatar_quest_inventories.status | Quest `cs_get_quest(3004, 11)`（fz0006 第 17 步） | `sc_error_no(30)` | 無回覆 |
| ~~chara_card_decks.avatar_id~~（撤回：重跑時第一套原版照常登入、Rust 與第二套原版停在 `login_cert`，是不確定的，見下） | fz0007 登入 Lobby | — | — |
| card_inventories.chara_card_id | Lobby `cs_avatar_buy_chara_card(3, -1, 10)`（fz0009 第 3 步） | 無回覆 | `sc_error_no(20)` |
| friend_links.relating_player_id／related_player_id | RaidData 登入，以及 `cs_request_update_inventory`（任何參數，fz0000、fz0001、fz0008） | 登入只有 `nego_cert`、`login_cert`；`cs_request_update_inventory` 無回覆 | 登入多送 `sc_resend_profound_inventory_finish`；每次 `cs_request_update_inventory` 都回 `sc_resend_profound_inventory_finish` |

掃描範圍（fec02d6a，`nsA.sh`、`nsB.sh`，結果 `nullsweep_tables_*_fec02d6a.txt`）：item_inventories、part_inventories、chara_card_decks、avatar_quest_inventories、achievement_inventories、card_inventories、chara_card_slot_inventories、avatar_notices、friend_links 的每個欄位（created_at／updated_at 除外；NOT NULL 欄位設不了）。其他欄位只有 `inv_id` 對調（同時拿道具）與登入獎勵亂數。`card_inventories.chara_card_id`、`friend_links` 兩個玩家欄在 fec02d6a 也有差異（`cs_avatar_buy_chara_card` 原版不回、Rust 回 `sc_error_no`；RaidData 登入與 `cs_request_update_inventory` 原版不回、Rust 回 `sc_resend_profound_inventory_finish`），在 1990ea30 重跑後仍不同，已併入上表（`recheckB.sh`）。D36 在 1990ea30 重驗通過（7 個欄位的命令三套相同）。

### 第三十輪（c0c9197d、78b3098f、f5aaee46）

- D37 重驗：`recheck37.sh`（四個欄位加上已撤回的牌組 avatar_id）在 c0c9197d、78b3098f 三套相同（只剩登入獎勵的隨機寶石數）。
- 大廳角色劇本（scenarios 表原本是空的，這區從沒測過）：`mk_scen_db.py SRC DST SEED` 隨機產生劇本（對話、Panel、標籤、`=`、FlagCheck、FlagSet、Jump、GiveItem，參數混用字串、符號、整數、nil、true/false、陣列，CRLF、最後一行沒換行），另有角色專屬劇本與 scenario_flag_inventories。`scen.sh`（替代堆疊，Lobby，三個劇本命令加權 25，登入時間設成現在避開登入獎勵）6 個快照各 50 名玩家 30 步，約 5,700 步劇本命令，c0c9197d 與 f5aaee46 都 0 差異、資料庫逐列相同。原版例外涵蓋 `flasg` 拼錯、`flag_set_lobby_chara` 不存在、GiveItem 參數個數錯、`times` 對陣列、Panel 元素是 false 等。
- 啟動探測 `startprobe.sh SNAP SERVICE TAG [TERM秒數] [等待秒數]`：只啟動一個服務（原版用第五套 stage `/tmp/fz/ruby5`、memcached 11217；Rust 用 `/tmp/fz/rustdb5`、memcached 11218），記錄埠何時打開、結束狀態，並摘要資料庫。CPU 玩家沒有角色（`cpu_noav.db`）時 Game、Raid 兩邊都建 1614 組 avatar_id NULL 的牌組後開埠，資料庫逐列相同；沒有 CPU 玩家（`cpu_none.db` 名稱衝突、`cpu_none2.db` 改名後 Avatar.regist）Game、Raid、Quest 兩邊都以狀態 1 結束、資料列相同。啟動途中 TERM 找到 D38。TERM 在 1 秒（原版還在載入程式、trap 未設）原版以 143 結束，Rust 沒有載入期，不列為差異。
- Raid NULL 掃描（`nsR.sh`，raid_shared.db，players 25..34，profound_inventories 與 profounds 每個欄位）：只有 D39；其他欄位只有登入獎勵的隨機列。
- 事件處理器先出錯再繼續（`evraise.sh`：evraise.db 讓 fz0000–fz0019 一半的任務 status、三分之一的道具 state 是 NULL，Quest/Lobby/Data 80 步、任務命令加權）：3 條種子 0 差異。
- f5aaee46：D38（`startprobe.sh /tmp/fz/cpu_noav.db game t 10`，Rust 也會留下半組）、D39（`FZ_COLS=score nullsweep.sh profound_inventories`）都一致。劇本測試 6 個快照在 f5aaee46 重跑 0 差異；`broad24.sh`（Lobby、Data、Quest、GlobalChat、Chat、RaidData、RaidRank、RaidChat，畸形 0.1 與截斷，50 名玩家 40 步 × 3 種子）0 步差異，資料庫只差登入獎勵的隨機列。

### 第三十一輪（b49eeeba：交易、require_modification、並行啟動）

- 交易失敗：`mk_trig_db.py SRC DST` 在快照加 SQLite 觸發器讓部分寫入 `RAISE(ABORT)`：新增某些道具／卡／零件／slot／任務，偶數角色寶石減少、id%3=0 角色 AP 減少（或任何寶石落在 %7=3、AP 變 0），偶數道具使用，刪偶數牌組。`trig.sh`（一般命令，4 條種子）與 `trig2.sh`（rich_nb.db，Lobby/Quest 加權買、交換、合成、拿任務、開始任務，3 條種子；`FZ_KERNEL_SRAND=7` 再 3 條）都 0 差異、資料庫逐列相同。沒開 srand 的一步不同是隨機抽到的任務 id 撞到觸發器（兩套原版也抽到不同任務），不算差異。
- 資料列在登入中被外部改動：difffuzz 新增 `FZ_MIDSQL`（第 `FZ_MIDSQL_STEP` 步前對三個資料庫下同一段 SQL，`{user}` 是玩家名）。`middel.sh`：md1 刪道具、零件、任務、成就、牌組內卡片與一組牌組，md3 改寶石、AP、free_duel_count，兩者 0 差異；md2 刪角色列，找到 D40（34 步，全是那兩個命令）。
- 並行啟動 `concstart.sh SNAP TAG`：Game/Raid/Quest/Watch 同時在 cpu_noav.db 上啟動。三次中原版一次、Rust 一次有服務因 SQLite `database is locked` 結束，Rust 一次多一組重複牌組（同時檢查到沒有牌組），屬時序；其餘結果相同。

### 第三十二輪（bbea24e4：快取與物件生命週期）

- 重跑（`reg26.sh`）：middel md1–md3（D40 已一致）、trig2 加 srand 兩條、evraise 兩條、broad24 三條、recheck37、D39，全部 0 差異；broad24 與 D37 欄位那幾步不同都是登入獎勵隨機（inv_id 位移、寶石 +50、隨機卡）。劇本 3 個快照 0 差異。
- 快取 refresh 時機（`cachems.sh`，`multisvc_alt.sh` 讓同一角色同時在 Lobby、Quest、Data、RaidData 操作，rich_nb.db，買東西、使用道具、交換、合成、任務、牌組、零件加權）：3 條種子 0 步差異；資料庫一列不同是隨機抽到的任務 id。
- 名稱特殊字元（`mk_names_db.py` 把 fz 角色名改成含 `\`、`\\`、`\0`、`\1`、`\&`、`'`、`%`、`_`、`,`、`"`、`#{1}`、`%s`、`\k<a>` 的名稱；`names.sh` 用 `FZ_EXTRA_STRS=names_strs.json` 把這些名稱放進字串池，名稱相關命令加權）：Lobby/Data/Chat/GlobalChat 兩條、Raid 系列一條，0 差異。
- 布林欄位：`invite.sh` 讓 invite_logs.invited 存成 0、1、't'、'f'、'true'、''、NULL、'false'、2、'0'，被邀請的十名玩家建角色：兩邊都只把整數 0 與文字 '0' 那幾列當成未邀請（設為 1、送邀請道具），其餘不動，回覆與資料庫相同。`boolsweep.sh`（nullsweep 加 `FZ_VAL`）把 profound_inventories.found/defeat、profounds.set_defeat_reward（Raid 快照）、event_cards.filler（全部，Quest）設成 0、1、't'、'f'、'true'、''、2：28 次 0 步差異，資料列差異只有登入獎勵。

### 第三十三輪（93f83fae：時間解析、socket 讀取、重新登入）

- 時間欄位（`timesweep.sh [raid]`，`FZ_KERNEL_SRAND=7` 讓登入獎勵固定）：fz 玩家的 players、avatars（含 created_at/updated_at）、道具、零件、成就、任務、通知的時間欄同時設成 17 種形式之一：'2026-12-01'、'2026/12/01 10:00:00'、'12/01/2026'、'Dec 1 2026 10:00'、ISO T/Z、'+0900'、'2026-02-30'、'25:61'、'20261201'、'abc'、''、整數 epoch、浮點 epoch、2099、1970、'H30.1.1'、'10:00'。只有浮點 epoch 不同（D41），逐欄縮小（nullsweep 的 `FZ_VAL`）確認 players 四個時間欄、avatars 三個時間欄各自都會觸發。沒開 srand 的第一次執行，登入獎勵亂數蓋掉了差異，所以時間相關的掃描要開 srand。
- socket 分段（difffuzz 新增 `FZ_SPLIT`：每個封包在同一組隨機位置切成 2–5 段，間隔 `FZ_SPLIT_GAP`（預設 0.03 秒）；`splitfz.sh`，替代堆疊，八個服務，畸形 0.05）：3 條種子 0 差異。
- 重新登入競態（`racelogin.py USER SERVICES TRIALS`／`racelogin.sh`，替代堆疊，raid.db，fz0024）：三種變化。sim：兩條連線同時登入。burst：第一條連線連送 6 個命令時第二條登入。out：登出後緊接著登入。12 個服務各 6 次，結果集合 Rust 都在兩套原版出現過的範圍內（data、chat、match、raid、raid-rank、raid-chat 的 sim 是子集，其他相同）。

### 第三十六、三十七輪（d89223ee → 5bda1318：競態收尾，改以遊戲邏輯為主）

- 第三十六輪（使用者改標準前）：PvP 雙方同時斷線的其他狀態（懲罰回合前、不帶觀戰、其他種子，`closevar.sh`）只看到 D43；雙方幾乎同時送 `logout` 命令（`PVP_CLOSE_MODE=logout`）一致；好友申請／確認／刪除／封鎖同時發生（`friendrace.py`／`friendrace.sh`，6 組 × 6 種組合）一致。D43 在 4de93743 仍在，c28dd1d3 一致。
- 第三十七輪（遊戲邏輯，5bda1318）：
  - 8 個非對戰服務的邏輯模式（`logic1.sh`／`logic1b.sh`，`FZ_LOGIC=1`、srand 7，rich_nb 與 seed4_nb 各 3 條種子，30 人 × 40 步）：0 步、0 列不同。
  - 商店／道具／配件／交換／合成／牌組集中（`logicA.sh`／`logicA2.sh`，Lobby，3 條種子 × 30 人 × 50 步）：0 差異。邏輯模式的購買改成依商品種類挑商品（`art[k]`：0 道具、1 配件、2／3 事件與武器卡、4 角色卡），成功率由 5% 提高到約 50%。
  - PvP 技能對戰（`featrun.sh 0/1 main 100-119`，20 組 × 200 步）：19 組一致，1 組是 Match 多一個 `sc_keep_alive` 的時序（屬極端）。
  - 任務打完、走地圖、刪除（`questwin.sh`，qwin.db，20 人 × 150 步）：0 組不同（1 組兩份原版本身不同），資料庫一致。
  - Raid 擊破首領（`raidkill.sh`，raid_hp1.db，8 人）：三套各擊破 3 隻，0 組不同。

### 第三十五輪（cb3425a1 → d89223ee：D42 重驗、共用 memcached、PvP 觀戰）

- D42：cb3425a1 仍在；c84648ec 只修好 10 毫秒（logout 自己排的 `sc_channel_exit_success`），2／5 毫秒房主仍什麼都收不到。`d42strace.sh`（strace Rust Match）顯示房主的 logout 在 join 處理中途才到，Rust 仍把它算進同一輪，之前排給房主的資料沒寫就關閉。d89223ee：2、5、10 毫秒房主都收到三則，20 毫秒只收到 join_ok，與原版一致（2 毫秒 12 次中 1 次什麼都沒收到，原版在 0 延遲時也出現過）。
- Ruby 與 Rust 共用同一台 memcached（`mcshare.sh`：`FZ_RSMC=11213` 讓 Rust 接 ruby3 的 memcached，同一個 namespace，互相讀對方寫的 Marshal 值；ruby4 自己一台；同時跑不共用的對照組）：Lobby/Data/Quest/RaidData 隨機序列兩條種子共用與不共用都 0 步、0 列不同；`cachems.sh` 多服務同時花費 0 步不同（資料庫兩列是隨機抽到的任務與 Raid 分數，對照組也有）。
- PvP 加觀戰（`pvpwatch_alt.sh`，pvp.db，3 組，120 步，共用與不共用）：對戰與觀戰串流三套相同，資料庫找到 D43（不共用的對照組也有，和快取無關）。用 `PVP_CLOSE_GAP=0.1` 隔開兩邊的關閉時三套一致；`PVP_CLOSE_REV=1`（先關加入者）時兩套原版本身就不一致。
- 新工具：`mcshare.sh`、`pvpwatch_alt.sh`、`pvpclose.sh`、`d42strace.sh`；`pvpfuzz.py` 加 `PVP_CLOSE_GAP`／`PVP_CLOSE_REV`；`matchrace.py` 的 `MR_DEBUG` 印出送出時間；`mrlogout.sh` 可用 `MRL_HOST`、`MRL_DELAYS`。

### 第三十四輪（9d3ce14d、89927e1d：D41 重驗、Match 房主競態、對戰中協商）

- D41 重驗（9d3ce14d）：players.login_at/created_at、avatars.last_recovery_at/created_at/sale_limit_at 各自設成浮點數，0 步不同、0 列不同。`timesweep.sh` 加 6 種形式（'4826552-08-09 12:00:00'、99999999999999、'0000-01-01'、1e20、'-0001-01-01'、儒略日 2461000.5，共 23 種），13、18–23 全部 0 差異。第一次重跑撞到另一個同時在主堆疊上跑的工作（"database is locked"、八萬列不同），全部作廢，改成 `chain28.sh`／`chain29.sh` 依序重跑。
- 建角交易（`regist.sh`，觸發器讓寫入失敗）：每一步一致，資料庫相同。
- 對戰中協商失敗、錯誤簽章登入、登出（`duelfuzz.py` 的 `FZ_DROP=nego|login|logout`，`negoduel.sh`）：多人依序跑時出現擲骰序列不同，原因是原版協商失敗後對戰留著繼續跑（log 的 `remain duel.num`），它的 AI 跟後面的對戰共用同一個 Kernel 亂數，Rust 每場對戰各自一個亂數，屬測試環境。改成每人一組新堆疊（`negoiso.sh`，加 `FZ_NEGO_KEEP_RNG`）：任務 10 人、Raid 5 人、三種模式共 45 場全部一致，資料庫也相同。
- Match 房主與加入同時發生（`matchrace.py` 加 `MR_HOST=close|exit|delete|logout` 與 `MR_HOST_DELAY`，`mrhost.sh`／`mrhost_alt.sh`，規則 0；先前 `seed4_nb.db` 的 fz0030 起牌組不符規則 1，全部 `ERROR_NO_RULE_MATCH`）：close、exit、delete 在 0 延遲時各種結果三套都有出現，Rust 的結果都在原版出現過的範圍內；50 毫秒延遲全部一致。logout 找到 D42：單一堆疊各跑 12 間房（`mrlogout.sh`）：

| 房主延遲 | 原版房主收到 | Rust 房主收到 |
| --- | --- | --- |
| 2 毫秒 | info_update + join_ok + channel_exit（12/12） | 無（12/12） |
| 5 毫秒 | 同上（12/12） | 無（12/12） |
| 10 毫秒 | 三則 7/12，前兩則 5/12 | 前兩則 10/12，無 2/12 |
| 20 毫秒 | 三則 2/12，前兩則 10/12 | 前兩則 12/12 |

  原版 `logout` 是 `close_connection`（不是 after_writing），但在 EM 的同一輪裡，那個 socket 若在 select 時已經有待送資料而被選為可寫，讀到 logout 之後仍會把全部待送資料（包括這一輪剛排的 `sc_channel_exit_success`）寫出才關；50 毫秒時待送資料早已送出，那一輪不可寫，`sc_channel_exit_success` 就被丟掉（兩邊都只收到 join_ok）。Rust 在這個範圍裡不寫出。
- 新工具：`negoduel.sh`、`negoduel2.sh`、`negoiso.sh`、`mrhost.sh`、`mrhost_alt.sh`、`matchrace_alt.sh`（`MR_DUMP` 存三套完整結果）、`mrlogout.sh`、`d41.sh`、`chain28.sh`、`chain29.sh`、`chaosduel_fz.sh`、`regist.sh`；`mrdbg.sh` 可指定規則。

## 以最新 rust-backend 重驗（第三輪）

`regress.sh`／`regress_alt.sh` 在新快照上依序重跑 D1–D20 的重現步驟；D18 用 `replay_duel.py` 在 Raid 首領戰重播，D19 用 `pvpfuzz.py --pairs 108-108 --seed 1 --watch` 重跑。

| 版本 | 一致 | 仍不同 |
| --- | --- | --- |
| 1abd065 | D1–D6、D8–D11、D13、D18、D19 | D7、D12、D14–D17、D20（新） |
| 745d88b | 再加 D14、D15、D16、D17、D20 | D7、D12 |
| dbd2b57 | 再加 D12（快取改用 memcached） | D7 |
| 0059eca | 再加 D7（見下） | 無 |

- D7：原版 Lobby 仍然卡在 42 億次迴圈；Rust 不再崩潰，但照常回覆（`cs_keep_alive` 有回）。
- D16 在 dbd2b57 的探測仍看到差別，但這是測試環境：兩邊各接一台 memcached，兩台的秒鐘相位不同；Rust 送給 memcached 的 TTL 與原版同為 10 秒，正式環境共用同一台時沒有差別，不列為差異。
- D16 共用同一台 memcached 重跑（`d16shared.sh`：原版改用 namespace `unlightr` 避免鍵相撞，Rust 接同一台）：三次都在 9.85 秒時兩邊同時失效，已一致。
- D7（0059eca，`d7.sh`，每個伺服器程序 `ulimit -v 8000000`）：送出後兩邊 Lobby 都不再回應其他玩家的登入，之後程序結束。原版約 5～30 秒內結束（stderr 沒有訊息），Rust 不到 5 秒就以 `memory allocation of 8589934592 bytes failed` 結束；兩者都是記憶體耗盡，快慢取決於配置方式與主機記憶體，不列為差異。
- D8：兩邊 Data 都結束程序（原版在連線關閉後才結束，緊接著檢查會誤以為還活著，要等幾秒再看）。

## 覆蓋範圍

- 隨機三方序列六輪，加上欄位截斷掃描、NUL 掃描、框架探測，共 52,676 步。
- 每個服務收到的命令（原版命令表，扣掉連線本身的 negotiation/login/logout/keep_alive，這些每條序列都會用到）全部打過：Auth 8、Lobby 51、Data 13、Quest 37、GlobalChat 1。
- 參數：合法值（從回覆和資料庫取得的 id、商店商品、任務 id），邊界值（0、-1、2^31-1、空字串、超長字串），錯誤狀態（未登入、沒有角色、重複、順序顛倒），格式錯誤（多餘位元組、截斷、未知命令編號、重送、NUL）。
- 每一步比較回覆封包；每輪結束比較三份資料庫（忽略 `*_at` 欄位與兩套原版本身不一致的列）。

第二輪（D14 以後）：

- 單連線隨機序列：Chat、Match、Game、Watch、Raid、RaidChat、RaidData、RaidRank 共 140 條序列（r7 80 條、r8 60 條），每個服務的命令表全部打過。
- 對戰（以 `seedduel.rb` 與 `UNLIGHT_DUEL_SEED` 固定每場對戰的亂數，兩份原版逐訊息一致）：
  - Quest 對 CPU 20 場（每場 200 步）：17 場一致，1 場兩份原版本身不同，2 場有差但用 `replay_duel.py` 重放後一致（時序）。
  - 雙人 PvP（Match 開房、加入、Game 開打）11 組：8 組一致，2 組為時序或原版本身不同，1 組因帳號沒有角色而跳過。
  - 雙人 PvP 加觀戰者 7 組（含第 108 組重跑）：4 組三方逐訊息一致（含 263–303 則觀戰訊息），1 組是中斷測試造成的懲罰差，重跑的第 108 組找到 D19。第一次跑第 108 組時觀戰訊息有一則先後不同（多重集相同、兩名玩家的訊息一致），重跑時指令序列不同沒有重現，視為時序，未列為差異。
  - Raid 首領戰 16 場（每場 150 步）：13 場一致，2 場兩份原版本身不同，1 場（fz0038）重放可重現，即 D18。
- 對戰中的差異比較以「每回合訊息多重集」為準（兩名玩家或 AI 的訊息先後是時序）。

第三輪（rust-backend 1abd065 → 745d88b → dbd2b57）：

- 技能：462 張有 4 個以上技能的角色卡（`mk_skills_db.py` 分三批，每名玩家 3 張）各打一場 160 步的 PvP，共 95 組。94 組三方一致，1 組只差在全數字的房間號碼（比對工具的正規化漏掉，不是差異），1 組帳號沒有角色而跳過。實際發動 56 種不同的技能、28 種事件訊息；隨機出牌只打到一部分技能。
  - 不能同時跑多組：原版所有對戰共用程序內同一個 Kernel 亂數，`seedduel.rb` 每開一場就 `srand`，並行的對戰會互相重設亂數；Rust 每場對戰各有一個亂數產生器。正式環境沒有固定種子，這不算差異。
- 商店、道具、合成、交換、成就：`mk_rich_db.py`（每個角色 1000 萬寶石、等級 50、各 80 個道具、20 個配件、20 張角色卡與 20 張裝備卡），Lobby 與 Data 共 100 條、每條 60 步、集中打 20 個相關命令。回覆與資料庫全部一致；過程中實際新增約 900 個道具、1,700 張卡、84 個配件、438 筆成就。第一次跑時找到 D20。
- Raid 各階段：`mk_raid_low.py` 讓首領只剩 3 HP 或 1 HP（各 17 場首領戰，32 場一致、2 場兩份原版本身不同），以及首領已被擊破（Raid、RaidData、RaidRank、RaidChat、Lobby 共 17 條序列，回覆與資料庫一致）。隨機出牌沒有在首領戰中親手擊破首領，這一項在第四輪補上。

第四輪（rust-backend dbd2b57／0059eca）：

- 首領戰中擊倒 Raid 首領：`mk_raid_low.py OUT 1`（首領只剩 1 HP），快照裡把劍與槍面數值都改成 9（三套伺服器用同一份，兩邊一樣），`raidkill.sh` 用 `FZ_GREEDY=1` 出牌（攻擊時只出符合距離的攻擊面、防禦時出防禦面）。17 場首領戰擊倒 3 隻首領：擊倒那一擊的 `sc_entrant_damaged_event`、`sc_raid_score_update`、勝利結算、擊破成就與報酬訊息三方逐訊息一致，資料庫（`profounds.state=2`、`defeat_avatar_id`）也一致（時間欄位除外）。
- Quest 對 CPU，多技能角色卡牌組（`skills1.db`，CPU 也發動技能）：29 場，23 場一致，5 場兩份原版本身不同，1 場帳號沒有角色而跳過。
- 0059eca 重跑 D1–D20 全部案例（`regress_alt.sh`、Raid 重播、PvP 第 108 組）：全部一致。PvP 第 108 組在 dbd2b57 與 0059eca 各有一次 Match 串流多一則 `sc_keep_alive`（位置在開房回覆之前，兩次分別出現在 A、B 兩邊）；單獨登入 Match 探測（`ka_probe.py`）三次都沒有，判斷是三套同時開房時的時序，未列為差異。

第五輪（rust-backend 0059eca）：

- 非法封包、斷線重連、中途重新登入（`difffuzz.py --chaos --framing --truncate --malformed 0.2`）：Chat、Match、Game、Watch、Raid、RaidData、RaidRank、RaidChat、GlobalChat 共 60 條、每條 60 步。兩步不同，都是 D21；資料庫一致。
- 每個命令的欄位不足掃描（`trunc_sweep.py`，12 個服務）：只有 D21 列出的命令。
- 重複登入推出（`pushout.py`：同一帳號在第二條連線登入，同一個或新的 Auth 工作階段，之後兩條連線都送 keep-alive）：12 個服務 24 種情況，Match 用同一個 Auth 工作階段時第二條連線收到 1 或 2 則 `sc_keep_alive`，兩份原版之間也不同（時序），其餘一致。
- Match 開房時多出的 `sc_keep_alive`：43 組 PvP 開房跑兩次（`kaburst.sh`），三套伺服器都會出現（原版 6 次、Rust 7 次、第二份原版 6 次），位置隨機。確定是時序，不是 Rust 的差異。

第六輪（rust-backend 33affe0；6737ac8 只改比對工具，伺服器程式相同）：

- D21 重驗：`truncrun.sh` 先跑 13 個服務（含 Auth）的 `trunc_sweep.py`，全部沒有不同；D21 列出的命令已和原版一致。
- 對戰中送缺欄的命令（`pvpfuzz.py` 加 `FZ_TRUNC=0.15`：每個帶參數的對戰命令有 15% 機率被砍掉最後 1、2、3、4、5、8 或 100 個位元組，三套伺服器收到同樣的截斷）：10 組 PvP 共 222 個截斷命令（各種出牌、方向、移動、換角色），三方逐訊息一致。
- 多人同時廣播（`bcast.py`）：60 名玩家同時連 Chat 與 GlobalChat，20 回合，每回合用同一道屏障讓所有人同時送出，共 41,100 則收到的訊息。以每名玩家收到的訊息多重集比較：沒有差異，兩份原版之間也沒有不同。
- 逐技能出牌（`featrun.sh`）：牌組技能的條件（距離、卡種）決定每個出牌階段要出的面，移動階段依回合把距離調到 1、2、3。三批各 12 組 3 對 3：對戰訊息三方一致，Match 串流只差 `sc_keep_alive` 的位置（時序，見第五輪），共發動 123 種技能。
- 技能全覆蓋（`mk_cover_db.py`＋`coverrun.sh`）：以貪婪集合覆蓋挑出能帶來最多「尚未發動的 feat_no」的角色卡（含怪物卡、重生卡），讓每名玩家帶一張打 1 對 1。`FZ_FEAT_PLAN=1` 依原版 `model/feat.rb` 的條件語法（`S3+` 合計以上、`S3-` 合計以下、`S3` 恰好數值、`S3*2` 數張、`W`、`[SA]`）從手牌挑出精確的面；快照把一般行動卡的數值改成 1–6。第一版只靠字母猜「哪個階段檢查」，很多技能（例如 `因果の糸` 的 `E1+` 其實在移動階段檢查、`因果の幻` 的 `M1+` 在攻擊階段）一直打不到；`feat_phase.py` 從原版 `rule/event/chara_card_event.rb` 的 `Check*FeatEvent` 掛鉤（`move_card_add_action`／`attack_card_add_action`／`deffence_card_add_action`）經 `check_*_feat` 對回 `FEAT_*` 編號，得到 439 個 feat_no 的檢查階段（`FZ_FEAT_PHASE`）。

  | 批次 | 版本 | 場數 | 三方一致 | 累計發動的 feat_no |
  | --- | --- | --- | --- | --- |
  | ft0–ft2（3 對 3） | 33affe0 | 36 | 全部（Match 只差 `sc_keep_alive`） | 123 |
  | cv0–cv2（1 對 1，字母猜階段） | 33affe0 | 79 | 全部 | 237 |
  | cv3a | 6e5a283 | 25 | 全部 | 259 |
  | cv4a–cv6b（依原版事件表的階段） | 6e5a283 | 124 | 全部 | 375 |
  | cv7a–cv10a | 6e5a283–76890a8 | 98 | 全部（Match 只差 `sc_keep_alive`） | 410 |
  | cv11a–cv25b（見下） | e6b03bb–72d44cc | 150 | 全部（Match 只差 `sc_keep_alive`） | 433 |
  | cv26a–cv28b（`mk_pair_db.py`） | 72d44cc | 24 | 全部（Match 只差 `sc_keep_alive`） | 434 |
  | inv346c–d、rk339a（第八輪） | 2ee927b | 13 | 全部 | 436 |

  第七輪補覆蓋時修正的測試端問題（都不是伺服器差異）：`fz0120` 沒有角色，原本每批分到它和 `fz0121` 的兩張卡從沒上場；手牌追蹤漏了 `sc_entrant_special_dealed_event`／`grave_dealed`／`steal_dealed`，看到的手牌只有兩三張；湊不出條件時一張都不出，手牌永遠不換（`FZ_CYCLE`）；移動階段把手牌用光。另外加了 `FZ_FEAT_WANT`（只挑還沒發動的技能、移動時朝它們的距離走）、`FZ_ACT`（行動卡數值：`small` 1–3、`ones` 上面全為 1、`rich` 每種卡面出現在兩種卡上、`me` 全為移動 1／特殊 3、`cyc1` 五種卡面全為 1）、`FZ_HP`（角色卡 HP 乘數，對戰拉長），以及 `mk_pair_db.py`（指定卡對上普通卡 1，只有一方在調距離）。有些技能還受原版 `skip_check_feat` 的額外條件限制：`FEAT_SMILE` 對手要是女性、`FEAT_COLD_EYES` 要是男性、`FEAT_INVERT` 自己 HP 要低於一半、`FEAT_CARAPACE_SPIN` 要在 HP 三分之一以下時發動的被動技之後。
  「一致」以去掉 `sc_keep_alive` 後的完整串流比較；全數字的房間號碼在比對前正規化。卡片上的 feat_no 共 436 個（玩家卡 353、只在怪物卡上 83），第七輪結束時已發動 434 個，第八輪補上最後 2 個（436/436，見第八輪）。當時沒發動的是：339 `FEAT_CARAPACE_SPIN`（只在 Raid 首領卡 30036–30039、30119–30121 上，要先在 HP 三分之一以下觸發被動技，30036 有 10000 HP；把首領 HP 經 `profound_logs` 壓低後以 `raidkill.sh` 打了 120 步，首領只用了 1141、1144、1147）與 346 `FEAT_INVERT`（卡 20032，要自己 HP 低於一半，這張卡本身大量回血，PvP 中沒打到）。cv5a 的第 148 組因我中途重啟伺服器被打斷，不算。
- 原版 Flash 用戶端實際操作（`flashup.sh`、`flashduel.py`、`flashcmp.py`）：
  - 用前端分支 `tools/legacy-build/build.sh` 建出 `Unlight-local-runtime.swf`，以 Ruffle Web 經前端的 `serve.py`（`serve_fz.patch`：頻道埠對到本測試的佈局，並把每條 WebSocket 的原始位元組寫入記錄）分別接原版（16000 起）與 Rust（17000 起）。
  - `flashdec.py` 用資料庫裡的 `players.session_key` 解開 Flash 收到的每一則訊息，所以可以逐訊息比對 Flash 端，而不只是看畫面。
  - 流程：Flash 輸入帳號密碼登入 → 大廳 → DUEL → 頻道 → 加入 Python 主控方開的房間 → 對戰（Flash 在每個亮起的階段按 OK）→ 結算畫面。主控方只在伺服器回應後才出下一步，出牌只依自己看到的狀態決定，所以兩邊的命令序列相同。
  - 3 對 3（10 回合）：主控方 482 則、Flash 對戰 464 則訊息，三方逐訊息一致；Auth、Lobby、Data、GlobalChat、Chat、Match、Watch 也一致（Auth 只差每次隨機的憑證）。
  - 1 對 1（16 回合，時間上限截斷時 Rust 晚一個階段）：重疊部分逐訊息一致。
  - 1 對 1 高數值牌組打到結算：主控方 190 則、Flash 183 則對戰訊息逐訊息一致，兩邊停在同樣的 lose 結算畫面（寶石 3、經驗 2）；截圖差異只在背景動畫的雲。
  - 第一次接 Rust 時 Flash 停在 Now Loading：是測試設定把 Rust 的頻道 host 改成 localhost，Rust 的 Match 找不到自己的頻道列（同 D14，Ruby 用 `server_ip.rb` 的 localhost、Rust 用 0.0.0.0），頻道狀態維持關閉。改回各自的部署設定後正常，不是差異。

第六輪之二（rust-backend 6e5a283，含 cded7a1 任務刪除的修正）：

- `regress_alt.sh`（D1–D20）兩次：D7、D8 照舊（原版程序較慢結束，緊接著檢查時還活著，見第三輪說明），其餘一致。第一次 D3b（Lobby `cs_create_avatar` 少 invite_code）顯示不同，之後同一案例在新伺服器上重跑 5 次與第二次完整重跑都一致，無法重現；當時的訊息沒有記錄下來，視為時序。
- `truncrun.sh`：13 個服務截斷掃描零差異；10 組 PvP 共 222 個截斷的對戰命令三方一致。
- `questwin.sh`（cded7a1 的路徑）：`qwin.db`（skills1 快照、劍弓防面數值 9）20 名玩家，`FZ_GREEDY` 出牌，打完後依序 `cs_quest_next_land` 走完地圖再 `cs_quest_delete`。8 場打贏、32 次 `sc_quest_deleted`；19 場三方逐訊息一致、1 場兩份原版本身不同；三份資料庫比較沒有差異（`dbdiff.py`，時間欄位除外）。

第七輪（rust-backend e7d6f69 起的 memcache 快取版，到 72d44cc）：

- e7d6f69（`fullrecheck_a.sh`、`rerun_e7d6.sh`）：找到 D22（見上）。其他看起來不同的地方逐一查過，都不是差異：
  - D3b：只在 `regress_alt.sh` 連續跑時不同（`d3bseq.sh WITH_D2=1` 可重現）。前面 D2 的框架探測登入時拿到隨機的登入獎勵，之後建角的道具、卡片編號錯開；兩份原版彼此也不同。
  - e1、e3 的資料庫差異：都是登入獎勵、`cs_clamps_click`、`cs_draw_lot` 的隨機結果造成的編號錯開。`msetcmp.py` 以不含 id 的多重集比較，原版對 Rust 與原版對原版的差異筆數相當。e1 中途停下是隨機序列碰到已知的 D8，三套伺服器的 Data 程序一起結束。
- e6b03bb：D22 的兩條重現路徑一致。任務勝利（20 場）、Raid 首領戰、廣播 30 人（7,635 則）一致，任務有一場只是 AI 的 `sc_entrant_move_action` 與 `init_done` 先後（每回合的多重集相同）。
- 46c4cb6（每個服務程序改成單一 reactor）：`recheck46.sh` 跑過 D1–D21、隨機序列 e1–e3、13 個服務的截斷掃描、對戰中截斷命令、雙重登入推出（`pushout.py`）、廣播 30 人與 60 人（41,100 則）、Match 開房 42 組的雜訊 `sc_keep_alive` 計數（三套各 3 次）、Raid 首領戰。找到 D23（下）；推出只差被推出的舊連線關閉前是否多收一則 `sc_keep_alive`，兩份原版彼此也不同。
- D23（e6b03bb、46c4cb6，72d44cc 已修）：Match 連續兩次 `cs_achievement_clear_check`，第一次會達成成就並新增成就的角色（fz0040），第二次原版仍列出快取裡已過期的 288、429（狀態 2），Rust 沒有：Rust 在第一次檢查結束套用重讀時，多清了一次成就清單快取。重現：`achi.sh BIN fz0040 match cs_achievement_clear_check "cs_room_friend_check s:a 61 149" cs_achievement_clear_check`。
- 72d44cc 的 Raid 低 HP 首領戰（`raid_hp1.db`，fz0030 對 30036）：第一次跑在第 133 則差一處先後（首領 AI 的 `sc_entrant_move_action` 與 `init_done`），同一種子重跑三方完全一致，屬時序，與 e6b03bb 任務那一場相同。
- 72d44cc 原版 Flash 對戰打到結算：對戰 187 則訊息逐訊息一致，只差獎勵的道具編號（登入獎勵隨機，道具表編號錯開）。
- 72d44cc：fz0040 三組（中間是 `cs_room_friend_check`、`cs_room_join s:abc`、`cs_select_game_session 10`）與 fz0045 三組（`cs_add_quickmatch_list 2`、`cs_create_room`、`cs_room_friend_check`）都一致；e2 隨機序列 40 名玩家零差異；任務勝利 20 場一致。

第八輪（rust-backend 2ee927b）：

- 技能覆蓋補完 436/436：
  - 346 `FEAT_INVERT`：`mk_lowhp_db.py`（qwin.db 快照，fz 玩家的牌組只放 20032，`avatar_quest_inventories.hp0=17` 讓任務對戰帶傷開場，行動卡下面全為 E3），`lowhprun.sh`（任務對戰也用技能計畫出牌，`FZ_WAIT_FOE` 讓客戶端在 CPU 攻擊階段不出牌）。6 場發動 12 次（含 HP 低於一半時的回復），三方一致。之前沒打到的原因：這張卡在移動階段會一點一點回 HP，帶 11 點傷害開場時，第一個防禦階段前就回到一半以上；另外任務對戰中 CPU 先攻時，客戶端原本會在對方攻擊階段送出防禦命令而被提早結束防禦。
  - 339 `FEAT_CARAPACE_SPIN`：`raid_hp1.db` 再把行動卡下面全改 E3（`raid339.db`），`raidkill.sh` 打 1 HP 的首領 30036，首領發動 3 次（全體傷害），整場三方一致。
- 對戰中途斷線（`pvpfuzz.py` 的 `FZ_DROP`，`droprun.sh`）：PvP 3 對 3，在隨機一步把一方的 Game 連線關掉（三套同時），另一方繼續出牌，原版把斷線方改由 AI 代打。10 組串流一致、資料庫一致。注意 AI 每秒才動一次（`AI.update` 1 秒、`MultiDuel.update` 0.3 秒），收訊息的靜止時間要大於 1 秒（`FZ_QUIET=2.5`），否則 AI 動作落在哪一步是時序，兩份原版之間也會不同。
- 斷線後重新登入：
  - PvP（`FZ_DROP=relogin`）：斷線方 1–6 步後重新登入 Game 繼續。第一次 10 組有 9 組骰子不同，查出是原版 `ULServer#negotiation` 的 `rand(10000)` 和對戰共用同一個 Kernel 亂數，對戰中有人登入就讓骰子錯開一到兩個；測試用固定種子才看得到，正式環境亂數本來就是隨機的，不算差異（Rust 對戰亂數獨立）。加測試輔助 `FZ_NEGO_KEEP_RNG`（`seedduel.rb`：協商後還原亂數狀態）重跑：10 組一致，資料庫一致。
  - 任務（`questdrop.sh … quest relogin`）：16 人，斷線後重新登入再開同一個任務格，15 人一致、1 人只是 AI `init_done` 與 `move_action` 先後（每回合多重集相同）；資料庫一致。
  - Raid（`questdrop.sh … raid relogin`）：17 人，斷線後重新登入再開首領戰，全部一致，資料庫一致。
- 多人同時搶同一個 Match 房間（`matchrace.py`、`matchrace.sh`）：16 個房間，每間 3 人用同一道屏障同時 `cs_room_join`，比對每間「成功幾人、各錯誤碼幾人、房主收到幾次 `sc_match_join_ok`」。三套都是一人進房、其他人 `ERROR_DUEL_ALREADY_START`(51)，牌組不符的 `ERROR_NO_RULE_MATCH`(3) 也一致。跑了兩次：第二次一致；第一次最後兩間 Rust 的房主被登出（`sc_room_exit_success`、`sc_channel_exit_success`），是房主連線閒置超過 3 分鐘被連線檢查切掉，那一輪 Rust 段跑得比較久。用 `idlecut.py` 單獨量：三套都在最後一次送出後約 200 秒（3 分鐘加上每分鐘分 10 段的檢查時點）登出，行為相同，不是差異。
- 這一輪新增的工具：`mk_lowhp_db.py`、`lowhprun.sh`、`droprun.sh`／`droprun_alt.sh`、`questdrop.sh`、`pvp_replay.py`／`pvp_replay.sh`（逐步重播含斷線的 PvP）、`matchrace.py`／`matchrace.sh`、`idlecut.py`；`duelfuzz.py` 加 `FZ_DROP`、`FZ_WAIT_FOE`、任務／Raid 的技能計畫出牌；`pvpfuzz.py` 加 `FZ_DROP`、`FZ_QUIET`；`seedduel.rb` 加 `FZ_NEGO_KEEP_RNG`。

第九輪（rust-backend 56f0508；2ee927b 之後只加比對工具，伺服器程式相同，沿用 2ee927b 的建置）：

- 好友操作同時發生（`socialrace.py`、`socialrace.sh`）：20 組玩家在 Lobby 同時操作，7 個階段：互相申請、同時確認、一方刪除一方封鎖、一方申請一方確認、互相封鎖、一方申請一方刪除、查好友。每個階段所有人用同一道屏障一起送出。哪一方先被處理是時序，兩份原版每組的結果也會不同，所以改比「每組（A 的回覆, B 的回覆）組合」：Rust 出現的每一種組合都在兩份原版出現過的組合之內（7 個階段都是），沒有原版不會產生的結果。
- 觀戰中對戰一方斷線再重新登入（`droprun_alt.sh` 加 `FZ_WATCH=1`，`FZ_NEGO_KEEP_RNG=1`）：7 組，觀戰串流 7 組都一致（1 組兩份原版本身不同）；對戰串流有 2 組是自己的動作與斷線方 AI 代打動作的先後不同（每回合多重集相同，時序），其餘一致；資料庫一致。
- 快速配對同時登記（`qmrace.py`、`qmrace.sh`，頻道 rule 4，快照 `qm.db` 讓 fz0100–fz0143 的 BP 各不相同，配對不受到達順序影響）：20 人同時 `cs_add_quickmatch_list`，等 45 秒讓配對計時器跑完。三套配成完全相同的 10 對（受牌組費用差 5 的限制，不是相鄰 BP 兩兩配）。每對裡誰開房、誰加入是登記先後（雜湊表插入順序，時序），兩份原版之間也會不同，所以只比配對結果。

第十輪（rust-backend 56f0508，伺服器同 2ee927b）：

- 時間邊界（`stack.sh` 的 `FZ_FAKETIME`：三套伺服器都掛 libfaketime，共用一個偏移檔，單調時鐘不動；`difffuzz.py` 的 `FZ_TIMEFILE`／`FZ_TIMETARGETS`：每名玩家開始前把時鐘跳到下一個目標前 20 秒）：目標為 2026-12-31 15:00 UTC（日本跨年）前後、2027-01-01 00:00 UTC、2027-01-03 15:00 與 01-04 00:00（跨週）、跨月、2028-02-28 15:00（閏年）。`run.sh tj1 seed4.db --seed 101 --players 0-39 --steps 60 --services lobby,data,quest,auth --exclude cs_draw_lot,cs_clamps_click`：40 名玩家只有隨機登入獎勵造成的不同（兩份原版彼此也不同）；資料庫差異除了登入獎勵的編號錯開，就是 `players.state`，查下去是 D24。

第十一輪（rust-backend d5b57a22，建置 `/tmp/fz/rs_new9_target`；部分先在 2ee927b 跑過，換版後重跑）：

- Raid 多人同打一隻首領：
  - `raidconc.sh`（`raidconc.py`，鎖步：Ruby 畫面決定命令，三套送同一個命令）在並行下沒有意義：原版每場對戰開始時 `srand(FZ_DUEL_SEED)` 重設整個程序共用的亂數，12 場同時進行時抽亂數的先後由時序決定；Rust 的 `UNLIGHT_DUEL_SEED` 是每場各自一份。結果 Rust 12 場的先攻都相同，兩份原版彼此也不同（12 人中 10 人 nd）。不固定種子（`RC_NOSEED=1`）時三套手牌不同，鎖步命令在 Rust、Ruby2 上多半無效，打不出傷害。這些都是測試方法造成的，不是差異。
  - 改用 `raidsolo.sh`（`raidsolo.py`）：每套各自依自己的畫面出牌，12 人 × 3 套同時開打。快照 `raid_race2.db`：`raid_shared.db`（全部 profound_inventory 指向同一隻首領）＋行動卡全部改成上劍 9、下槍 9＋玩家角色卡 HP 60＋`profound_logs` 預先記到首領只剩 10 HP。`raidcheck.py` 逐套檢查：三套都只有一名擊倒者（`profound_inventories.defeat` 一筆、`profounds.defeat_avatar_id` 是同一人、`state` 2），擊倒那筆是最後一筆 `profound_logs`，每人 `damage_count` 等於自己的紀錄合計，擊倒後其他人的對戰都結束。2ee927b（rsolo1）與 d5b57a22（rsolo2）各跑一次，Rust 的多執行緒都沒有出現重複擊倒或漏記。
- 同一角色同時登入多個服務（`multisvc.py`、`multisvc_alt.sh`）：一名玩家同時開 Lobby、Quest、Data 三條連線，60 步隨機命令交錯送到不同連線（偏重商店購買、道具使用、取得任務、任務開始／放棄／刪除、送任務、角色資訊），每步之後對其他連線也做一次 keep-alive 屏障，比對其他連線收到的推送。原版每個服務是不同程序、各自有一份角色快取，這裡看的是一邊改了、另一邊讀或存舊資料時的行為。快照先把 `players.login_at` 設成現在，避開隨機登入獎勵。20 人（ms1：2ee927b；ms2：d5b57a22）加 10 人重跑（ms3）：沒有任何非亂數的回覆差異。資料庫差異逐筆追過都是亂數：取得任務抽到的任務（`qprobe.sh` 直接對原版連抽 4 次，結果 21389–21392 都有）、發現的渦（`profound_datas.finder_start_point` 隨抽到的渦而定）、`cs_draw_lot` 的道具數造成的編號錯開。
- D24 與時間修正（d5b57a22）：D24 重驗一致（見上）。時間邊界那輪用 `tj.sh tj2` 重跑（40 名玩家、10 個跨年／跨週／跨月／閏年時點）：3 個非 nd 的步驟都是前面隨機登入獎勵造成的 inv_id 錯開（同一筆成就獎勵，編號差 1～3；不存在的卡片 id 因而在 Rust 回錯誤 6），與 tj1 同類，沒有新差異。
- 這一輪新增的工具：`raidsolo.py`／`raidsolo.sh`、`multisvc.py`／`multisvc_alt.sh`（`FZ_ALLSTEPS=1` 印每一步，`=2` 連三套回覆一起印）、`qprobe.py`／`qprobe.sh`、`tj.sh`；`raidconc.sh` 加 `RC_DB`、`RC_NOSEED`，`raidcheck.py` 加擊倒者檢查。

第十二輪（rust-backend d5b57a22）：

- Raid 通知大量並發（`raidwatch.py`、`raidwatch.sh`，快照 `raid_watch.db` = `raid_conc2.db` 加玩家角色卡 HP 60）：攻擊者 fz0023–0026 依序打同一隻首領（固定種子、鎖步，一次一場所以可比），8 名旁觀者（fz0027–0034）同時掛在 RaidChat 與 RaidData。攻擊者每走一步，旁觀者全部同時（執行緒）送兩個服務的 `cs_update_boss_hp`（帶上次看到的傷害），並隨機加 `cs_request_ranking_list`、`cs_request_rank_info`、`cs_request_notice`；留言（`cs_set_comment`、`cs_request_comment`）一次只讓一人送，否則到達順序是時序。四場對戰三套逐訊息相同，三套的 `profound_logs` 完全相同。旁觀者有 544 步兩份原版彼此不同：首領回血的紀錄由計時器寫入，輪詢早晚決定這一步看不看得到；而且 `ProfoundLog.get_now_damage` 的快取鍵 `prf_log_nowdmg_角色_渦` 由 RaidChat 與 RaidData 共用，一邊讀過的紀錄另一邊就不再算進傷害，旁觀者看到的累計傷害會永久分歧（原版行為）。這 544 步 Rust 每一步都等於其中一份原版（實際上全部等於 ruby2），沒有落在兩份原版之外的回覆。
- 亂數路徑改比分布（以前只比有沒有回覆、格式）：
  - 抽獎（`lotdist.sh`、`lotcmp.py`，快照 `lot.db` 給 fz0040–0045 各 4000 張抽獎券）：三種抽獎各 3000／1300／800 次 × 3 套。中獎品項的雙樣本卡方檢定：Rust 對兩份原版合併 p = 0.70、0.43、0.54；兩份原版彼此 p = 0.47、0.84、0.14。Rust 沒有抽出原版不會出的品項，未中的兩張展示卡稀有度分布也相近。
  - 登入獎勵（`bonusdist.sh`、`bonuscmp.py`）：每次登入前把 `players.login_at` 改成 2000 年，每套約 1420 次。22 種獎勵三套都有；Rust 對原版 p = 0.95，原版彼此 p = 0.32。
  - 取得任務的稀有度（`questpick.sh`、`questpickcmp.py`、`questpickfit.py`，快照 `questpick.db`：fz0050 行動力 99999、地圖旗標 20，在地圖 4 取任務後立刻刪掉）：搜尋時間 0–3 各 600 次，再加時間 3 的 2000 次。和 `MAP_REALITY` 表的理論機率做適合度檢定：第一次 Rust 時間 3 是 p = 0.008（12 個檢定之一），重跑 2000 次三套是 0.07／0.08／0.78，屬於機率波動。
- 這一輪新增的工具：`raidwatch.py`／`raidwatch.sh`、`lotdist.py`／`lotdist.sh`／`lotcmp.py`、`bonusdist.py`／`bonusdist.sh`／`bonuscmp.py`、`questpick.py`／`questpick.sh`（`QP_TIMERS` 指定搜尋時間）／`questpickcmp.py`／`questpickfit.py`。

第十三輪（rust-backend d5b57a22）：

- 對戰中途所有服務收到 SIGTERM（`termrun.sh`，`duelfuzz.py`／`pvpfuzz.py` 的 `FZ_DROP=term` 在隨機步驟呼叫 `termall.sh`，同時對三套全部伺服器送 TERM，4 秒後列出還活著的程序）：任務 4 場、Raid 4 場一致；PvP 4 組都是 D25。三套的程序在 TERM 後都結束。
- 這一輪新增的工具：`termall.sh`、`termrun.sh`、`d25.sh`。

第十四輪（d5b57a22，之後 f92d3c13 重驗）：

- 每個服務各自有玩家在線時對三套全部服務送 TERM（`termsweep.sh`，12 個服務：lobby、data、quest、chat、match、game、watch、raid、raid-chat、raid-data、raid-rank、global-chat）：d5b57a22 三套一致；f92d3c13 全部出現 D26。
- PvP 對戰中有觀戰者時 TERM（`termrun.sh` 加 `FZ_WATCH=1`，3 組，f92d3c13）：串流三套相同，資料庫只有 D26（`match_logs` 與 `players`）。`termrun.sh` 現在會列出狀態不為 0 或有新登出時間的玩家（`players.txt`）。
- 這一輪新增的工具：`termsweep.sh`。

第十六輪（f92d3c13，USR1 另在 d5b57a22 重跑）：

- TERM 以外的訊號（`sigsweep.sh`：INT、HUP、QUIT、USR1、USR2、PIPE、ALRM，玩家連著 Auth 與 Match 或 Game；HUP、QUIT、PIPE、USR1 另測 Lobby）：INT 一致；HUP、QUIT、PIPE 三套都忽略；USR1、USR2、ALRM 是 D27。
- 這一輪新增的工具：`sigsweep.sh`。

第十七輪（f92d3c13）：

- memcached 停機（`mcdown.sh`：起三套後停掉 11211、11212、11215，跑 difffuzz 30 名玩家 × 40 步，lobby、data、quest、raid-data、raid-chat）：指令回覆 0 差異。登入有兩筆不同，查證後是亂數：原版這兩次登入獎勵抽到卡片或道具，`CharaCard[id]`／`AvatarItem[id]` 經 Sequel caching 的 `cache_set`（不受 `ignore_exceptions` 保護）丟 `Dalli::RingError`，登入停在 `login_cert`；Rust 剛好抽到寶石。用 `UNLIGHT_LOGIN_BONUS_INDEX=3`（卡片）強制 Rust 抽卡時，Rust 一樣停在 `login_cert`，與原版相同；index 15（寶石）兩邊都完成登入。
- SQLite 被其他行程鎖住（`lockrun.sh`、`dblock.py`）：D28。
- 這一輪新增的工具：`mcdown.sh`、`lockrun.sh`、`dblock.py`。

第十八輪（6382a7a9）：

- 重驗：D26（`termsweep.sh` 12 個服務、`termrun.sh` PvP 3 組與加觀戰 3 組）、D27（`sigsweep.sh` USR1、USR2、ALRM、INT，match、game）、D28（`lockrun.sh` 鎖 7 秒）、D25（`d25.sh`）全部三套一致；全部程序結束，玩家 `state` 0、`logout_at` 寫入（`recheck11.sh`）。
- memcached 重啟（`mcbounce.sh MODE=restart`，每 4 秒同時重啟三套的 memcached，30 名玩家 × 40 步）：只有 fz0018 一個長指令不同。第 24 步 `cs_achievement_clear_check` 要送出 138 則以上的訊息，原版處理到一半時 memcached 剛好被停掉，`Achievement.get_new_list` 的 `CACHE.set` 丟 `Dalli::RingError`；Rust 處理得快，在停掉前就做完。接著第 27 步 `cs_avatar_buy_chara_card` 原版還在 Dalli 的 `down_retry_delay`（1 秒）內，所以 `Shop.get_sale_list` 的 `CACHE.get` 失敗，Rust 沒有進入停機狀態，所以成功。同一個種子重跑 3 次都一樣，因為重啟的時間點是固定的。用固定步驟逐一比（`mcprobe.sh`：停掉後送指令、在 1 秒內重啟後再送、等 1.2 秒後再送、停掉後馬上重啟再送），三套每一步都相同，包括舊連線斷掉後重連，以及停機 1 秒內不重試。結論是處理速度造成的時序差異，不是邏輯差異。
- 清空快取（`mcbounce.sh MODE=flush`，每 3 秒 `flush_all`，30 名玩家）：指令差異 0，資料庫差異 0。
- 測試腳本的陷阱：memcached 停掉後馬上用 `memcached -d` 啟動，如果舊程序還沒退出，新程序綁不到埠就會安靜地結束。第一次重啟測試（rs_new10）的 111 步差異就是這個原因，所以現在的腳本會等舊程序消失，再確認新程序確實在跑。
- 這一輪新增的工具：`mcbounce.sh`、`mcprobe.py`／`mcprobe.sh`、`recheck11.sh`。

第十九輪（6382a7a9）：

- 管線化與回壓（`pipeprobe.sh` `burst`）：3000 個指令一次寫出，20 秒不讀，再一次讀回。三套都只回了 1191 則，數字完全一樣。原因沒有逐一查證，原版 `data2command` 不會跨讀取保留斷掉的封包，被讀取切開的指令就丟了，Rust 也照做（第二十輪的切割測試證實了這點）。ruby2 多 1 則 keep_alive，是讀取切點的時序差。90 個指令不等待：三套相同。
- 半關閉：D29。指令後接 `logout`（同一次寫出，或 0.5 秒後再寫）：三套一致。
- 這一輪新增的工具：`pipeprobe.py`、`pipeprobe.sh`。

第二十輪（6382a7a9，b62644b4 重跑）：

- 一個指令分兩次寫出（`splitprobe.sh`：keep-alive、成就資訊、序號三種指令，12 種切點，間隔 0.3 秒，後面接一個完整指令）：三套都丟掉被切開的指令。剩下的半段會被當成新封包解析，三套結果也相同。
- 隨機切割（`splitrand.sh`：每組 12 個隨機指令，包含含換行與 NUL 的序號字串和牌組改名，接起來後在 1 到 4 個隨機位置切開，每段間隔 0.15 秒寫出）：6382a7a9 跑 360 組，b62644b4 跑 80 組。回覆名稱與內容的雜湊每組三套相同。
- D29 在 b62644b4 重驗（`pipeprobe.sh` 半關閉 15／18／60／300、接登出、3000 筆大量寫出、90 筆不等待）：三套一致。
- 這一輪新增的工具：`splitprobe.py`／`splitprobe.sh`、`splitrand.py`／`splitrand.sh`。

第二十一輪（b62644b4）：

- 大量同時連線（`fdflood.sh`）：D30。
- 這一輪新增的工具：`fdflood.py`、`fdflood.sh`。

第二十二輪（b62644b4，D30 在 3194829f 重驗）：

- 啟動條件：memcached 沒開、資料庫亂碼時三套一致（都起不來）；資料庫不存在或為空是 D31。
- D30 重驗（`fdflood.sh`，軟上限 1024／硬上限 20000，以及 `FZ_HARD=1` 軟硬都 1024）：三套一致。
- `stack.sh` 加了 `FZ_NO_MC=1`（不替 Rust 啟動 memcached），`fdflood.sh` 加了 `FZ_HARD=1`。
- 這一輪新增的工具：`bootmc.sh`、`bootdb.sh`、`bootseq.sh`、`bootseq_rb.sh`。

第二十三輪（3194829f，D31 在 cafee856 重驗）：

- 頻道設定異常（`chanrun.sh`，`stack.sh` 新增 `FZ_CH_MODE`）：`none`（channels 表沒有任何列）、`dup`（兩列相同主機與埠）、`wrong`（列的埠不是本機 Match 埠）。三套在 Match 與 Lobby 混合跑 12 名玩家 × 40 步，指令差異 0，資料庫差異 0，channels 的 state 與 count 三套相同。第一次 `wrong` 有 3 步不同，是因為沒有排除亂數指令（`cs_clamps_click`、`cs_draw_lot`）；排除後重跑為 0。
- D31 重驗（cafee856）：`bootseq.sh`、`bootseq.sh empty` 13 個服務都啟動；`bootdb.sh /tmp/fz/empty.db` 三套同時啟動，13 個都在聽。原版與 Rust 新建資料庫的 `sqlite_master`（type、name、tbl_name、建表 SQL 原文）逐列相同，都是 73 張表，`players` 0 筆。
- 這一輪新增的工具：`chanrun.sh`。

第二十四輪（cafee856）：亂數路徑改比分布（續第十二輪）

- 渦的發現（`profdist.sh`、`profdist.py`、`profcmp.py`；快照 `prof.db`：fz0046／角色 48 有 3000 個 α型渦探知機 II（item 80，`find_group_profound` 群組 200））：每套用 2900 次，每次用完刪掉 `profound_inventories`，避免碰到 10 個上限。三套每次都回 `sc_use_item`，每次都產生一個渦。`data_id`（25 種）兩兩卡方 p = 0.10–0.48，`map_id`（12 種）p = 0.57–0.77，`pos_idx`（10 種）p = 0.73–0.81，稀有度 1／6 為 2767／133、2763／137、2757／143。`state`、`copy_type` 全部相同。存在時間 0.5 小時的那種渦，`close_at − created_at` 四捨五入成 0 或 1 小時的比例不同（Rust 對 ruby2 p = 0.004）。原因是原版的 `close_at` 在 `Profound.new` 區塊裡取時間，比 `created_at` 早約 0.15 ms；Rust 三個欄位用同一個時間，所以剛好 1800 秒會落在四捨五入的邊界。這是 D32。
- 武器合成（`combdist.sh`、`combdist.py`、`combcmp.py`；`prof.db` 給 fz0047 的 Binder 1500 把基底武器 9000，以及素材 10000、5005、5013 各 500 個；`prof2.db` 改成 1500 個素材 6001）：每次都用新的基底，所以每次從同樣的狀態開始。5005（`shift_base_point_rnd`）三種結果，p = 0.49–0.89；10000 與 5013 在這把基底上結果固定，三套相同；6001（`limited` 600 群組 46 選 1 的 `choose_one`）46 種結果，p = 0.14–0.60。回覆的組成（`sc_update_combine_weapon_data` 後接 `sc_combine_result`）每次都相同。
- 這一輪新增的工具：`profdist.py`／`profdist.sh`／`profcmp.py`、`combdist.py`／`combdist.sh`／`combcmp.py`。

第二十五輪（f46ea273）：時鐘調整與 D32 重驗

- 時鐘跳動（D33）：見上。`clockjump.py` 的 `FZ_KA_STOP` 之後改用 `collect` 被動讀取（`barrier` 會自己送 keep-alive）。
- D32 重驗（`recheck32.sh`）：ts1 同樣工作量步驟差異 0、資料列差異 0；`tsorder.py` 每張表 created_at／updated_at 先後三套相同；`tstouch.py` 被改到的列三套相同；渦 300 個 `close_at − ttl` 一律早於 `updated_at`。剩下的只是速度：Rust 兩次讀時鐘相隔 0–2 µs，原版 12 µs 以上，所以 Rust 的 profounds 300 列中有 2 列 created_at 與 updated_at 同一微秒而相等。

第二十六輪（f46ea273、a7c86706）：時區與 D33 重驗

- 非 UTC 時區（`tzrun.sh NAME TZ 本地時間`、`tzq.sh`）：三套伺服器都用同一個 `TZ`，libfaketime 把本地時間設在邊界前 3 分鐘，跑 20 個玩家 × 60 步（Lobby、Data、Quest、RaidData、RaidChat）。Asia/Kolkata（+5:30）從週六 23:57 跨到週日，America/St_Johns（−3:30）從 2026-12-31 23:57 跨年。兩次步驟差異都是 0。Kolkata 資料列差異 0；St_Johns 只有 avatars 20 的 gems 不同，是登入獎勵亂數（三套分別拿到卡片、道具、寶石，那一步兩套原版也不同）。
- D33 重驗（a7c86706，`cjq.sh`）：+600 秒三套都在跳動後 Match 18 秒、Game 13 秒切斷；−600 秒三套 260 秒內都不切。

第二十七輪（a7c86706 → 2f4b4781；使用者要求停工，到此暫停）

- 超大帳號（`huge.db`：fz0010／角色 12 有 4 萬個道具、8 千張卡、3 千個配件、約 200 個好友；`hugeq.sh`、`hugeprobe.sh`）：24 條序列（Lobby 12、Data／Quest／RaidData 12）步驟差異 0、資料列差異 0；Data 登入的 `sc_avatar_info` 約 61 萬字元，兩邊逐字相同。
- 玩家在線時強制結束（`kill9.sh NAME KILL|TERM SNAP`）：20 人同時在 Lobby、Data、Quest、Match 上線，三套一起 kill -9／TERM，用同一份資料庫與 memcached 重啟（`stack.sh` 新增 `FZ_KEEP_DB=1`、`FZ_SIG`）後再跑 40 步：兩次步驟差異 0、資料列差異 0。channels.count 停在 16／19／19（原版兩套之間也不同，是時序）。
- 測試環境修正：`stack.sh up` 之前只清 Rust 的 memcached，原版兩套的快取會跨執行留下（主要是 CharaCard、AvatarPart 等靜態資料與排行榜）。現在三套都清；`fl1` 重跑 ts1 工作量仍是 0 差異。
- 共用亂數產生器（c41323fa）：`seedduel.rb` 新增 `FZ_KERNEL_SRAND`（每個收到的命令前 `srand(N)`，對應 Rust 的 `UNLIGHT_KERNEL_SRAND`）。一般序列（`ksq.sh`，20 人、任務為主、含抽獎）新舊版都 0 差異、0 nd。6 人同時任務對戰（`qconc.py`，全域鎖讓三套看到同樣的命令交錯）：舊版第 2 步就全部不同；2f4b4781 大致一致，但 fz0003 有幾次 Rust 不同。用 `qsolo.sh`／`qrep.sh` 單人重跑同一組命令，原版自己每次的結果也不同（例如 `cs_move_card_add` 卡 0 之後再出卡 50，原版有時回成功、有時沒有），所以目前判斷是時序，沒有列成差異。
- NULL 欄位掃描（`nullsweep.sh players avatars`，fz0000–fz0009 的該欄設 NULL，2f4b4781）：players 跑完 17 欄就停工，avatars 還沒跑。結果在 `nullsweep_partial.txt`。

待辦（停工時未完成）：
1. NULL 掃描有兩個線索還沒查：`players.salt`（步驟 0 差異，但資料列 10 列不同）、`players.server_type`（步驟 1 個差異、資料列 3 列不同）。重跑：`./nullsweep.sh players` 後看 `/tmp/fz/runs/nl_players_salt`、`nl_players_server_type` 的 dbdiff.txt 與 steps.jsonl。
2. players 剩下的 updated_at 欄，以及 avatars 全部欄位的 NULL 掃描；之後可擴到其他資料表。
3. 同時多場任務對戰的 fz0003（`/tmp/fz/runs/qc18`、`qs3e`）：若要確認，需找出原版每次結果不同的來源（CPU 計時器或例外後的狀態），再決定 Rust 那幾次是不是差異。
4. 沒有涵蓋的亂數路徑（Raid 分數加減、gem 男的選擇、首領地圖抽選）仍只比格式；有了 `FZ_KERNEL_SRAND` 之後可改成逐筆比對。

第二十八、二十九輪（38c8a2a1 → fec02d6a → 1990ea30）：NULL 欄位與亂數逐筆比對

- NULL 掃描：players、avatars 與 9 張玩家資料表每個欄位，找到 D34–D37（見上）。D34、D35、D36 已修並重驗通過。
- 亂數逐筆比對（`ksall.sh`，`FZ_KERNEL_SRAND=7`／`UNLIGHT_KERNEL_SRAND=7`，每個命令前重設 Kernel#rand；不排除抽獎與克朗普斯點擊，加上 Chat、GlobalChat、RaidChat、RaidRank，格式錯誤 10%）：3 × 20 人 × 50 步，步驟差異 0、nd 0、資料列差異 0。
- 測試工具修正：`seedduel.rb` 的 `FZ_KERNEL_SRAND` 改寫 `do_command` 時，`SERVER_LOG`、`COMMAND_ERROR_MAX` 在 eval 字串裡找不到，原版一遇到被 rescue 的例外或錯誤命令號就整個程序結束。已改成完整常數名；第二十七輪 `ksq.sh` 的結果不受影響（那次沒有例外，0 差異）。
- 多場任務對戰的疑點（第二十七輪 fz0003）查清：`qrepn.sh 8 v7` 把縮小後的 5 個命令（`cs_move_card_add` 54、0(反向)、50）在 ruby3／rust2 各重跑 8 次，最後一步出卡 50 原版 3 次成功、5 次無回覆，Rust 3 次成功、5 次無回覆，兩邊都會出現兩種結果，和是哪一版無關，取決於命令送到時對戰計時器（移動階段）走到哪裡。之後那幾次骰子不同也是這樣：結算階段由計時器推進，不在命令裡，每個命令前重設亂數蓋不到。判定為時序，不是差異。

第三十八輪（5bda1318 → c91b7664 → a5fe92eb）：CPU 快速比賽、各任務地圖、觀戰（遊戲邏輯模式）

- CPU 快速比賽（`cpuq.py`、`cpuq.sh`、`cpuchain.sh`，快照 `cpuq.db`）：頻道 rule 4（排名）加 `cpu_matching_type=1`、`cpu_matching_condition='0~0:房間'`（`stack.sh` 的 `FZ_CH_CPU`、`FZ_CH_CPU_COND`），房間固定所以不靠亂數選。`cpuq.db` 讓 fz0100 起每人 BP 相差 1000（超過 `RADDER_BP_LIMEN` 300），8 人同時 `cs_add_quickmatch_list` 都不會互配，各自等 60–120 秒後被放進 CPU 房間；之後一人一場依序在 Game 打（`cs_match_start`，`FZ_GREEDY`、`FZ_LOGIC`、`FZ_WAIT_FOE`），比較 Match 與 Game 訊息、每回合多重集合與資料庫。`CPQ_WATCH=1` 讓 fz0150 起的觀戰者在隨機步數加入。
  - 三套每次都把 8 人全部放進 CPU 房間（`matched [8, 8, 8]`）。
  - 房間 1、10、20、31、40、50、60、70 共 80 場打完：遊戲訊息的每回合內容全部一致，資料庫一致（只有 match_logs 的房間編號先後，那是建房時序）。逐訊息不同的只有玩家 `init_done` 與 AI 出牌的先後（時序）。
  - 測試工具陷阱：一場沒打完（步數用完），原版那場對戰還留在程序裡繼續抽 Kernel#rand，後面幾場的骰子就和 Rust 不同（兩份原版彼此一致）。`cpuq.py` 會標 `after_unfinished`；`cpuchain.sh` 改成 500 步讓每場打完。另外客戶端在 AI 行動中重複送 `cs_move_done`／`cs_attack_done`、或在完成後亂送 `cs_card_rotate` 時，結果取決於命令落在哪個階段（時序），`FZ_LOGIC` 下改成每階段各送一次、`CPQ_NOISE=0` 只出合理的牌，之後 24 場全部一致。
- 各任務地圖（`mk_qmap_db.py`、`qmapchain.sh`）：qwin.db 的 63 名玩家各拿一張不同地圖的任務（每張有怪物的地圖取最小任務編號，共 124 張，`qmapA.db` 63 張、`qmapB.db` 61 張），打完再走完地圖並刪除。118 場三方一致、3 場兩份原版本身不同；qmapB 的 fz0100 一場在 Rust 上不同（防禦階段開始時原版直接結束玩家的防禦），是玩家命令與 CPU 計時器的先後，`qrep.sh` 用 5bda1318 與 a5fe92eb 各重跑都一致；它後面 4 名玩家的 inv_id 只是跟著位移。
- PvP 觀戰（`pvpwatch_alt.sh`，`FZ_LOGIC`、`FZ_GREEDY`，8 對 300 步）：對戰與觀戰者訊息全部一致。資料庫只差 free_duel_count（兩人背靠背關閉未打完的對戰，D43 類，已歸極端）。
- 待確認（已轉給改寫討論串）：CPU 對戰的觀戰者在第一回合中途加入時，兩場（`cq-50-4` fz0108、`cq-40-8` fz0115）原版的觀戰訊息沒有 CPU 第一回合的攻擊階段（`sc_duel_attack_card_drop_phase_start`、兩次 `point_update`、`attack_card_drop_phase_finish` 等 6 則），直接從回合開始跳到防禦階段；Rust 會補上這 6 則。兩份原版一致，其他 54 場觀戰一致。可能取決於觀戰者的 `cs_watch_start` 落在 AI 攻擊階段的哪個時點，尚未在固定時點重現。資料：`/mnt/project-files/fuzz-r38/`。

第三十九輪（a5fe92eb）：遊戲邏輯模式擴大覆蓋，沒有新的邏輯差異

- 多服務 100 步含 Match（`logic2.sh`、`logic2b.sh`，`FZ_LOGIC`、`FZ_KERNEL_SRAND=7`）：0 差異。只有頻道人數在 60 秒計時器那一刻不同（時序）。
- 多服務 lms1（rich_nb，lobby、quest、data、match、raid-data，30 人 60 步）與 lms2（seed4_nb，lobby、quest、data、raid-data、raid-rank）：步驟 0 差異、資料庫 0 差異。
- 1vs1 PvP 加觀戰（`pvp1v1.db`：fz0100–0170 目前牌組只留一張，rule 0）：8 對一致，含對戰獎勵。
- Raid 用道具（17 人）與共享頭目（`raid_shared.db`，17 人）：一致。
- 任務對戰中用道具（`duelfuzz.py` 的 `FZ_USE_ITEMS=DB`，移動與戰鬥階段以 8% 機率送 `cs_avatar_use_item`）：25 場一致、資料庫一致。尋寶類道具（avatar_items kind 4，探測棒、渦探知機）會抽原版共用的 Kernel#rand 使骰子位移，所以排除（測試工具限制，非差異）。
- 排名快速比賽 PvP（`pvpfuzz.py` 的 `PVP_QM=1`：A 先 `cs_add_quickmatch_list`，1 秒後 B 加入，兩人收到 `sc_match_join_ok`／`sc_quickmatch_join_ok` 後由 A 開始）。原版的舞台是 Match 的 5 秒配對計時器裡 `rand(STAGE_GATE)`，所以新增 `stack.sh` 的 `FZ_KERNEL_SRAND_ONLY=match`：只有 Match 每個命令前 srand，舞台固定，Game 的骰子仍照 `FZ_DUEL_SEED`。lqm4（106–115）與 lqm5（116–139）共 17 對：配成的 6 對打完排名戰，BP（±16）、勝敗、對戰訊息與資料庫三方一致；其餘因牌組花費條件沒有配對，三方同樣沒有配對。

第四十輪（a5fe92eb）：遊戲邏輯模式最後一批，沒有新的邏輯差異

- 多服務（`multisvc_alt.sh`／新增 `multisvc_main.sh`，`FZ_LOGIC`、`FZ_KERNEL_SRAND=7`，各 30 人）：
  - lms3（rich_nb，lobby、chat、global-chat、raid-chat、raid-data、data）：0 差異。
  - lms4（rich_nb，lobby、quest、match、data、raid-data，集中交換、合成、好友、商店購買、送任務）：0 差異；卡片 +529、道具 +234、好友 +25 列等實際變動三方一致。
  - lms5（seed4_nb，lobby、quest、raid、raid-data、raid-chat，80 步）：0 差異，成就 +27 列一致。
  - lms6（rich_nb，lobby、match、chat、data、global-chat，集中房間、頻道、牌組）：只有 `cs_request_channel_list_info` 的人數（原版 1、Rust 0），那是 Match 60 秒計時器 `update_login_count` 寫入的時點，兩邊程序啟動時間不同（時序）。
- 技能覆蓋對戰在 a5fe92eb 重跑（`covchain.sh`，cover0、2a、5a、7a、10a、12a、15a 共 159 場，其餘 5 份快照因收工未跑）：遊戲訊息全部一致。6 場只在 Match 標成不同：2 場是工具沒有正規化全數字的房間編號（`difffuzz.py` 的 `RID` 已修），4 場是 Match 計時器多送的 `sc_keep_alive`（時序）。

## 收尾摘要（2026-12-10）

與協調者（使用者同意由雙方共同判斷）確認收工。理由：自 2026-12-09 改成只測遊戲邏輯後，第 38–40 輪都沒有新的邏輯差異；D1–D43 全部已修或歸為極端狀況；盲審在每次後端推送後重查，可當安全網。

測過的遊戲邏輯範圍（以最新的 a5fe92eb 為準）：
- 13 個服務每個命令（第十八輪起的命令覆蓋），以及多服務同一角色同時連線的 8 組以上組合（交換、合成、好友、商店、房間、頻道、牌組、任務、Raid、排名、成就）。
- 對戰：PvP 3vs3、1vs1（含觀戰、對戰獎勵、中途斷線重連）、排名快速比賽、CPU 快速比賽（8 個房間約 80 場）、全部 436 個技能（第六至八輪，第四十輪在最新版重跑 159 場）。
- 任務：124 張任務地圖、強制結果（和局、時間到、變身、移動中擊倒）、頭目通關、對戰中用道具。
- Raid：單人、共享頭目、觀戰、用道具、排名與獎勵分配。
- 劇本（Lobby scenarios）、快取（memcache 46 種資料）、時間邊界（固定時鐘）。

未覆蓋的範圍與原因：
- 依賴亂數的路徑無法逐筆比：原版整個程序共用一個 Kernel#rand（對戰、抽獎、登入獎勵、任務稀有度、渦的發現、武器合成、尋寶道具都抽同一個），所以改比分布（第十二、二十四輪），其餘只比格式。
- 原版的 MySQL 設定：兩邊都用 SQLite。
- 極端狀況（不正常的封包、客戶端不會送的值、NULL 或壞資料、訊號、資料庫鎖、毫秒級競態、同時斷線、Ruby 執行環境特性）：依使用者 2026-12-09 決定不算差異，不再回報。

## 沒有涵蓋

- 依賴亂數的路徑逐筆內容無法比（原版整個程序共用一個亂數）；抽獎、登入獎勵、任務稀有度改比分布（第十二輪），渦的發現與武器合成在第二十四輪改比分布；其他亂數路徑（Raid 分數加減、gem 男的選擇、首領地圖抽選）只比格式。
- 原版的 MySQL 設定：兩邊都用 SQLite。

## 環境備註（照原版 master 原樣執行需要的調整）

- `net/crypt.rb_orig` 的 encrypt 回傳 Array，ULServer 需要 String：改成 `pack("C*")`。
- 缺 `script/constdata_keys.rb`（自己寫一份測試用金鑰）；`locale_constants.rb` 用 `_sb`；啟動加 `-roptparse`。
- 伺服器程式呼叫 `.blank?` 但沒有載入：啟動時預先載入 `Sequel.extension :blank`，否則 CPU 任務對戰開始時會丟例外。
- `import_csv_data.rb` 需要 nkf（用只去掉 CR 的替身）且讀 `sb/schizo_Card.csv` 會失敗（刪除該檔）。
- Ruby 2.7 會凍結 `Module#name`，而 1.9 時代的程式對 AI 名稱呼叫 `force_encoding`，對戰會卡住：預先載入覆寫 `Module#name` 回傳複本（`seedduel.rb`）。
- `server_ip.rb` 會蓋掉 `matching.rb` 的 `SV_IP`，所以原版查的是 host 為 `localhost` 的頻道（見 D14）。
- 空資料庫沒有 CPU 玩家，Quest 會在 `Avatar.regist` 崩潰：先放一個 role 4 的玩家與角色（`seed_cpu.rb`）。
