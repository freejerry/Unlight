# 第十一輪盲審：整檔重讀第二批修補過的檔案（rust-backend c0c9197）

這一輪接續第十輪，重讀其餘修補過的檔案，共 28 個：

- **成就與劇本**：achievement、ev_chain、scenario
- **連線與工具**：net、ticks、time、scripts
- **服務**：raid、global_chat、data、auth、chat、raid_chat、raid_data、raid_rank、watch
- **資料層**：db/mod、social、live_avatar_money、live_avatar_parts、ranking_update、ranking、match_log、regist、card_cache
- **對戰規則**：rule/reward、rule/feats3（全部 325 個分支）、rule/rng

完整報告在 `r11/*.md`。

## 結果：沒有高嚴重度，1 個中嚴重度，約 14 個低嚴重度

### 中：劇本語法錯誤讓 Ruby 的 Lobby 程序整個結束（我已核對）
- **Ruby**：`scenario.rb` 用 `eval` 解析劇本裡的字面值。遇到 `[1, 5`、`"abc`、`09`、`1__0`、`0o`、`:1a` 這類寫錯的內容，會拋出 `SyntaxError`，而且已用 Ruby 2.7.8 實測確認。
  - `SyntaxError` 不屬於 `StandardError`，所以 `ulserver.rb:93` 的 `rescue => e` 接不住。
  - 程式沒有設定 `EM.error_handler`，`lobby.rb` 在 `EM.run` 外面也沒有 rescue。
  - 結果是 Lobby 程序直接結束，所有玩家斷線。
- **Rust**：`scenario.rs:149` 的 `Parser::fail` 只回傳一般錯誤，記一筆日誌後繼續運作。
- `net.rs` 已經有專門處理這種情況的 `Uncaught` 路徑，但目前沒有任何地方用到它。
- 只有營運端寫錯劇本資料時才會發生。

### 低：同一段邏輯移植兩份，只修了一份
- `get_own_vanguard_card_id`（achievement.rs:1988）遇到 NULL 的 `current_deck` 時當成 0，改用 binder。Ruby 的 `duel_deck` 會拋 TypeError。另一份 `current_deck_row` 已經修成會拋錯。
- `scripts.rs` 的 `delete_all_cpu_data` 有兩條路徑沒有先讀 `"cpu_player"` 快取：有多個 CPU 玩家時，以及沒有玩家時。Rust 改成隨機選一個 CPU，並覆寫共用快取，可能刪錯 CPU 的牌組，也可能換掉執行中伺服器用的 AI 玩家。只有一個 CPU 時的路徑有讀快取。

### 低：其他
- **GlobalChat 登出後仍保留 player**：Ruby 會清成 nil，之後殘留的收件人在送出時會拋錯。只有同一條連線協商兩次才會發生。
- **`check_infection_serial` 算的是字元數**：Ruby 算位元組數。特製的多位元組序號在 Rust 可能通過檢查並領到合作禮物。此項判斷為「可能」。
- **非 UTF-8 的玩家名稱**：
  - 好友清單：Rust 整份丟掉，Ruby 照送原始位元組。
  - invite／regist：Ruby 會拋錯，Rust 繼續執行。
  - 每週排名：Ruby 存檔時會拋錯，Rust 照寫。
- **`set_stat`**：數值沒有變化時 Rust 不執行 UPDATE。Ruby 仍會寫入，`updated_at` 也會跟著更新。
- **`estimation_rankings`**：Ruby 開機時會建立 300 筆初始資料，Rust 不建。差別只出現在資料庫裡。
- **NULL 欄位被當成 0 或預設值**，Ruby 則會拋錯或走另一條路：
  - `quest_flag`
  - `rm_item_type`、`num`、道具名稱
  - `parts_type`、`warn`
  - estimation ranking 的各欄位
  - MatchLog 重新讀取時資料列已被刪除
- **只影響日誌的差異**：data.rs、global_chat.rs、regist.rs 各有幾行，這次不計入。

### 狀態更新
- feats3 的 `finish_goes_to_dark` 現在改用 `set_cards_max`，已修好。
- crows_claw 仍然維持之前的修正。
- 各項修正之間沒有互相抵觸：
  - refresh 與關聯快取的處理
  - 獎勵路徑的先後順序
  - 事件鏈
  - Raid 的登出順序
  - watch 的派發
  - ticks 的重新排程
- 第 9、10 輪的未結項目狀態不變。

### 尚未查完
- watch.rs 第 1 到 940 行的對戰重播引擎這一輪沒有重讀，前幾輪已經審過。
- `World::rand` 遇到負數 n 的處理和 Ruby 不同：Ruby 的 `rand(-n)` 等於 `rand(n)`，Rust 會變成很大的數。其他規則檔裡呼叫它的地方還沒有逐一確認。
