# 第 44 輪盲審摘要（958e7bd，新角度：資料量上限、跨服務交錯寫入）

## 結論
新增 0 高、2 低至中、4 低（含 1 極低）。都要極端資料量、改造客戶端或兩個程序在毫秒內寫同一列才會出現。

## 資料量與成長上限（A-size.md）
- **A44-1 觀戰指令清單**：Ruby `watch_duel.rb:106` 以 Marshal 存，Rust `db/watch_duel.rs:73` 以 JSON 存，每筆多數個位元組。約 15,200～17,760 筆指令之間 Rust 超過 1 MB 而拋錯、對戰引擎停住，Ruby 仍能存。需被觀戰的 PvP 對戰加上腳本客戶端大量送 cs_card_rotate。
- **A44-2 Raid 留言快取**：Ruby `profound_comment.rb:56-63` 無上限地附加；Rust `db/profound.rs:1986/2028` 用 JSON，`"`、控制字元、無效 UTF-8 會膨脹。純 ASCII 時 Ruby 約 12,192 則先拋、Rust 約 14,170；200 個 `"` 的留言時 Rust 約 2,440 則先拋、Ruby 約 4,330。拋出後兩邊行為相同（留言已存、更新凍結到快取 10 秒無人使用），只有先後不同。
- 其他：約 20 組快取值、鍵長、封包長度欄寬、SQL IN 清單、LIMIT/OFFSET、整數寬度都一致。

## 跨服務交錯寫入（B-interleave.md）
- **F1**：Rust `all_equiped_parts_check`（db/avatar.rs:807-829）任一部位數值變動就寫回全部五欄；Ruby（avatar.rb:3869-3870）只寫變動欄。Lobby 同時裝備寶石部位時，Rust 可能把 gem_pow 寫回舊值。
- **F2**：`send_avatar` Rust 固定寫三欄（live_avatar_quest.rs:1523），Ruby save_changes 會略過未變的 status；聖誕替換 Ruby 是整列 save（avatar.rb:4816），Rust 只寫 quest_id。需同一玩家兩個 Quest 連線。
- **F3**：部位到期卸下時 Rust（db/avatar.rs:684/691）在鉗制回原值時不寫，Ruby 仍寫記憶體中的舊值；需營運改過的資料。
- **F4（極低）**：到期部位 Rust 一定寫 `used`；`quest_all_out` 的 before_avatar_id 取自資料庫當下值、已是 FAILED 仍寫入。
- 商店與 Quest 寶石互蓋、牌組選擇、免費對戰重置、Raid 升級與 AP、成就計數、通知等常見交錯兩邊一致（含 Ruby 的寶石被蓋掉的錯誤）。
