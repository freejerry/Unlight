# 固定種子隨機比對（大廳、任務、Raid 資料等非對戰亂數）

原版每個收到的命令開頭 `srand(N)`（`kernel-srand.rb` 以 `RUBYOPT=-r…` 載入，把 `ULServer#do_command` 換成同樣內容加上 srand），Rust 以測試用環境變數 `UNLIGHT_KERNEL_SRAND=N` 在 net.rs 每個命令開頭把 `Kernel#rand`（`rule::rng::kernel_below`）重設成同種子的 Ruby 亂數。對戰仍用 `UNLIGHT_DUEL_SEED`。

`ksr-batch.sh SEED`：重建 raw-cmp 場景，比對原始位元組、抽卡（cs_draw_lot 0–3）、登入獎勵、任務尋找（cs_get_quest 多張地圖）、武器合成 30 案（../combine-fz）。tm.sh 在 ../combine-fz，tq.sh 是 Quest 版。

2026-12-04：種子 5、9、23 全部一致（只差 remainTime 時鐘）。改成統一亂數時順手修正：Raid 頭目 profound_hash 先於 map_id/pos_idx 抽亂數、hash 用本地時間字串（Time.now.to_s）。
