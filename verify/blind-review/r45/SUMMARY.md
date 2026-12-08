# 第 45 輪盲審摘要（958e7bd，新角度：時間日期運算、旗標與活動分支）

## 結論
新增 0 高、1 中（依部署時區）、2 低。

## 中
- **R45A-1 夏令時區春跳時段的時間戳讀回**：Ruby（Sequel 4.49＋app 自己的 constants.rb:412-465 修補）把無時差字串用 `Time.local` 組，再 `getutc + utc_offset`（timezones.rb:142）；若存的 UTC 數字落在伺服器時區的春跳空隙，讀回晚一小時。Rust `time::parse` 直接當 UTC。實測 TZ=America/Los_Angeles `2026-03-08 02:30:00` 讀回 03:30 UTC，Europe/London `2026-03-29 01:30` 亦然；UTC、Asia/Tokyo 無差。影響（Ruby 有、Rust 無）：能量回復時間重設且少回、任務發現晚一小時與剩餘時間 +3600、限時部位與特賣延長、渦旋晚一小時結束與封包時間字串、成就 end_at 與日更鏈、raid_all_damage_check/get_rare_card_check 的 SQL 下界、total_time、data_version。只在伺服器用有夏令時的時區時，每年約一小時的存值會中。（A-time.md）

## 低
- **R45A-2**：非標準時間字串（`+09`、`JST`、`12/05/2026 09:00`、7 位小數、垃圾字串）Ruby 可解析或拋 Sequel::InvalidValue，Rust 回 None 當 nil 繼續。只有手改資料才有。
- **R45B-1**：Quest（quest.rs:1207）與 Raid（raid.rs:1352）的 `cs_debug_code` 每次從資料庫讀 role；Ruby（duel_controller.rb:136）用協商時載入的 `@player.role`，Quest/Raid 控制器不 refresh @player（只有 Data、Lobby 有）。營運中途改權限時兩邊判定不同。Game 與 Ruby 一致。

## 無差異
- 時間寫入格式、UTC 轉換、微秒截斷、12 種 TZ 下的本地時間與日期、閏日與跨年的登入獎勵日界、Float 時間差與 to_i 取整都一致；r17 F1 created_days_check 已修。
- 約 30 個旗標常數值、約 50 個旗標／活動／特殊 id 分支（塔樓、2014 聖誕、事件任務紀錄 39 組、天梯 CPU、觀戰等）條件、順序、亂數消耗一致；Rust 專用的 13 個測試環境變數未設定時不影響行為。
