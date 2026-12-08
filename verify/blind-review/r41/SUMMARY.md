# 第四十一輪盲審：常數、亂數、指令狀態把關（rust-backend 49999b8）

## 結果：沒有高嚴重度；1 個低偏中、其餘都是低或到不了

### 低偏中
- **C41-1（Game，改過的客戶端）**：Negotiation 本體不足 4 位元組時，Rust 的 `negotiation_nil`（game.rs:1555，a5e332a 仍是如此，我已確認）只清掉 session 的玩家，沒有清掉 Game 連線狀態（side）的玩家；完整路徑（game.rs:1565 附近）有同步。同一次讀取接著 `cs_match_start` 時，Rust 會開賽：對手收到 session 與開賽封包、`MatchLog#start_match` 寫資料庫、建立觀戰快取；對手卡在不會前進的對戰中，登出時還可能被懲罰。Ruby 的 `@player` 是 nil，什麼都不做。管理員的 `cs_debug_code` 在 Rust 也仍會執行。Match 已有對應的 `negotiation_nil_shared`，Game 沒有。

### 低
- **C41-2（Watch，可能）**：重新協商失敗後，Ruby 仍把觀眾留在 `@@audience_list` 並每秒更新；被觀看的比賽結束時 `release_object` 在計時器內拋錯，排在後面的觀眾錯過那一次 tick。Rust 在 unbind 時就移除。短本體協商時 Rust 還保留 `viewer.player_id`，同一次讀取的 `cs_watch_finish` 成功，Ruby 拋錯。
- **C41-3（Lobby）**：「庫存更新中」快取旗標，Rust 以 session 玩家 id 為 key（lobby.rs:707、749、762），Ruby 用 `@avatar.player_id`。只有連線的玩家與角色不一致時（重新協商失敗後為 0，或登入前重新協商成 B）才不同，`cs_inventory_update_check` 回傳的旗標會不同。
- **C41-4（Quest）**：登入前重新協商成已登入的玩家 B 之後，`cs_get_quest` 在 Ruby 作用於 B 的角色（`@player.current_avatar`），Rust 作用於 A 的（`conn.avatar`）：扣誰的 AP、誰拿到任務、哪個客戶端收到事件都不同。這是 r23「狀態 F3」延伸到 Quest。
- **B41-F1（亂數，只在固定種子比對時看得出來）**：SRP 的 `rand_hex`（srp.rb:66 `rand(1000)`）在 Rust 用 `rand::thread_rng()`（unlight-srp lib.rs:189），是唯一 Ruby 用 Kernel、Rust 用別的產生器的地方。分布相同，Auth 程序的 Kernel 亂數流不會前進。
- **B41-F2（出貨資料到不了）**：`World::rand(0)` 抽兩次是對的，但回傳整數 0；Ruby 回傳浮點數參與運算（例：`srand(1); d=5; d += d*rand(0)`，Ruby 7.085、Rust 5）。影響 scolor attack、directional beam、casablanca、carp quake，出貨的 pow 都 ≥ 1。
- **A41-F1～F4（到不了或只與部署有關）**：`ONE_DAY_SALE_CHECK_AT` 依伺服器時區（兩邊都不讀）；`PERCENT_CASH` memcached key 與值不同（沒人讀）；Match 的 `CPU_POP_TIME`、`RADDER_CPU_POP_TIME` 計時器未移植（Ruby 中什麼都不做，也不消耗亂數）；沒有 `-p` 時 Ruby 啟動拋 NameError、Rust 用預設埠。

### 確認一致
- **常數**：用真正的 `unlight.rb` 與 13 個 `protocol/*server.rb`、Ruby 2.7.8 與真的 sequel 4.49／dalli 2.0.5／sqlite3 載入，傾印 1,750 個常數。1,288 個對到 Rust 常數或 JSON key，值 0 個不同；Rust 1,474 個 const/static 全部分類；8 個傾印工具重跑後與編入的 JSON 完全相同（`weapon_effects.json` 253/253、`item_effects.json` 450/450）；`model_migrations.json` 與 Ruby 實際建立的 73 張表相同；Rust 執行時用到的每個常數 key 都存在。沒有名稱對應的 462 個 Ruby 常數逐一判定（內嵌移植且值相同、死碼、基礎設施等）。所有 `EM::PeriodicTimer` 間隔相同。`DUEL_BONUS_POW`、`QuestClearLog::VALUE` 在 Rust 是 f64，但所有使用處都轉回整數，結果相同。
- **亂數**：Rust 的 `RubyRandom` 與 `World::rand` 在 `srand(424242)` 下對 Ruby 2.7.8 做 3,000 次操作（`rand(n)` 各種範圍含負數與 2^32 附近、`shuffle`、`sample`、浮點 `rand`、`sort_by{rand}`），2,932 行輸出逐位元組相同（含 27 次 `rand(0)` 浮點、41 次 nil sample）。技能以外 56 處亂數：52 處分布、次數、順序都一致，2 處死碼，1 處未移植但不抽亂數。
- **指令狀態**：258 個接收指令 × 9 種狀態（協商前、協商後未登入、協商失敗、已登入沒有角色、閒置、對戰中、獎勵遊戲中、同一次讀取中登出後、被擠下線後、登入前重新協商成別的玩家），加上共用分派層 11 種情況與 12 個伺服器的 unbind／PushOut 把關。官方客戶端實際會發生的順序錯亂（雙擊任務前進或渦頭目開始、指令與對戰結束競爭、獎勵遊戲結束後的獎勵指令、獎勵遊戲中前進下一格）全部一致。

### 提醒
產品程式碼中有幾個測試用環境變數會換掉或重設亂數產生器（`UNLIGHT_DUEL_SEED`、`UNLIGHT_WATCH_SEED`、`UNLIGHT_KERNEL_SRAND`、`UNLIGHT_COMBINE_SRAND`、`UNLIGHT_WEAPON_*_PLAYER`、`UNLIGHT_HALLS_MUTATION_PLAYER`、`UNLIGHT_LOGIN_BONUS_INDEX`），預設關閉；部署時若留著其中一個，就會和 Ruby 不同。

報告：A-constants.md、B-random.md、C-state-gating.md；腳本在 scratchpad r41a/、r41b/。
