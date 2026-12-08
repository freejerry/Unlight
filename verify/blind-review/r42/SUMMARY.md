# 第四十二輪盲審：複查 rust-backend b708b38、a5e332a（第三十八、四十輪修正）

改動 6 個檔案、206 行，我自己對照 Ruby 審完。

## 結果：R38-1、R38-2、R38-3、R40-1、R40-2 全部修好，沒有發現新差異

### b708b38（第三十八輪）
- **R38-1（中）已修**：Game 與 Quest 使用道具前先送出角色已排隊的事件（Ruby 的監聽早已送出），呼叫 `use_item` 後先 pump 對戰佇列（獎勵封包），這段期間角色事件暫停（Game 的 `hold`、Quest 的 `hold_av`），之後才送 `sc_use_item` 與成就封包。順序對應 avatar.rb:1860-1861（`it.use` 裡送出獎勵封包，然後 `item_use_event`）。`use_item` 出錯時也會先 pump：Ruby 在拋錯前已送出的獎勵封包留著，一致。
- **R38-2（低）已修**：`DuelCtrl::send` 排入佇列時就依 Game／Quest／Raid 的送出表檢查欄位，非 Boolean 欄位是 nil 就在處理器內 panic，對應 Ruby `pack` 在 `sc_*` 呼叫處拋錯；Boolean 欄位的 nil 照 `NilClass#to_i` 送 0。
- **R38-3（低）已修**：Data `do_login` 拋錯時，先送出拋錯前已觸發的成就事件再傳遞錯誤。

### a5e332a（第四十輪）
- **R40-1、R40-2（低）已修**：Match 與 Game 自己的回覆（Negotiation 的 `nego_cert`、Login 的 `login_cert`／`login_fail`、`sc_channel_join_success`、成就檢查的封包、沒有玩家時的回覆）在連線已登記後，改走同一個控制佇列，排在已排隊的封包後面；登記前仍直接寫入。
- 每個排隊的封包改成在送出當下就用當時的金鑰加密（`encode_frame`，零長度金鑰照 Ruby 在送出處拋 `divided by 0`），收到時原樣寫出（`send_frame`，關閉後丟棄，和 `send` 相同）。金鑰只在 Negotiation 的 `set_session_key` 改變，Game 在 Negotiation 時、Match 在 `own_key` 時同步保存的金鑰；Login 不改金鑰。所以重新協商前排隊的封包用舊金鑰、之後的用新金鑰，和 Ruby 每次 `send_data` 用當下的 `@crypt` 一致。

### 仍開著（之前留下的，都是低或到不了）
r36 R2（`rand(0)` 合成）、R41 進行中的項目另外回報。
