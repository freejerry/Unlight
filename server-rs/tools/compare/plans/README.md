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
| multi-opponent-knockout | 6 | `FXB_CARDS=30 FXB_EXP=2000 FXB_CLEAR=35 FXB_MAP=36 FXB_QUEST=970 FXB_SEED=1` | q970-knockout.json |
| q817-opening-hover、q817-opponents | 6 | `FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,0 FXB_QUEST=817 FXB_ENERGY=7`，`PX="--after-duel cs_quest_next_land=1;1;5 --after-duel …;6 --after-duel …;10"` 連走四戰，`build_q817.py` 切成四段 | q817.json |
| q819-feat496 | 85 | `FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,3 FXB_QUEST=819 FXB_ENERGY=7` | q819-feat496.json |

以上十一案在 Rust 後端全部通過（2026-12-02）。

多戰路線：`unlight-probe --after-duel SPEC`（可重複）在每場對戰結束且連線安靜後送出下一格；腳本檔可以是陣列，每場對戰一份。Q817 四戰在 Ruby 與 Rust 的封包除了一個 keep-alive 外完全相同。

`UNLIGHT_QUEST_FOE_DAMAGE=16,16,21`（Rust）對應前端隔離測例替原版 Ruby 設定的敵方起始傷勢；原版寫死 `[0,0,0]`，沒設這個變數時行為不變。
