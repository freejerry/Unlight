# 武器合成隨機差分（CS16）

原版每次 `Avatar#combine` 開頭 `srand(N)`（`combine-srand.rb`，經 `RUBYOPT=-r…` 載入，只在 lobby.rb 生效），Rust 以測試用環境變數 `UNLIGHT_COMBINE_SRAND=N` 在每次合成前把 `Kernel#rand` 換成同種子的 Ruby 亂數，兩邊 `CombineCase` 與 `over_check` 抽到同樣的數。

1. `UL_COMBINE_SRAND=7 UNLIGHT_COMBINE_SRAND=7 RUBYOPT="-r/tmp/accept/combine-srand.rb" /tmp/accept/raw-cmp.sh stage`
2. `python3 combfz.py SEED N`：每案在 rawqa 的卡冊放隨機基底（一般武器 1–21、合成武器 9000–9005、10000、10002，隨機等級與經驗）與 1–6 張素材（5000–5029、6000–6005、一般武器），送隨機子集（含不存在與重複 ID）的 `cs_request_combine`，比對回覆（tm.sh）與卡冊武器列全部欄位。奇數種子偏向合成武器與 6000 系素材。

2026-12-04：種子 11（150 案）與 13（150 案，92 次合成成功）全部一致（一案為 SQLite 鎖定的偶發，重跑一致）。

`shopfz.py SEED N`（同一場景即可，不需種子）：隨機金額、特賣狀態（無、進行中、已過期）、卡冊錢幣，送 1–4 筆 `cs_avatar_buy_item/slot_card/chara_card/part`（含錯誤商店、種類、數量 0、-1、100），比對回覆與道具、卡片、武器、配件、寶石。2026-12-04 種子 5：120 案全部一致。
