# 獨立差分模糊測試（原版 Ruby 對 Rust 後端）

這個目錄是對 `rust-backend` 分支的獨立驗證工具。刻意**沒有**使用或參考改寫過程留下的比對工具、驗收腳本、計畫檔或報告：協定、SRP、封包框架都是直接從 `app/server/src`（`protocol/ulserver.rb`、`protocol/command/command.rb`、`net/srp.rb`）重新寫的 Python 用戶端。

## 原理

- 同時啟動三套伺服器，都從**同一份資料庫快照**開始：原版 Ruby（13001 起）、Rust（14001 起）、第二套原版 Ruby（15001 起）。
- 每個序列用一個測試帳號同時登入三套，然後送出同樣的隨機指令：合法值、資料庫裡真的存在的 id、邊界值（0、-1、2^31-1、2^32-1）、超長字串、亂碼、多餘位元組、錯誤的命令編號、兩個命令黏在同一次寫入。
- 每送一個指令就送 `cs_keep_alive` 當作柵欄，收到 `sc_keep_alive` 之前的所有回覆就是這個指令的回覆，所以「沒有回覆」也能比對。
- 兩套原版彼此不同的地方視為亂數或時間（抽獎、登入獎勵、SRP 金鑰），不算差異；只有「兩套原版一致、Rust 不同」才記成差異。
- 跑完後關掉伺服器，逐表比對三份資料庫（略過 `*_at` 時間欄位），規則一樣。

## 環境

```bash
# Ruby 2.7 + 原版 Gemfile（去掉 mysql2）
cd verify/fuzz && BUNDLE_GEMFILE=$PWD/Gemfile bundle install
# 原版 stage：app/server 複製到 /tmp/fz/ruby/server，補上 *_orig 設定檔
#   db_config.rb、server_ip.rb 直接複製 _orig；constants/locale_constants.rb 用 _sb
#   script/constdata_keys.rb 自訂兩把金鑰（Rust 用同樣的環境變數）
#   net/crypt.rb：crypt.rb_orig 的 encrypt 回傳 Array，ULServer 無法組封包，改成回傳 String（唯一的行為修補）
# 主資料：原版 script/import_csv_data.rb（輸入 sb、y），需要 nkf（nkf-stub）與 Sequel blank 擴充
# CPU 帳號：seed_cpu.rb（原版 get_cpu_player 在空資料庫會當掉）
# 測試帳號：bootstrap.py 透過原版 Auth/Lobby 註冊與建角；enrich.py 給一半角色道具、卡片、任務與好友
```

`stack.sh up ruby|ruby2|rust SNAPSHOT` 啟動一套，`run.sh NAME SNAPSHOT [選項]` 跑一輪並比對資料庫，`campaign.sh` 在原版卡死時自動換新快照接著跑。

## 工具

| 檔案 | 用途 |
| --- | --- |
| `fuzzlib.py` | 封包框架、XOR、SRP 用戶端、依命令表編碼與解碼 |
| `dump_cmds.rb` → `cmds.json` | 直接載入原版 13 份命令表匯出（不是 rust-backend 的 commands.json） |
| `difffuzz.py` | 三方同步模糊測試；`--truncate`、`--nul`、`--framing` 打開已知會造成差異的變形 |
| `dbdiff.py` | 三份資料庫逐列比對 |
| `repro.py` | 重播指定指令並印出兩邊回覆 |
| `framing_probe.py` | 封包框架邊界案例 |
| `sweep_trunc.py` | 每個命令逐位元組截短（`trunc`）或在每個字串欄位放 NUL（`nul`） |

| `seedduel.rb` | 原版的預先載入檔：`FZ_DUEL_SEED` 設定時，在每個 `MultiDuel` 建立前 `srand`（Rust 用 `UNLIGHT_DUEL_SEED`）；並讓 `Module#name` 回傳可修改的字串（見下） |
| `mk_duel_db.py`、`seed_raid.rb` | 對戰用快照：每個角色一個可開打的任務、fz0100 起 3 張卡的牌組、fz0023 起各一個渦 |
| `duelfuzz.py` | 任務對戰（`--mode raid` 為渦戰）：依當下階段與手牌選命令，三套伺服器同送，最後比對整段訊息與每回合的訊息集合 |
| `pvpfuzz.py` | 雙人對戰：Match 建房、加入、Game 開打，兩邊輪流出命令；`--watch` 加一名觀眾從 Watch 觀戰 |
| `replay_duel.py` | 在另兩套伺服器（`stack.sh up ruby3|rust2`）重播一場記錄下來的對戰，逐步印出回覆 |
| `b2b.py`、`ttl_probe.py`、`late.py` | D15（回覆順序）、D16（快取到期）的重現與遲到回覆檢查 |

第二輪環境：`stack.sh` 啟動全部 13 個服務，並在每套伺服器的資料庫各放一列頻道（D14）。Ruby 2.7 的 `Module#name` 回傳凍結字串，原版（為 Ruby 1.9 寫）在渦戰、任務戰的結果階段對 AI 名稱 `force_encoding` 會丟例外、整場對戰停住；`seedduel.rb` 讓它回傳複本，等同舊版 Ruby 的行為。

結果與可重現案例見 `FINDINGS.md`。
