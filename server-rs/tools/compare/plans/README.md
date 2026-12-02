# check_source_battle 的 `--plan` 檔

前端分支的 `tools/legacy-web/check_source_battle.py` 有一批案例需要「原版 Ruby 牌序」計畫檔。這裡的檔案是用種子固定的原版 Ruby 重新錄的，再拿去對 Rust 後端跑同一個案例。

- `planrec.sh SEED "FXB 環境變數" SCRIPT.json OUT.json`：建立種子固定的原版 Ruby 場景，用 `fx-battle.rb` 準備帳號，`unlight-probe --quest --autoplay --duel-script SCRIPT.json --plan-out OUT.json` 照腳本出牌並錄下指令與回覆（`opcode`、`fields`、`bodyHex`）。路徑是驗收環境 `/tmp/accept` 的，換環境要改。
- 腳本格式：`{"<回合>": {"dir": n, "move": [[id, up, 手牌位置]], "attack": [...], "defense": [...]}}`；`"raw": ["cs_...=.."]` 取代整個移動階段；沒列出的回合由固定策略出牌（`--move-cards N`），`"keep": [id]` 保留不出。
- 錄到的紀錄要裁成檢查腳本要的範圍，並補上它讀的欄位（牌庫張數、手牌快照等可由封包推得）。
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

以上七案在 Rust 後端全部通過（2026-12-02）。
