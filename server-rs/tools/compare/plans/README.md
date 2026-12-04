# check_source_battle 的 `--plan` 檔

前端分支的 `tools/legacy-web/check_source_battle.py` 有一批案例需要「原版 Ruby 牌序」計畫檔。這裡的檔案是用種子固定的原版 Ruby 重新錄的，再拿去對 Rust 後端跑同一個案例。

- `planrec.sh SEED "FXB 環境變數" SCRIPT.json OUT.json`：建立種子固定的原版 Ruby 場景，用 `fx-battle.rb` 準備帳號，`unlight-probe --quest --autoplay --duel-script SCRIPT.json --plan-out OUT.json` 照腳本出牌並錄下指令與回覆（`opcode`、`fields`、`bodyHex`）。路徑是驗收環境 `/tmp/accept` 的，換環境要改。
- 腳本格式：`{"<回合>": {"dir": n, "move": [[id, up, 手牌位置]], "attack": [...], "defense": [...]}}`；`"raw": ["cs_...=.."]` 取代整個移動階段；沒列出的回合由固定策略出牌（`--move-cards N`），`"keep": [id]` 保留不出。
- 錄到的紀錄要裁成檢查腳本要的範圍，並補上它讀的欄位（牌庫張數、手牌快照等可由封包推得）。
- 需要打贏的案例先在 Rust 上找牌序：`trial.sh 對局種子 起 迄` 用 `planrec.sh` 留下的資料庫快照平行跑 `unlight-probe --smart cards.json --policy-seed N`（依牌面出劍、箭、盾並決定進退），`eval.py` 列出各場的換人與結束回合，`toscript.py` 把選中的紀錄轉成 `raw`、`raw_attack`、`raw_defense` 腳本，再交給 `planrec.sh` 在原版 Ruby 重播。Q970 那一場前 5 回合 Ruby 與 Rust 的 379 個封包完全相同。方向值：-1 前進、0 停留、1 後退、3 換人。
- `sop-battle.sh "案例|對局種子|FXB 環境變數|--plan 檔"` 在 Rust 上跑。

| 案例 | 種子 | 帳號準備 | 計畫檔 |
| --- | --- | --- | --- |
| combat-heal | 4 | `FXB_CARDS=23 FXB_DMG=2,0,0` | combat-heal.json |
| event-heal | 3 | `FXB_CARDS=24 FXB_DMG=1,0,0 FXB_EVENT=37:1` | event-heal.json |
| event-chance | 3 | `FXB_CARDS=3 FXB_EVENT=36:0` | event-chance.json |
| q1-stock-reshuffle | 0 | `FXB_CARDS=2001 FXB_GEAR=208` | stock-reshuffle.json |
| q1-mixed-passive-rows | 0 | 同上 | mixed-passive.json |
| q1-multirow-hand | 0 | 同上 | multirow.json |
| q1-own-chance-reshuffle | 0 | `FXB_CARDS=2001 FXB_GEAR=208 FXB_EVENT=36:1` | own-chance.json |
| q1-own-chance-reshuffle（攻擊階段） | 0 | `FXB_CARDS=2001 FXB_GEAR=208 FXB_EVENT=36:1`，`PX="--move-cards 8"`，腳本 own-chance-attack-script.json（第 6 回合移動階段先出 6 張，攻擊階段 CS28 出 #925，重洗 48 張，牌堆 3 → 51 → 46） | own-chance-attack.json |
| multi-opponent-knockout | 6 | `FXB_CARDS=30 FXB_EXP=2000 FXB_CLEAR=35 FXB_MAP=36 FXB_QUEST=970 FXB_SEED=1` | q970-knockout.json |
| q817-opening-hover、q817-opponents | 6 | `FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,0 FXB_QUEST=817 FXB_ENERGY=7`，`PX="--after-duel cs_quest_next_land=1;1;5 --after-duel …;6 --after-duel …;10"` 連走四戰，`build_q817.py` 切成四段 | q817.json |
| q817-terminal | 6 | 同上；牌序 q817-terminal-script.json（四戰都不留傷勢，末戰 18 回合） | q817-terminal.json |
| q817-post-dice | 13 | 同 Q817；`PSQL="update quests set quest_land_id_0_1=20133 where id=817"`、`GWCSV=817:20133`、敵方起始傷勢 16,16,21；牌序照 qa.md | q817-post-dice.json |
| q819-feat496 | 85 | `FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,3 FXB_QUEST=819 FXB_ENERGY=7` | q819-feat496.json |

| q973-transform | 0 | `FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=35,1,-1 FXB_QUEST=973 FXB_ENERGY=9`；`PSQL` 把 20253 放首格、`GWCSV=973:20253`、敵方起始傷勢 39,0,0；計畫檔的回覆要拿掉 SC80 | q973-transform.json |
| q973-turn18-transform | 0 | 同上，另加 `GWHP=30:512`、`PSQL` 把 chara_cards 30 的 hp 設 512，不設敵方起始傷勢；打法 `--attack-pct 0 --stay-pct 30`（trial 種子 3），第 18 回合變身時我方 29 HP、敵方 40 | q973-turn18.json |
| q20855-passive-rows | 2 | `FXB_CARDS=30 FXB_MAP=300 FXB_QUEST=20855 FXB_EX=123`（`FXB_EX` = `srand(n)` 後呼叫 `get_ex_quest`，-1 為搜尋）；第 1 回合防禦出 458、攻擊出 16 與 26，莉莉受 5 點傷害後被動 20 換成 21；`build_q20855.py` | q20855-passive.json |
| q20018-foe-chance-reshuffle | 0 | `FXB_CARDS=30,10,40 FXB_MAP=201 FXB_QUEST=20018 FXB_EX=-1`（EX srand 8）；牌序 q20018-script.json（quest-sim 搜尋而得），`PX="--exit-turn 12" planrec.sh` 在原版 Ruby 重播後 `build_q20018.py 紀錄 q20018-sim.json 輸出`；前端須為 d312a2e 以後（移動階段奪牌 SC89、第 11 回合敵方攻擊牌依計畫判斷） | q20018-foe-chance.json |

以上十七案在 Rust 後端全部通過（2026-12-02）。

多戰路線：`unlight-probe --after-duel SPEC`（可重複）在每場對戰結束且連線安靜後送出下一格；腳本檔可以是陣列，每場對戰一份。Q817 四戰在 Ruby 與 Rust 的封包除了一個 keep-alive 外完全相同。

`UNLIGHT_QUEST_FOE_DAMAGE=16,16,21`（Rust）對應前端隔離測例替原版 Ruby 設定的敵方起始傷勢；原版寫死 `[0,0,0]`，沒設這個變數時行為不變。

## 找出符合檢查腳本寫死條件的牌局（q817-terminal）

檢查腳本寫死了原錄檔的事實：第 2 回合骰點 `4,5,0,3,5,3,5,2,4,3` 加技能 491、第 10 回合棄 #62（手牌第 6 張）、第 15 回合玩家攻擊擊倒第一個箱子、第 16、17 回合棄 #30、#61、第 18 回合滿血獲勝且最後一手是防禦。做法：

- 末戰單獨跑：`TSQL="update quests set quest_land_id_0_1=20133 where id=817"` 把末格地形放到首格（封包與正式路線的末戰相同）。
- `TICK=2`：`UNLIGHT_QUEST_TICK_MS=2` 加 `UNLIGHT_TIME_SCALE=50`，Rust 對戰快 50 倍，封包與正常速度逐一相同，一局約 17 秒。
- `auto.py 起點紀錄 K`：固定前 K 回合，後面用 `--smart` 策略（`--attack-pct`、`--stay-pct`、`--dump-pct`、腳本 `keep`）換種子重跑，條件成立就把固定範圍往後推（`eval3.py` 判讀）。
- 找到後 `toscript.py` 轉成腳本，四戰合成陣列交給 `planrec.sh` 在原版 Ruby 重播；Ruby 的末戰封包與 Rust 搜尋到的相同。

## 隔離首格測例（q817-post-dice、Q973）

前端的隔離測例把末格地形移到首格並給敵方起始傷勢，三處要一致：

- 資料庫：`PSQL="update quests set quest_land_id_0_1=地形 where id=任務"`（`planrec.sh`、`sop-battle.sh` 在帳號準備後執行）。
- 前端閘道的任務目錄：`GWCSV=任務:地形`，`sop.sh` 改用 `serve-csv.py` 啟動閘道，它複製一份 CSV 改掉首格再交給前端的 `serve.py`，前端分支的檔案不動。
- 敵方起始傷勢：Rust 用 `UNLIGHT_QUEST_FOE_DAMAGE=16,16,21`；原版 Ruby 的場景副本由 `ruby_stage_patch.py` 改成讀 `/tmp/claude-0/qd/foedmg`（`planrec.sh` 的 `FOEDMG`）。原版程式本身寫死 `[0,0,0]`。

## 對戰模擬器 quest-sim（q20018）

`quest-sim <db> <duel.json> <決鬥種子>` 在行程內重跑一場任務對戰（每秒數百場），每行標準輸入一個 JSON 工作（`script` 各回合的 raw／raw_attack／raw_defense、`policy` 隨機策略、`exit_turn`、`stop_turn`、`keep`）。duel.json 由 Rust 任務伺服器的 `UNLIGHT_DUMP_DUEL=檔案` 產生。`sim/` 內是搜尋腳本：`simlib.py`（呼叫與判讀）、`scr18/19/21/22.py`（篩開局）、`evo.py`（固定前幾回合、之後換隨機策略的演化式搜尋）。

q20018 搜尋用到的原版規則：補牌時玩家先抽、敵方後抽；敵方 AI 只會打出使用機會牌之前就在手上的移動牌，出牌順序依 AI 舊的雜湊鍵（模擬器 `turns[t].mvk`）；往後退時弓／移動牌不出；攻擊時距離 1 只出劍面、距離 2 以上只出弓面。找到的牌序在原版 Ruby 重播，851 個回覆與模擬器逐一相同（`build_q20018.py` 會驗證）。
