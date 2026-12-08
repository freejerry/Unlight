# 第十九輪盲審：複查 rust-backend c1f8c60（第十七輪修正，以及「存檔時沒命中資料列就拋錯」）

完整報告在 `r19/` 底下：
- `A-require-mod.md`：逐處核對存檔檢查
- `B-recheck.md`：複查舊項目，並審查其餘改動
- `exp.rb`：用 Sequel 實測的腳本

## 結果：沒有高、中嚴重度。新增的 63 處存檔檢查全部正確，第十七輪的 9 項都已修好

### 逐處核對 63 處「沒命中資料列就拋錯」
- **Sequel 的語意（用真正的 Sequel 4.49 與 4.0.0 實測）**
  - 所有 Unlight model 都開啟 `require_modification`。原因是 SQLite 的 `provides_accurate_rows_matched?` 為 true，而 Unlight 沒有任何地方改過這個設定。
  - 會拋錯的情況：
    - `save`
    - `save_changes` 有真正的修改時
    - 實例的 `destroy` 與 `delete`
    - `refresh`
  - 不會拋錯的情況：
    - `update` 傳入相同的值，此時根本不會執行 UPDATE
    - dataset 的 `where(...).update` 與 `.delete`
  - SQLite 的 UPDATE 即使值沒有改變，也會算成命中 1 列。
  - 幾乎每個 model 都有 `before_save` 設定 `updated_at`，所以只要 `save_changes` 判定有修改，就一定會執行 UPDATE。
- **核對結果**
  - **63 處在正常遊玩下全部正確。** 沒有任何一處誤加在 dataset 操作上；`lobby.rs:435/444` 的兩個 dataset update 正確地沒有加檢查。
  - 9 個存檔輔助函式的所有呼叫點也都核對過。
  - 全庫 71 個 UPDATE 或 DELETE 敘述都看過，每個以 `id` 為條件的敘述都已加上檢查。
- **低嚴重度的邊緣情況**
  - **Ruby 根本不會寫入，Rust 卻會寫入、現在也可能拋錯**：發生在數值為 0 或負數時。
    - `land_clear` 收到負的 land 編號。
    - `quest_time_go` 傳入 0 分鐘。
    - 道具效果值為 0 時的 avatar 存檔：`heal_ap_force`、`get_gems`、`ap_max_up`、`friend_max_up`、`part_max_up`。
  - **refresh 遇到資料列已消失時不拋錯，Ruby 會拋錯**：
    - `Player::refresh`
    - `MatchLog::refresh`
    - `reload_inv`
    - `auth_off_all` 與 `logout_all`
    - `notice_reload` 會拋錯，但錯誤訊息和 Ruby 不同。
  - **其他**
    - `MatchLog::save` 判斷哪些欄位有修改時，是拿資料庫裡的列來比，而不是記憶體或快取裡的物件。
    - CPU 牌組 `create` 之後的 `ret.save` 沒有移植。
    - dirty 標記的清除時機：Sequel 在 UPDATE 之前就清除，Rust 要等 UPDATE 成功後才清。
    - 有一行日誌的先後順序和 Ruby 不同。
    - 錯誤訊息少了 `SQL: ...` 這一段。
  - 以上都需要在請求途中資料列被刪除，或道具效果值為 0 才會遇到。
- `WeeklyQuestRanking::update_ranking` 與 `TotalCharaVoteRanking` 的更新沒有移植，但 Ruby 的伺服器程式本身也沒有任何地方呼叫它們，只有讀取的部分有用到。因此不算差異。

### 複查第十七輪：9 項全部已修好
- **T1**：COMMIT 失敗時會先 ROLLBACK，再回報錯誤。
- **T2**：連線不再定期更換。
- **T3**：好友連結的確認與刪除、`destroy_deck` 在資料列已消失時都會拋錯；`destroy_deck` 改在交易內執行。
- **T4**：回到 Ruby 原本的作法。
- **T5**：`complete_destroy` 改成逐張刪除、每次都檢查命中列數，接著 refresh，最後在交易內 destroy。
- **T6**：`quest_clear_num` 改成先讀再寫。
- **快取 N1、N2**：四台對戰伺服器改成開機時就載入對戰表。
- **時間 F1**

### 複查第十八輪：15 項都還沒修
- 這次的改動沒有碰到這些項目。
- 牌組改名的 NUL 位元組問題仍在：`update_deck_name` 只加了命中檢查，還沒有加 `sql_literal_check`。

### 新發現
- **B19-1（低，需要營運資料出錯）**：Ruby 的 13 台伺服器都會在開機時建立技能等對戰表，所以技能資料有誤時 13 台全部無法啟動；Rust 只有 4 台對戰伺服器會停止。
- **B19-2（極低，只影響錯誤訊息）**：ROLLBACK 本身也失敗時，Rust 回報 ROLLBACK 的錯誤；Sequel 則忽略它，回報原本的錯誤。
