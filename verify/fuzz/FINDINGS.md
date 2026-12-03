# 差分模糊測試結果

對象：`rust-backend` 分支 `c2403c8`；原版基準 `master` `015d92e`。
範圍：Auth、Lobby、Data、Quest（不含對戰內容）、GlobalChat。Game、Match、Watch、Raid、Chat 與對戰引擎不在這一輪（見最後「沒有涵蓋」）。

規則：原版的 bug 也要保留，所以每一項只寫「原版怎麼做、Rust 怎麼做」，不判斷哪邊比較好。每一項都在「兩套原版結果一致、Rust 不同」的條件下確認過，並用 `repro.py` 在新快照上重現。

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
| D12 | 快取 | 所有用 memcached 的地方 | 每個服務啟動時 `CACHE.flush_all` | 快取放在同一個 SQLite 的 `rs_cache` 表（多出一張表），重啟後仍保留 |
| D13 | 迭代中刪除 | Data 登入時的 `quest_all_out`（avatar_quest_inventories） | 邊走訪邊從陣列刪除，緊接在被清掉那筆後面的一筆會被跳過，留在清單裡 | 每一筆都檢查，該清的全部清掉 |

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

原版用 memcached，每個服務啟動時 `CACHE.flush_all`。Rust 把同樣的鍵放在同一個 SQLite 的 `rs_cache(key, value, expires_at)` 表，所以資料庫多一張原版沒有的表，排行榜等快取在重啟後仍留著，到期才失效。序號輸入錯誤鎖定（`serial_error:uid`）在 Rust 是記憶體內，測過「錯 22 次、重啟、再試」兩邊一樣（都已解鎖）。目前沒有觀察到因此造成回覆不同，列出來是因為資料庫內容不同。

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

## 覆蓋範圍

- 隨機三方序列六輪，加上欄位截斷掃描、NUL 掃描、框架探測，共 52,676 步。
- 每個服務收到的命令（原版命令表，扣掉連線本身的 negotiation/login/logout/keep_alive，這些每條序列都會用到）全部打過：Auth 8、Lobby 51、Data 13、Quest 37、GlobalChat 1。
- 參數：合法值（從回覆和資料庫取得的 id、商店商品、任務 id），邊界值（0、-1、2^31-1、空字串、超長字串），錯誤狀態（未登入、沒有角色、重複、順序顛倒），格式錯誤（多餘位元組、截斷、未知命令編號、重送、NUL）。
- 每一步比較回覆封包；每輪結束比較三份資料庫（忽略 `*_at` 欄位與兩套原版本身不一致的列）。

## 沒有涵蓋

- Game、Match、Watch、Raid、RaidChat、RaidData、RaidRank、Chat 服務。
- 對戰引擎（Quest 對戰與 Duel 內的回合處理）：結果依賴亂數，三方比較無法區分。
- 依賴亂數或時間的路徑：`cs_draw_lot`、登入獎勵、任務抽選的內容（只比較是否有回覆與格式）。
- 原版的 MySQL 設定：兩邊都用 SQLite。

## 環境備註（照原版 master 原樣執行需要的調整）

- `net/crypt.rb_orig` 的 encrypt 回傳 Array，ULServer 需要 String：改成 `pack("C*")`。
- 缺 `script/constdata_keys.rb`（自己寫一份測試用金鑰）；`locale_constants.rb` 用 `_sb`；啟動加 `-roptparse`。
- 伺服器程式呼叫 `.blank?` 但沒有載入：啟動時預先載入 `Sequel.extension :blank`，否則 CPU 任務對戰開始時會丟例外。
- `import_csv_data.rb` 需要 nkf（用只去掉 CR 的替身）且讀 `sb/schizo_Card.csv` 會失敗（刪除該檔）。
- 空資料庫沒有 CPU 玩家，Quest 會在 `Avatar.regist` 崩潰：先放一個 role 4 的玩家與角色（`seed_cpu.rb`）。
