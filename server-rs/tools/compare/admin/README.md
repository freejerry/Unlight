# 營運腳本對照（app/server/script 與 unlight-admin）

同一份資料庫各複製一份，原版 Ruby 跑 `script/*.rb`、Rust 跑 `unlight-admin`，餵同樣的標準輸入，最後比對所有資料表（時間只比到分鐘）與資料表結構。

- 準備：把一個 Ruby 場景的 `app` 複製成 `/tmp/accept/adm/ruby-stage-app`（`db_config.rb` 要有原版 `db_config.rb_orig` 的 `MYSQL_CONFIG`，memcached 埠改成自己的），`base.db` 用 `seed.py` 加 40 個角色（之後把 seedp 玩家的 role 改成 0、補牌組）。
- `adm.sh NAME "ruby 腳本與參數" "unlight-admin 子命令" "標準輸入" [前置 SQL]`
- `csvcmp.sh NAME "選項" "標準輸入"`：import_csv_data（Rust 在另一個有 data/csv 的目錄跑）。`PATH=…:$PATH` 放 `nkf-shim` 可模擬有 nkf 的環境。
- `bkcmp.sh NAME "選項" [前置指令]`：backup_db，比對兩邊 data/backup。

2026-12-04 結果：update_ranking、extend_limit、extend_parts_limit、extend_sale_limit、debug_item_ins、bp_ranking_reward、event_ranking_reward、ranking_event_reward、delete_all_cpu_data、create_event_profound、reset_model、import_csv_data（四種模式、有無 nkf）、backup_db（含舊檔改名）、update_const_keys 都一致。找到並修正兩處：沒有牌組的角色拿到卡時原版 `binder.id` 會丟 NoMethodError（Rust 原本寫進 deck 0）；反引號指令沒有 shell 特殊字元時原版直接執行，找不到程式丟 Errno::ENOENT（Rust 原本一律走 sh）。
