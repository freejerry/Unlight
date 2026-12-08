# 第三十九輪盲審：複查 rust-backend 49999b8（第三十六、三十七輪修正）

改動 9 個檔案、105 行，我自己對照 Ruby 審完，並對 SRP 的新函式做了實測。

## 結果：全部修好，沒有發現新差異

- **r36 R1（中）已修**：戰鬥結果處理改成第一步就執行觀戰名稱的 gsub（duel_ctrl.rs:1129），不論 `ret[0]` 是否為空，對應 duel_controller.rb:638。陷阱處理改成先送訊息、再 gsub、最後才送 `sc_entrant_trap_action_event`，和 duel_controller.rb:1185-1197 的順序（`set_message_str_data` → gsub → `sc_entrant_trap_action_event`）一致。
- **r36 N1 已修**：salt 非 ASCII 時改用 `matcher_salt`：Ruby 的 salt 是 UTF-8 字串，`hex2array` 的 `length` 與 `[i,2]` 以字元計；客戶端公鑰也非 ASCII 時照 Ruby 拋 `incompatible character encodings`。我用 Ruby 2.7.8 的 `hex2array` 與 Rust 的 `hex2array_utf8` 比對 3,000 個隨機字串（含合法多位元組、截斷前綴、孤立的延續位元組、`\xFF`、過長編碼 `\xC0\x80`、代理區 `\xED\xA0\x80`、`-`、`_`、`x`），結果全部相同。Ruby 的 `[i,2]` 與 `chars` 對壞掉的 UTF-8 切法一致，也已確認。
- **r36 N2 已修**：硬幣數量改用 i128 計算再截到 i64；負數在 Ruby 的 `n.times` 不花費，正數已通過數量檢查，不會超出。
- **r36 N3 已修**：保留的 CPU 牌組快照變空後不再更新，對應 Ruby 以名稱另取新物件、舊物件維持空的行為。
- **R35/R37-3 已修**：填充事件卡改用 SQL `filler = 1`。
- **R37-4 已修**：nil rule 的 CPU 房先做牌組檢查（送 `ERROR_NO_CURRENT_DECK` 並清掉房間），之後才因 `RADDER_DUEL_AP[nil]` 拋錯。
- **R37-2 已修**：Quest 角色第一次 refresh 之前，費用分配寶箱讀自己的快取欄位與牌組清單（Sequel 反向關聯讓 `player.current_avatar` 就是 `@avatar`）；之後讀新載入的。所有 refresh 路徑都會清掉 `unrefreshed`。

### 仍開著
- 第三十八輪 R38-1（中）：獎勵遊戲使用骰子道具時 `sc_use_item` 先於獎勵封包送出。
- R38-2、R38-3（低）。
