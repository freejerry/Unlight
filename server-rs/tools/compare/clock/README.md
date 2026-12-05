# 時間邊界差分（兩版共用固定時鐘）

原版以 `RUBYOPT=-r…/clock-file.rb`、`UL_CLOCK_FILE=檔案` 載入，Rust 以測試用環境變數 `UNLIGHT_CLOCK_FILE=檔案`：檔案寫著自 epoch 起的微秒時，原版 `Time.now`、`Date.today`、`DateTime.now` 與 Rust `time::now` 都固定在那一刻；檔案空白就用真實時鐘。原版 ULServer 的連線計時（ulserver.rb）照舊走真實時鐘，與 Rust 一樣。

- `stage.sh`：cmd-cov 場景（cr 原版、cx Rust，13 個服務）加上固定時鐘與 kernel-srand（`SRAND`，預設 5），再套 `../cmd-cov/fixture.sql` 與 cq2。
- `clockfz.py SEED N`：每案把時鐘固定在日、月、年、閏日邊界（含隨機微秒），把 cq 的行動力回復時間、特賣期限、建立時間、登入與登出時間、配件到期與裝備狀態、待發現任務的 find_at、成就期限與狀態、渦關閉時間設在該刻前後幾秒，送大廳、任務、RaidData 指令，比對回覆與所有資料表（`DBCMP_TIME=1` 連時間欄位一起比）。
- `admclock.py`：update_ranking、extend_limit、extend_parts_limit、extend_sale_limit 在週、日、年邊界執行（`../admin/adm.sh`），時間欄位放在「昨天 0 時」前後。

- `apfz.py SEED N`：資料服務登入時的補償道具（avatar_apologies）內容隨機比對：2 月 30 日、月份名稱、缺欄位、超出範圍的日期、重複日期、缺 `_`、各種寶物。
- `tvrank.py`：角色人氣排名（種類 5）只在 2014-04-28 前顯示，時鐘放在那一刻前後。

2026-12-04：clockfz 種子 1（3 案）、2（60 案），admclock 6 個時刻 × 4 個腳本，全部一致。

找到並修正（登入日期放到 2006、2012 年後）：原版登入時若 login_at 早於 `EVENT_START_ITEM_SEND_CHECK_AT`（2006-09-14 13:15 本地時間）會送道具 356，Rust 原本省略；角色人氣排名在 2014-04-28 前會回傳，Rust 原本一律不送；2012、2115 年的判斷時刻改用本地時間（原版 Time.local / Time.new）。修正後 clockfz 種子 3（40 案，含舊登入日）、apfz 種子 2（80 案，只差真實時鐘秒數）、tvrank 4 個時刻全部一致。

`itemsweep.py [FROM] [TO]`：全部 456 種道具，每次登入十種，大廳 `cs_avatar_use_item` 與任務 `cs_avatar_use_item=inv;1` 各用一份（`ITEM_SVCS=RD,R,G` 改在 RaidData、Raid、Game 各用一份，原版在 RaidData 與 Game 各有 6 次例外，Rust 回覆相同）（固定時鐘、kernel-srand），比對回覆與全部資料表。找到並修正：任務伺服器的 `update_energy_max_event_handler` 送 `ret[0]`，而事件回傳的是整數 energy_max，Ruby `Integer#[0]` 是最低位元，所以原版送 0 或 1；Rust 原本送整個 energy_max。修正後全部一致。

`latenotice.sh`（`TAG`、`BODY`、`LATE`）：cq 登入大廳時沒有 avatar_notices 列，4 秒後才由「別的伺服器」寫入（襲擊、一般通知），接著照客戶端順序讀取與清除通知。原版因為登入時快取了「沒有通知列」，清除不生效、通知一直留著；Rust 一致（回覆與資料表相同，兩種內容）。

`exfz.py SEED [FROM] [TO]`：全部 1527 張角色卡的卡片兌換（`cs_request_exchange`），每次登入十張，卡冊放入隨機數量的材料（少一張、剛好、多一張）與隨機 c_id 卡（硬幣、碎片、高稀有度用得到），三成重送一次。2026-12-04 種子 1：153 批全部一致。

`deckfz.py SEED N`：牌組編輯隨機比對。先在卡冊放 30 張角色卡與 24 張武器、事件卡，每案送 20 個隨機大廳指令（角色卡與裝備卡在牌組間移動、越界的位置與索引、別人的或不存在的 ID、牌組名稱、刪除、目前牌組、複製、上限檢查）。2026-12-04 種子 1（3 案）、2（80 案，1600 個指令）全部一致。

`questfz.py SEED N`：任務服務隨機指令（不打對戰）：每案隨機任務進度、通關數、行動力、任務點數、任務欄上限，送 15 個指令（任意地圖與尋找時間取得任務、地圖資訊、對自己的／別人的／不存在的任務確認、開始、放棄、刪除、尋找檢查、贈送、任務紀錄、購買與使用道具）。2026-12-04 種子 1（3 案）、2（100 案，1500 個指令）全部一致。

`socialfz.py SEED N`：好友關係隨機比對：每案在 cq、cq2 與假玩家 500–519 之間放隨機好友連結（各種狀態、雙向、重複）與隨機好友上限，送大廳好友申請、確認、刪除、封鎖、清單，與資料服務的好友清單、邀請、回歸邀請、他人資訊、角色搜尋。2026-12-05 種子 1（3 案）、2（100 案，2000 個指令）全部一致。

`achfz.py SEED N`：成就判定隨機比對：每案隨機角色等級、勝場、BP、任務進度、寶石、經驗、行動力，隨機改 cq 三分之一成就欄的狀態、進度、期限、代碼，再加最多 30 個隨機成就欄（含重複），送成就檢查（有無通知）、特殊成就檢查、成就資訊、可選獎勵、清通知。2026-12-05 種子 2（100 案）：1068 次達成、1794 次新增成就、1792 張卡與 1098 個道具獎勵，全部一致。

`raidfz.py SEED N`：RaidData 隨機指令：每案六個渦（資料 1001、6、14、3082，各種狀態，期限在固定時刻前後，複製類型、擊破獎勵、發現者隨機），cq 與假玩家的參加紀錄隨機，送 15 個指令（放棄、到期檢查、更新清單、首領 HP、排名、渦代碼、以代碼取得、設定、分享給好友、清通知、牌組）。2026-12-05 種子 1（3 案）、2（100 案）全部一致。

`strfz.py SEED N`：怪字串欄位隨機比對（牌組名、角色名檢查、角色搜尋、玩家存在、好友邀請、回歸邀請、渦代碼、聊天、Raid 留言、求助清單）：表情、4 位元組 UTF-8、無效 UTF-8 位元組、分隔符、超長字串、空白、百分號與反斜線。探測器的字串值可寫 `hex:` 送原始位元組。`KEEPGOING=1` 遇差異不停。2026-12-05 修正後種子 3（40 案）全部一致。修正：Raid 留言的無效 UTF-8 在原版存檔時出錯（不存、不回）；牌組名、邀請與回歸紀錄原樣保存無效位元組並原樣送回（`unlight_protocol::rawstr`）。

`badname.sh`：以無效 UTF-8 角色名建角（原版建角成功，但之後每次角色存檔的名稱唯一性驗證都出錯，建角流程停在新手禮物、這次連線的角色事件不再送出），再跑大廳、資料、聊天、任務、全服聊天指令。2026-12-05 7 段全部一致。

2026-12-05 種子 7 的 clockfz 找到行動力回復時間差 1 微秒：Ruby 的 `Time - Float` 用浮點的精確值、存檔時截斷微秒，Rust 改用 `time::sub_float_secs`／`add_float_secs` 與 `Float#divmod`。修正後 clockfz 種子 7（15 案）、strfz 種子 4（25 案）全同。

`truncfz.py [SERVICES]`：12 個服務每個接收指令送截斷封包（空內容、只有第一欄；`ALLCUTS=1` 每個截斷位置），每 6 個一批，比對回覆與資料表；有差異時把 Rust 資料庫從原版還原後再跑下一批（`KEEPGOING=1`）。2026-12-05 找到並照原版修正：`cs_change_favorite_chara_id` 缺值時先存 nil 再在通知出錯、`cs_block_apply` 缺值時建立對象為 nil 的封鎖再出錯、`cs_quest_confirm` 缺牌組時把 deck_index 存成 nil、之後放棄任務在牌組狀態通知（Quest 有監聽）出錯而不刪任務。修正後 42 批只剩 Match／Raid 的頻道人數：兩版都由 60 秒計時器寫入，差在計時器相位，等一分鐘後兩邊都是 0。
`ALLCUTS=1` 48 批（c469357 後）只有開房的房間代碼不同（原本就是亂數）。

- `extfz.py SEED [SERVICES]`: extreme integers (0, -1, 2^31, 2^32-2, ...) and long/odd strings in every command field.
  Seeds 1-4 (54 batches each): only channels.count differs (60 s timer phase).
- `termcmp.sh`: SIGTERM each service (match, game, quest, raid-data, lobby, auth) on both stacks while cq is logged in,
  then compare databases. Ruby 2.7 ends at the first database access inside the TERM trap (Sequel mutex ThreadError);
  Rust copies this with `db::set_in_trap` (D24/D25). 2026-12-05: all six identical, channels.state stays 0 on both.
- `repfz.py SEED [SERVICES]`: every command with plausible values sent REP=3 times back to back (PACE=0.05).
  2026-12-05 seeds 1, 2 (78 batches each): all replies and tables identical.
- `../frame/rawframe.py RUBYPORT RUSTPORT [CASES]`: raw client framing on Auth (split frames, length 0/1, missing
  newline, 15000/20000-byte bodies, invalid command numbers up to the ErrorMAX disconnect, 4000 keep-alives in one
  write). 24 cases, raw reply bytes and close state identical. `len1_then_ka` ends both reactors (stage goes down).
- `sigcmp.sh SIG SVC...`: cq logged in to Auth and SVC, every service of both stacks gets SIG; player row and all
  tables (time columns too) compared. D26-D27 (2026-12-05): TERM lobby/match/quest/raid-data/data/chat/raid, USR1,
  USR2, ALRM, INT all identical; every process ends.
- `../cmd-cov/chaosduel.sh TAG CHAOS_SEED [PCT]`: seeded first quest duel with `PROBE_CHAOS` (repeated and
  out-of-phase duel commands, odd card ids). 2026-12-05: 20 of 24 runs identical, the rest rerun below.
  All 24 identical on rerun. Seed 11 chaos 3,60 run 4 more times: three identical, and in the fourth Ruby itself
  took another branch (150 differences from the earlier Ruby runs). A command that lands right as an AI phase timer
  fires is a race in the original too, so a single divergent run needs a rerun before it counts.
- `conc.sh TAG PORT FLAGS "A sends" "B sends"` (`|`-separated; UA/UB users, DELAY_B 0.5 s) and `concsuite.sh`: two
  players at once. 2026-12-05: mutual friend apply/confirm/delete, mutual block, Data invite/comeback, the same
  account twice on Lobby/Data/Quest/Match, room create+join, room delete during join, global and channel chat: all
  identical. Quick match of cq/cq2 registers on both but never pairs (same IP, DUEL_IP_CHECK), same on both.
  Ranked channel (`update channels set rule=4, cpu_matching_type=0` on both, flush memcached, wait 70 s for the
  check_boot refresh): cq and cq2 are paired on both. The quick-match stage, room id, time limit, CPU room pick and
  the negotiation sign now use the Kernel generator (kernel-srand twin) instead of the thread generator, so the
  match_logs rows are equal. The order in which two idle probes close at the same moment is a race on both.
- Idle connections (2026-12-05): a Match player with a room, silent for 250 s, gets sc_keep_alive at the same
  seconds on both and is unbound after 3 minutes (room exit, channel exit); a silent Game connection gets the same
  keep-alives and stays. Replies and tables identical.
- Long strings (2026-12-05): 65000-byte and 20000-kana values arrive in several reads; both servers drop the
  split frame and the rest of that read (no reply, nothing written). 3000-byte and 1000-kana deck names, quest log,
  find_avatar and channel chat: replies and tables identical.
- `../frame/halfclose.py PORT N [GAP]` (D29): N keep-alives in one write, then shutdown(SHUT_WR). EventMachine
  writes at most 16 outbound pages per reactor turn and the read that finds EOF closes, so Ruby answers
  min(N,16); with a 0.5 s gap before the half close all N. Rust now queues pages the same way (ConnCtx::backlog,
  write_pages): N = 1..200 equal, rawframe.py still all equal.
- D30: every Ruby entry file calls `EM.set_descriptor_table_size(10000)` (soft RLIMIT_NOFILE 10000, hard raised
  when lower and allowed). Rust main does the same (`net::set_rlimit_nofile`). Started under `ulimit -Sn 1024`
  (hard 20000): /proc limits 10000/20000 like Ruby's Lobby, 1100 idle Lobby connections and a login still succeeds.
- D31 (new database): the SQLite adapter creates a missing file (create_if_missing), initialize_CPU_deck looks up
  the CPU player only inside `CpuCardData.all.each`, and each model's table check + create is one IMMEDIATE
  transaction so that 13 servers started at once on a new file do not race. 13 services on a missing and on a
  0-byte file: all alive, 73 tables, no players.
- One hour idle (2026-12-05): cq on Lobby and cq2 on Data, silent for 3750 s: both get one sc_keep_alive from the
  hourly check_connection (registration minute slot) about 3600 s after login (the 60 s timer's phase differs by a
  few seconds), stay connected, tables identical.
- `pencmp.sh`: Lobby login with players.penalty / state per case (lock, warn, comeback, -1, NULL; state NULL/1/2/3).
  NULL is Ruby nil: `nil & x` is false and `false != 0` is true, so a NULL penalty locks the account and a NULL
  state reads as authed (auth_fail); `nil | x` is true (stored 1). Fixed in `db::player::Rb`; 2026-12-05 all 15
  cases identical.
