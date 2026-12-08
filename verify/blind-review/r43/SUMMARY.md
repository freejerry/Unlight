# 第 43 輪盲審摘要（a5e332a 新角度 + 複查 958e7bd）

## 結論
- 新增：0 高、1 中、7 低（多數需改造客戶端或不可能觸發）。
- 958e7bd 宣稱的修正：7 項已修、1 項部分修正（技能 rand(0) 漏了 casablanca）。

## 中
- **R43B-1 超大渦旋排名快取**：Ruby `profound_inventory.rb:507` 把整列 ProfoundInventory 物件存進 `prf_<id>_ranking:all`，約 118.6 位元組／人；約 8,900 人以上超過 Dalli 1 MB 上限，每次 set 都拋 "Value too large"，於是加入渦旋（已先插入列）、開打頭目、獎勵判定、RaidData/RaidRank 排名、放棄全部失敗。Rust `profound.rs:1532` 只存 [avatar_id, score]，9,000 人約 130 KB，全部成功。sb 資料有 247 筆 member_limit 9999，可達但需極大人數。（B-cache-keys.md）

## 低
- **R43A-1**：Match `cs_room_friend_check` 的 room_id 沒經 `rawstr::encode` 就送 `sc_room_friend_info`（matching.rs:1722-1723、1819），含 U+10FFxx 序列時位元組不同；未登入亦可觸發，需改造客戶端。
- **R43A-2**（僅紀錄文字）：duel_ctrl.rs:196-199 字串欄位 nil 的例外訊息不同；拋出點相同。
- **D-N1**：casablanca（feats1.rs:1861）仍用整數 `rand(p)`，pow 0 時 Ruby 得 Float；出貨資料 pow≥1，不可觸發。
- **D-N2**：`cs_quest_next_land` 用連線的 avatar（quest.rs:327、450），Ruby 用 `@player.current_avatar`；重新協商後 CPU 牌組與名稱可能不同，`@player` 為 nil 時 Ruby 在 MultiDuel.new 拋出、Rust 仍開局送封包。需改造客戶端。
- **D-N3（958e7bd 新程式）**：無監聽者的 avatar 在 Rust 仍執行 `use_energy_event` 內容（live_avatar_quest.rs:579），可能寫 last_recovery_at、recovery_interval NULL 時拋出；Ruby 因 @event 為 nil 略過。
- **D-N4**：獎勵遊戲寶石經 f64（live_avatar_duel.rs:104），超過 2^53 失準；大整數支援後此範圍變可達（需營運資料）。
- **D-N5**：金幣花費仍以 64 位元鉗制（live_avatar_items.rs:141-143），r36 N2 此部分未變。

## 無差異的掃描
- 通訊編碼（A）：881 命令定義、258 收包命令 14,076 封包、623 送包函式 39,084 比對、18,451 框架全一致（rawstr 已知項與 FrozenError 除外）。
- 快取鍵（B）：38 組鍵中 35 組位元組、TTL、讀寫端、nil 處理一致。
- 內嵌字面值（C）：2,226 個含字面值的 Ruby 方法全有判定，約 1,700 個對到 Rust 比對；浮點 41 處、範圍 53 處逐一人工檢查，無差異。

報告：A-codec.md、B-cache-keys.md、C-literals.md、D-recheck.md。
