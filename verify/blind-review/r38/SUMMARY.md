# 第三十八輪盲審：處理器中途拋錯前已做的事（rust-backend bbea24e）

主題：Ruby 處理器中途拋錯時，之前做的事（已送的封包、資料庫寫入、快取、記憶體修改、已消耗的亂數）都留著，之後的都跳過。第三十六輪 R1 就是這種差異。這輪掃全部處理器：對戰端 duel_controller.rb 174 個處理器與對戰開始／結束／指令／獎勵遊戲；服務端 Auth、Lobby、Data、Chat、GlobalChat、RaidChat、RaidData、RaidRank、Match 及 Quest／Raid／Game 的非對戰指令共 46 個拋錯點。

## 結果：新發現 1 個中（兩位審查者各自找到）、2 個低

### 中
- **R38-1（一般遊玩）：獎勵遊戲中使用骰子道具，封包順序不同。**
  - 觸發：Game 或 Quest 的獎勵遊戲（High&Low）輸了之後，使用幸運草、白石楠、Skip Star 或餅乾（道具 3–7、139–143）。
  - Ruby：`use_item`（avatar.rb:1852）先執行 `it.use`，裡面的 `reward.reroll_event`／`amend_event` 與 `update` 立刻送出獎勵封包（候選清單、底骰、高低結果）；之後才是 `@event.item_use_event`（avatar.rb:1861，即 `sc_use_item`）與成就封包。
  - Rust：獎勵封包排在對戰佇列，角色事件排在另一個佇列（live_avatar_items.rs:467-505）。每次送出對戰佇列的封包前，Quest 的 pump（quest.rs:563-568、832-850）與 Game 的 `send_to`（game.rs:259-266，由 1371-1373 呼叫）都先送角色佇列。所以 Rust 先送 `sc_use_item` 與成就封包，才送獎勵封包。
  - 資料庫沒有差異；客戶端對新順序的反應未檢查。
  - 建議：道具使用期間產生的獎勵封包要排在 `sc_use_item` 之前，例如在 `it.use` 之後先送出對戰佇列，再發角色事件。

### 低
- **R38-2（改過的客戶端）**：對戰封包的 char／int 欄位是 nil 時，拋錯點不同。Ruby 在對戰處理器內的 `pack` 就拋錯，該事件之後的處理都不執行；Rust 讓 nil 通過（duel_ctrl.rs:132），整個引擎步驟跑完後才在 pump 編碼時失敗。觸發：截斷的 `cs_move_card_add`、`cs_move_card_remove`、`cs_card_rotate`、`cs_set_direction`。可見差異：
  - Game 玩家對戰中送出者是第 1 方時，Rust 丟掉送出者的 `sc_entrant_point_update_event`（Ruby 已送出），因為 pump 先編第 0 方的佇列就 panic 了。
  - Rust 為失敗的處理器多寫一筆含 null 的觀戰紀錄，Watch 重播時拋錯，觀眾失去該批其餘內容，其他觀眾跳過該次 tick。
  - Rust 還多跑了另一方的監聽、`droped_event` 與最後的點數檢查。
  - Ruby 會讓事件鏈停在進行中，之後該玩家的指令可能被默默忽略；Rust 保持乾淨（從 context.rb、event.rb 推論，未實跑）。
  - 建議：排入佇列時就依欄位型別檢查，而不是編碼時。
- **R38-3（營運資料）**：Data 的 `do_login` 拋錯時，Rust 丟掉拋錯前已觸發的成就封包。Ruby 已註冊監聽，`get_apology_items`、`get_avatar_info_set` 的事件即時送出；Rust 排在區域的 `Achievements`（data.rs:122-140），`?` 讓它在送出前被丟棄，Data 也沒有 `after_error`。例：補償內容 `"2020-01-01_1/5/1+1/5"`，第二項沒有數量，`nil.times` 在第一張卡的成就達成後拋錯；Ruby 送出 `sc_achievement_clear`，Rust 不送。

### 無法觸發的可能差異（不計入）
- Match `do_login` 找不到 `channels` 列時，Rust 在 `st.conns.insert` 之前就中止（matching.rs:1589），Ruby 已把連線放進 `@@online_list`；沒有頻道就不會有房間，找不到看得到它的指令。
- Game `cs_avatar_use_item` 失敗路徑，Rust 的 `sc_error_no` 在 `@reward.update` 的封包之前，Ruby 在之後；失敗的道具不會改變獎勵狀態，`update` 不送封包。

### 確認一致
- 服務端 46 個拋錯點中 44 個拋錯時點相同；對戰端 24 個拋錯點一致或屬已知項目。移動決定、增益的 gsub、r7 F4（觀戰快取寫入失敗）、F5（Raid 監聽拋錯）都和 Ruby 一樣。
- 仍開著：r36 R1（戰鬥結果與陷阱的 gsub 拋錯時點）。FrozenError（r7 N1）仍排除，待使用者決定 Ruby 版本。

### 未涵蓋
chara_card.rb 技能內每個拋錯點未重新逐一審；`combine`、`exchange`、`buy`、`draw_lot`、`copy_card` 與渦模型方法內部未重導，只看了它們和前後封包的相對位置（之前的輪次已逐行比對）。

報告：A-duel.md、B-services.md。
