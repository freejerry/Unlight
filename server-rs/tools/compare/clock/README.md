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
