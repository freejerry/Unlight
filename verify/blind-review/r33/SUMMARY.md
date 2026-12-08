# 第三十三輪盲審：Ruby 語意全庫掃描（rust-backend 4bc915a）

這輪不看單一功能，而是把一種 Ruby 語言特性掃過全部 13 個伺服器：字串編碼、數值寬度與浮點格式、物件共用。每個行為都用 Ruby 2.7.8（加 Sequel 4.49、sqlite3 1.3.13）實際執行確認。

## 結果：沒有高嚴重度，新發現 1 個中、9 個低（另 1 個看不到效果）

### 中
- **B33A-1（一般客戶端就能觸發）：角色名稱含反斜線序列時，Ruby 的觀戰訊息會拋錯，Rust 不會。**
  - Ruby 用 `DUEL_NAME_WATCH.gsub("__NAME__", name)` 組訊息（duel_controller.rb:506/639/1187-1213/1313/1323、watch_controller.rb:930/940）。`gsub` 的替換字串仍會解讀 `\0 \& \' \` \\ \1-9 \k<..>`。Rust 用一般的 `str::replace`（duel_ctrl.rs:274、watch.rs:1221）。
  - 名稱含 `\k<>`：Ruby 拋 IndexError（`undefined group name reference`，我已用 Ruby 2.7.8 確認），出現在每場 PvP 對戰的先攻、戰鬥結果、陷阱、增益處理，以及觀戰重播。事件迴圈中沒有 rescue，對戰很可能卡住。
  - 名稱含 `a\0`：只差文字，Ruby 得到 `a__NAME__さん`（已確認），Rust 得到 `a\0さん`。
  - 官方客戶端的名稱欄允許反斜線、`<`、`>`、`&`。
  - 建議：Rust 實作 Ruby `gsub` 字串替換的反斜線規則（含拋錯）。

### 低
- **B33A-2（營運資料）**：`EventSerial::check` 比較 `es.pass == pass`，資料庫的 UTF-8 值對上封包的 ASCII-8BIT 字串，非 ASCII 密碼在 Ruby 永遠不相等；Rust 以文字比較（live_avatar_money.rs:229），會接受序號、發道具並標記已使用。
- **B33A-3（改過的客戶端）**：儲存的角色名稱不是合法 UTF-8 時發渦留言，Ruby 的 `ProfoundComment` 存檔拋錯、不存不送；Rust 只檢查留言內容（raid_chat.rs:219），照樣存檔、更新快取並回覆。`ProfoundLog.avatar_name` 與內嵌他人名稱的通知可能有同樣的缺口，未完整追蹤。
- **B33A-4 / B33B-F1（改過的客戶端，同一問題）**：SRP 客戶端公鑰含非法 UTF-8 位元組時，Rust 對轉換後的字串做雜湊（unlight-srp lib.rs:71-89、189-191，auth.rs:275 `text()`），Ruby 對原始位元組。例：A=`"ab\xFF"`，Ruby u=`fb3a0935…`、Rust u=`742f72cd…`，session key、預期 matcher、登入結果與 `players.session_key` 都不同。這是舊 r1 F14 / r2 N4 的客戶端公鑰部分，仍未修。
- **B33B-F2（營運資料或對戰到不了的值）**：Rust 仿 Ruby `Float#to_s` 的函式（live_avatar_money.rs:35 `ruby_float`、num.rs:135）在 1e16 才改用指數表示；Ruby 從 1e15 起就是（`1e15.to_s` 是 `"1.0e+15"`，已確認）。Infinity 在 Rust 印成 `inf.0e+00` 或 `inf`，Ruby 是 `"Infinity"`。影響現金商品價格清單（`sc_real_money_item_info`）、備份 CSV、對戰數字字串（對戰數值都是 0.5 的倍數，到不了）。
- **B33B-F3（營運資料）**：合成加上隨機量且上限 ≤ 0 時，Rust 失敗（combine.rs:1033）；Ruby 的 `rand(-3)` 和 `rand(3)` 抽法相同，照常合成。
- **B33B-F4（到不了）**：兩條送出路徑用一般轉型處理浮點（duel_ctrl.rs:127、watch.rs:196）。NaN、±Infinity 時 Rust 送 0 或 `FFFFFFFF`，Ruby 拋錯；2^63 以上低 32 位元不同。
- **B33B-F5（營運資料）**：商店 `price * amount` 在 Rust release 版會溢位繞回，Ruby 是大數。價格約 2.15e9 以上加上很大的數量時，Rust 通過檢查、玩家反而拿到寶石；Ruby 回 ERROR_GEM_DEFICIT。
- **C33-2（營運資料）**：Ruby 的 `@@CPU_DECK` 每隻 CPU 怪物一個共用牌組物件，每場對戰的 `deck.cards` 會 refresh 並重載 `card_inventories`，之後的「牌組有卡」檢查與 `profound_start_set_up` 的頭目名稱（寫進 `ProfoundLog::set_damage`）都用重載後的清單。Rust 的 `CpuDeckEntry.invs`（duel_load.rs:558-575、830-864）只在啟動時載入一次。營運修改或刪除執行中的 CPU 牌組卡片時：Ruby 下一場起用新名稱，刪光後回 `ERROR_PRF_BOSS_NOT_EXIST`；Rust 一直用啟動時的名稱，刪光後照樣進入對戰設定。

### 看不到效果
- **C33-1**：avatar.rb:4226 `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat(...)` 每次每日紀錄檢查都讓常數本身多 7 個元素（Game、Quest 程序）。這兩個程序只用 `include?`，封包與資料庫都不受影響，只有記憶體持續增加。

### 確認一致
- 字串：71 個字串接收欄位（39 個處理器）中 37 個一致；41 個資料庫字串比較、指定、`split`/`gsub`/`length`、memcache key 都看過；B30-2（牌組改名）確認已修；聊天觀眾紀錄的編碼錯誤有模擬。
- 數值：47 組（16 組封包欄位、22 組運算、9 組格式），pack 表、對戰結束經驗與寶石的乘法順序、先加浮點再截斷都一致。
- 物件共用：56 處中 51 處一致，其中 17 處是刻意保留的 Ruby 怪行為（`cs_part_drop` 舊 PartInventory 讓零件效果套用兩次、`quest_all_out` 邊刪邊走、`room_from_player_id` 的兩個 Channel 物件、`@@playing_prf_hash` 等）。

### 仍未修（之前留下的，未重複計入）
r2/01 F4 殘留（reregist 變更偵測）、r2/r4 N4（Player email/salt/verifier 以轉換後形式存）、r6 D-10（劇本有損解碼）、r5 B1（U+10FFxx 字元送出成單一位元組）。

報告：A-encoding.md、B-numeric.md、C-aliasing.md；測試腳本在 enc/ 與 scratchpad r33b/。
