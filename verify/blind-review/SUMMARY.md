# Ruby 原版與 Rust 改寫後端：盲審逐檔對照結果

審查對象：`freejerry/Unlight` 分支 `rust-backend`（審查時 HEAD `c2403c8`）。
方法：只讀兩邊原始碼。刻意不讀改寫者的比對工具（`server-rs/tools/compare`、`tools/legacy`）、測試、fixtures、README、commit 訊息、專案記憶，也忽略 Rust 註解裡「已比對」之類的說法。`tools/dump_*.rb`、`gen_feat_table.py`、`build.rs` 會產生編進伺服器的 JSON 與表格，所以當成產品程式碼一起審。
全部 172 個 Ruby 檔分成 18 區，由 18 個審查員並行逐方法對照。每份分區報告都附覆蓋表（Ruby 方法 → Rust 位置），在同目錄的 `01-*.md` 到 `18-*.md`。

## 覆蓋率

| 區 | 範圍 | Ruby 方法 | 已審 | 高 | 中 | 低 |
|---|---|---|---|---|---|---|
| 01 | 網路、SRP、協定表、Auth、入口檔 | 202 | 100% | 1 | 6 | 15 |
| 02 | Chat、GlobalChat、RaidChat、RaidRank、RaidData、Data | 121 | 100% | 0 | 3 | ~13 |
| 03 | Lobby、Player、avatar.rb 1–1800 | 263 | 100% | 2 | 4 | 12 |
| 04 | avatar.rb 1800–5406 | 211 | 100% | 1 | 3 | 13 |
| 05 | 道具、商店、抽獎、序號、通知、好友 | 142 | 100% | 0 | 3 | 12 |
| 06 | 牌組、合成、武器、角色卡附屬模型 | 277 | 100% | 0 | 2 | 14 |
| 07 | Quest 控制器與模型 | 161 | 100% | 0 | 3 | 13 |
| 08 | 獎勵遊戲、常數檔 | 55（常數 645） | 100% | 0 | 0 | 4 |
| 09 | Match、Game、排行榜模型 | 198 | 100% | 1 | 0 | 13 |
| 10 | DuelController、Watch | 503 | 100% | 0 | 1 | 9 |
| 11 | Raid、渦（profound） | 151 | 100% | 0 | 3 | 8 |
| 12 | 對戰引擎核心、事件 DSL 與其 JSON | 362 | 100% | 0 | 3 | 5 |
| 13 | AI、Feat/Passive 模型、CharaCard 前段 | 126 | 100% | 0 | 0 | 6 |
| 14 | chara_card.rb 600–7000（技能） | 508 | 100% | 0 | 0 | 6 |
| 15 | chara_card.rb 7000–13302 | 478 | 100% | 1 | 1 | 2 |
| 16 | chara_card.rb 13302–19623 | 435 | 100% | 1 | 2 | 3 |
| 17 | chara_card.rb 19623–結尾 | 485 | 100% | 0 | 2 | 5 |
| 18 | 成就、營運腳本、資料表結構遷移 | 79 + 16 腳本 + 77 結構 | 100% | 0 | 3 | 18 |

合計約 4,600 個 Ruby 方法全部審過。沒有 Rust 對應的方法經查幾乎都是 Ruby 端的死碼（沒有呼叫者、旗標關閉、或只給 client 建置腳本用）。唯一可觸發卻沒移植的是成就條件 `other_duel_cnt_check`（見 M8）。

產生器的忠實度另外實跑驗證過：重跑 `dump_protocol.rb`、`dump_item_effects.rb`、`dump_achievement_conditions.rb`、`dump_quest_constants.rb`，輸出與倉庫內 JSON 逐位元組相同；`gen_feat_table.py` 重跑後與 `feat_table.rs` 相同；`duel_events.json` 涵蓋每個 `regist_event` 欄位；1,728 列 Feats.csv 的條件產生器兩邊輸出 0 差異；13 個服務的每個接收指令在 Rust 都有處理分支。

## 高嚴重度（正常遊玩就會出現，主審已親自複核）

- **H1 必中之契（Infallible Deed）比的值不對**：Ruby `chara_card.rb:14492/14518` 的 `owner.move_point` 實際呼叫 `Entrant#move_point`，回傳 `tmp_power`（本回合移動點，`entrant.rb:1321`）。Rust `rule/feats2.rs:1419`、`:1428` 讀的卻是 `ents[].move_point` 欄位，也就是距離變化量（`entrant.rs:826`）。結果是強制對手換角在 Rust 幾乎從不發生。
- **H2 針灸（Acupuncture）方向判斷**：Ruby `chara_card.rb` `finish_acupuncture_feat` 用 `foe.get_direction == 0`，這對 PEND、STAY、CHARA_CHANGE 都成立。Rust `rule/feats1.rs:1690` 用原始欄位 `direction == 0`，只有 STAY 成立。對手選擇換角時，Ruby 會取消換角，Rust 會讓它成立。
- **H3 Match 與 Game 重複登入擠掉舊連線**：Ruby 先同步登出舊連線再登記新連線（`ulserver.rb` 的 pushout）。Rust 只送 `PushOut` 就立刻登記新連線（`services/game.rs:1350`、`services/matching.rs:1556`）。等舊連線之後執行 `logout` 時，`online.delete(ctx, Some(player.id))`（`game.rs:1443`、`matching.rs:1616`）會把新連線從線上名單刪掉。Game 會讓對手收到 ERROR_DUEL_OPPONENT_LOGOUT、對戰開不起來；Match 的新連線可能被踢出頻道。Quest 與 Raid 有先呼叫 `delete_player`，所以沒有這個問題。
- **H4 登入獎勵表多一筆**：Rust `services/lobby_login_bonus.in` 有 149 筆，Ruby `LOGIN_BONUS_ITEM` 實際 eval 出來是 148 筆。多出來的 `[3,0,2,1]` 是緊接在後的 `EVENT_LOGIN_BONUS`（`locale_constants.rb_sb:405`）被誤抄進表裡，所以每日登入獎勵的抽選機率不同。
- **H5 DataServer 登入時的牌組檢查少一段**：Ruby `avatar.rb:1443` 會對每個裝備或事件卡欄位跑 `slot_check`，不合法就把整副牌組退回卡冊。Rust `db/avatar.rs:343` 的 `deck_clean_up_all` 註解自己寫了「slot_check is not ported yet」，所以這類牌組不會被重置。
- **H6 `quest_all_out` 的 Ruby 迭代 bug 沒有保留**：Ruby `avatar.rb:3456` 一邊 `each` 一邊對同一個快取陣列 `delete`，相鄰的進行中、已解或失敗任務每隔一筆就會被跳過，留在玩家身上，也不寫清除紀錄。Rust `db/avatar.rs:392` 全部清掉，所以登入後的 DB 狀態與任務清單不同。
- **H7 Auth：verifier 為 NULL 的帳號可以免密碼登入**（安全性）：Ruby `srp.rb:40` 對 nil 呼叫 `.hex` 會丟例外，登入不可能成功。Rust `services/auth.rs:142` 把缺少的 verifier 當成空字串（0），共享秘密因此可以預測。Rust 自己建立的 `prf_owner`（ROLE_ADMIN，`db/player.rs:176`）與 CPU 帳號都沒有 verifier。

## 中嚴重度

- **M1** 有四處技能直接改 `cards_max`，沒有經過會送出 `sc_entrant_cards_max_update_event` 的 setter：`feats2.rs:1282`、`:1439`、`:1549`、`feats3.rs:1848`。另外 `feats1.rs:1698`（解剖）與 `feats2.rs:262` 也是。Ruby 的 `cards_max=`（`entrant.rb:1283`）每次都會送這個封包，所以 client 會少收到。
- **M2** 有三處技能沒有考慮 Gregor 技能吸取（skill drain）蓋掉的技能欄位。Ruby 用的 `get_feat_nos` 會反映覆寫，Rust 讀的是原始技能清單：坦豪瑟之門 `feats1.rs:1648`、鴉爪 `feats3.rs:3030`、Raul 的 Claymore 連鎖 `traps.rs:182`。Rust 可能啟用已經不存在的技能，之後在 `feat_id(..).expect()` panic。
- **M3** Quest 同 IP 送任務的冷卻時間：Ruby 是 8 小時（`constants.rb:297`），Rust 是 24 小時（`services/quest.rs:32`）。另外 Rust 把冷卻記在單一行程的記憶體裡，Ruby 則放在各 Quest 伺服器共用的 memcached。
- **M4** Raid 登出：別人已經擊倒 Boss、這個玩家在對戰中登出時，Ruby 會因為未定義的 `ERROR_PRF_INV_IS_NONE` 丟 NameError，後面的登出流程全部跳過，對戰也沒有退出。Rust `raid.rs:1118` 會記錄錯誤後照樣完成清理。
- **M5** `MultiDuel#set_turn` 在 Ruby 會同時設定 `@three_to_three_duel_counter`。Rust `feats2.rs:72` 只設 `turn`，所以 Raid 用時計技能時的回合上限不同。
- **M6** Data 的排名資訊：Ruby 用登入時快取在 avatar 上的分數（之後不更新），Rust 每次重讀 DB，所以對戰後送出的 rank 與 point 不同（`get_rank`）。
- **M7** 好友清單中有沒有 avatar 的玩家時，Ruby 會送 avatar id 0，Rust 則整個 `sc_friend_list` 都不送（`db/social.rs`）。同一個根因也會讓 Rust 用雜湊加入渦失敗（`profound.rs:712`）。
- **M8** 成就條件 `other_duel_cnt_check`（紀錄 822–825）沒有移植：Rust 只記警告並回傳 false（`db/achievement.rs:1452`）。
- **M9** 成就新清單的快取：Ruby 把 `get_new_list` 放進 memcached 且不會過期，活動開始或結束要等重啟才生效，結束後還會不停建立新的成就列。Rust 每次重新計算。同一區的 `event_point_cnt_check` 在 Ruby 會呼叫不存在的 `get_achievement` 而崩潰，Rust 正常執行。
- **M10** 使用不在效果表裡的道具（出貨資料裡有 item_no 500–505）：Ruby 會先執行 `@reward.update` 再丟錯，Rust 在那之前就中止（`live_avatar_items.rs:417`）。
- **M11** 合成素材與刪除牌組：Ruby 讀的是卡冊的 Sequel 快取關聯（過時資料），Rust 每次讀新資料。重複送同一個素材 id 時，Ruby 會再套用一次，Rust 回傳失敗。
- **M12** GlobalChat 求援佇列：送出索引超過名單長度時，Ruby 的 `slice` 回傳 nil 並丟例外，之後停止發送；Rust 會繞回開頭繼續發送。
- **M13** 對戰中送負的換角索引或未知的方向值（只有改過的 client 能送）：Ruby 從尾端取卡，或讓對戰凍結；Rust 直接忽略。
- **M14** 牌組欄位存了 `deck_position = -1`（需要改過的 client）：Ruby 的 `ret[-1]` 會把它算成第 3 位角色，Rust `db/duel_load.rs:211` 直接跳過。
- **M15** 封包分段：一個指令跨兩次 TCP 讀取時，Ruby 會丟棄，Rust 會緩衝；1 位元組的指令會讓整個 Ruby 行程崩潰。另外 Rust 遇到 `accept()` 錯誤會讓整個行程結束（`net.rs:200`）。
- **M16** Sequel `save_changes` 只寫有變動的欄位，Rust 多處無條件寫入整列或 `updated_at`，例如 Auth 斷線時會再加一次 `total_time`。`Player#logout` 的 `total_time` 在 Rust 被截成整數，Ruby 存的是浮點數（`player.rs:447`）。

## 低嚴重度與共通模式（細節見各區報告）

- **NULL 欄位**：Ruby 遇到 nil 會丟例外，Rust 多半當成 0 或 ""，散在各模型。出貨資料觸發不到，但資料壞掉時行為不同。
- **快取**：memcached 與 Sequel 快取（商店價格、渦寶物、CombineCase、頻道清單等）在 Rust 改成每次查 DB 或只存在單一行程裡。營運中改資料時，生效時機不同。
- **時區**：Rust 一律用 UTC，Ruby 用本地時間（腳本、Harden/Absorp 的分鐘數、渦雜湊）。主機不是 UTC 時才會有差。
- **計時器模型**：Ruby 用一個全域 tick 處理所有對戰與 AI，一場出例外會讓其他場跳過一個 tick；Rust 每場各自獨立。
- **產品碼裡的測試掛鉤**：`UNLIGHT_SRP_RAND`、`UNLIGHT_LOGIN_BONUS_INDEX`、`UNLIGHT_HALLS_MUTATION_PLAYER`、`UNLIGHT_WEAPON_*`、`UNLIGHT_DEBUG_DECK` 等環境變數。沒設就沒有差異，但萬一在正式環境設了，例如 SRP 秘密會被固定。
- **過時的註解**：`services/quest.rs:7` 說 quest 道具效果「Not ported yet」，但實際上已經實作。

## 前提與限制

- `sort_by` 在相同鍵值時的順序：Rust 假設穩定排序。本機 Ruby 2.7.8 驗證時是穩定的（它委派給 glibc 的 `qsort_r` 合併排序），但這取決於部署環境的 glibc 版本。
- Ruby 載入的是 `constants/locale_constants.rb`，這個檔案不在倉庫裡。審查與 dumper 都假設它和 `locale_constants.rb_sb` 相同。
- 這是靜態審查。H1 到 H7 都經主審重讀兩邊程式碼確認過；M 與低嚴重度項目由分區審查員複核，標了 CONFIRMED 或 LIKELY。
