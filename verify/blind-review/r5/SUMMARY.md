# 第五輪深審：rust-backend fec02d6

這一輪審查前幾輪還沒逐行看過的部分，由 3 位審查員負責：

- 用實際 gem 原始碼驗證先前對函式庫行為的假設。
- 檢查各資料表的直譯器與 Ruby 是否一致。
- 檢查封包編解碼的邊界值，以及模型載入路徑。

盲審規則不變，完整報告在 `r5/*.md`。

## 結果：0 高、1 中、12 低

### 用 gem 原始碼核對先前的假設

下載並比對的版本：

| gem | 版本 |
|---|---|
| dalli | 2.0.2–2.0.5 |
| sequel | 4.0 與 4.49（實際能執行的範圍是 4.33–4.49） |
| sqlite3 | 1.3.13 |
| eventmachine | 1.2.7 |
| daemons | 1.4.1 |

共核對約 44 條先前的假設，其中 4 條是錯的：

- **Dalli 遇到超過 1 MB 的值會拋錯**，不是警告後略過。所以第四輪的 D1 確認是差異，目前仍未修。
- **Sequel 讀 DATETIME 用的是 UTC**，因為 `constants.rb:395` 設了 `default_timezone = :utc`。Rust 的做法是對的，第二輪 02 #17 撤回。
- **Sequel 型別轉換失敗時預設不拋錯**，原字串會保留下來寫進 DB。這條修正了 bp_ranking_reward 的判斷，見 R5-2。
- **Dalli 在 memcached 斷線時會拋錯**，不是回傳 nil。Rust 同樣回錯，所以沒有差異。

### 中嚴重度

- **R5-1：成就 529–534 的 event_point_cnt_check，第二輪標為已修，現在重新打開。** Ruby 的 `achi_check_inv` 快取實際上永遠存不進去：inventory 物件經過 refresh 與 save_changes 後帶著 DB handle，Marshal 會失敗，Dalli 記錄錯誤後回傳 false。因此 Ruby 的這幾筆成就每次都會在 `get_achievement` 拋錯。Rust 卻能存入進度並清除這些成就（`db/achievement.rs:800`）。正式環境會不會遇到，取決於活動資料。

### 低嚴重度

- **R5-2 bp_ranking_reward 的武器 id 寫法**：營運者輸入 `5005.0` 或 `5e3` 時，Ruby 會發武器 5005 或 5000 給前 N 名，Rust 則中止腳本。輸入 `010` 時 Ruby 是 8、Rust 是 10，這點仍成立。
- **R5-3 EventMachine 關閉連線後仍處理已收到的資料**：最多再處理 10 個 16 KB 的區塊並執行其中的指令，Rust 只處理第一塊。
- **R5-4 epoll 伺服器關閉前的回覆**：Quest、Raid、RaidRank、RaidChat、Watch 這 5 個服務是先讀後寫，關閉前剛送的回覆在已有輸出排隊時仍會寫出，Rust 則丟掉。
- **R5-5 Dalli 2.0.2 不接受含空白或非 ASCII 的鍵**：2.0.3 以後與 Rust 都接受。
- **R5-6 啟動時的 flush_all**：Dalli 在 socket 失敗時不會重試，可能讓啟動中止；Rust 會重試。
- **B1 轉發 client 原始字串**：Rust 對送出的字串一律解碼，所以 Chat 訊息與房間名稱若含 `F4 8F BC..BF xx` 這類位元組序列，會被壓成一個位元組，可能變成 NUL 或換行。Ruby 原樣轉發。
- **B2 Boolean 欄位填入非布林值**：Rust 會 panic，Ruby 會送 `to_i`。用出貨資料觸發不到。
- **B3 Quest 的牌組檢查**：Rust 每次即時 JOIN 讀卡片，Ruby 透過 1 小時的模型快取讀。營運者刪掉卡片後，最長一小時內兩邊結果不同。
- **B4 Raid 開戰前數牌組卡片**：Rust 只數卡片實際存在的列，Ruby 數全部列。
- **成就檢查讀 DB 而非記憶體中的 avatar**：Rust 從 DB 讀等級、勝場等值，Ruby 用記憶體中可能過時的 avatar。需要改過的 client 或不尋常的指令順序才會遇到。
- **劇本直譯器只支援簡單常值**：Ruby 是把每行當完整 Ruby 程式碼執行，所以常數、hash、浮點數、八進位在 Rust 會失敗。目前沒有出貨的劇本。
- **武器效果表缺號**：出貨的武器卡有 155 張不在 WEAPON_EFFECTS 裡。Rust 只要這種武器放在牌組任一位置就 panic；Ruby 只在該位置有角色卡時才讀它。

### 確認一致

- **六張資料表的直譯器**：成就 45 種形式、道具 34 種、武器 253 筆、各常數表、劇本的 9 種行，以及對話選擇的 8 個方法，都逐一比對過。
- **封包編解碼**：每種型別的邊界值都一致，包括正負號、溢位、Float 截斷、nil、長度前綴與 zlib。
- **模型快取**：46 個模型的 TTL、鍵名與失效點都一致。第三輪的 S7 大致已修。
