# 第十輪盲審：整檔重讀修補最多的檔案（rust-backend c0c9197）

從第一輪（c2403c8）到現在，這些檔案被修補了很多次，之前每輪複查都只看改動的片段。這一輪把 16 個檔案從頭到尾重讀一次，重點放在幾件事：
- 不同修正之間有沒有互相抵觸。
- 同一段 Ruby 邏輯在 Rust 有兩份移植時，是不是只修了其中一份。
- 每個 handler 裡 DB 寫入、封包送出、拋錯的先後順序。

涵蓋的檔案：
- 服務：lobby、matching、game、quest
- 資料：avatar、player、live_avatar、live_avatar_quest、live_avatar_items、combine、duel_load、model_cache、cache、profound
- 對戰引擎：rule/live、rule/entrant

完整報告在 `r10/*.md`。

## 結果：1 個高嚴重度（限定情境），其餘全為低嚴重度

### 高嚴重度：資料庫裡沒有 CPU avatar 時，Rust 的伺服器啟動就結束（已親自核對）
- **Ruby 的行為**：
  - 第一次啟動時，`Player.get_cpu_player` 會建立 CPU 玩家，接著 `Avatar.regist("CPU", id, [], [])` 因 `CharaCard[nil].charactor_id` 拋錯。這一點兩版相同。
  - 第二次啟動時，CPU 玩家已經存在但沒有 avatar。`current_avatar` 回傳一個未存檔的 `Avatar.new`，`id` 為 nil。之後牌組查詢用的是 `avatar_id IS NULL`，`CharaCardDeck.create(avatar_id: nil)` 也會成功，Ruby 照常運作。
- **Rust 的行為**：`duel_load.rs:571` 只要找不到 CPU avatar 就一律 `bail!`。`main.rs:116/127/155/199` 用 `?` 往上傳，所以 Quest、Game、Raid、Watch 伺服器都會直接結束。
- **觸發條件**：全新安裝、有 CPU 資料時，第二次以後的啟動。原版沒有任何腳本會建立 CPU avatar。
- **建議**：只有在剛建立 CPU 玩家的那一次啟動才拋錯；玩家已經存在但沒有 avatar 時，比照 Ruby 改用 NULL avatar_id 繼續。

### 低嚴重度
- **重複移植只修了一份**：
  - `duel_load.rs` 的 `deck_slot_ids` 遇到 `card_position` 混有 NULL 時仍然照常排序，Ruby 會拋 ArgumentError。`load_deck` 裡的同一段邏輯已經修好。
  - 任務禮物寄件者的名稱為 NULL 時，Ruby 送空字串；Rust 的兩份移植彼此也不一樣，登入資訊送 `"n"`，Quest 伺服器則另走一條路徑。
- **NULL 欄位被當成 0**：以下情況 Ruby 會照 nil 處理或拋錯，Rust 都當成 0。全部都需要有人手動把資料改成 NULL 才會發生。
  - Match：頻道的 `cpu_matching_type`、`rule`、`count`、`watch_mode`，以及 CPU 房間的 `level`、`cpu_card_data_no`。
  - Match、Game、Quest：`avatars.current_deck`，Rust 會拿 binder 當牌組。
  - Game：`point` 與 `level`。
  - 合成武器的 level 與 combine_param。
  - 其他：交換條件的卡片種類、`quest_land_id`、`passive_skill_no`。
- **只在資料遭修改時發生**：
  - 合成資料的 `mod_type` 為負數或 NULL。
  - 卡片 20011 的技能資料遺失。
  - memcached 在清除排名快取的途中失敗。
- **純日誌**：
  - Quest 開始時的成功日誌（Ruby 會重新讀取 avatar，可能拋錯）。
  - 合成相關的幾行日誌。
  - `get_avatar_info_set`、`set_sale_limit`、`CHARA_CHANEGE`、`set_comment` 這幾行日誌。

### 確認沒有互相抵觸
- Lobby 好友上限、`events_off`、Match 的 avatar 重新讀取、Game 的結算與登出清理、Quest 獎勵 World 的切換：這幾組修正之間彼此一致。
- 各伺服器的監聽表與 `regist_avatar_event` 相同。
- entrant 的受傷、回復、換角，DB 寫入與封包送出的順序和 Ruby 相同。
- 合成的存檔順序與亂數順序相同。
- 快取層與 Sequel caching plugin、Dalli 一致，已知項目除外。
