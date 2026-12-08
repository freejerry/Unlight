# 第三十七輪盲審：複查 rust-backend bbea24e（第三十四輪快取退步修正）

改動 11 個檔案、16 組全部對照 Ruby 審完，並列出這次之後牌組快取的所有讀取點與失效點（報告第 3 節）。

## 結果：第三十四輪 N1～N5 全部修好；沒有反向退步；新發現 4 個低，都是一般遊玩與出貨資料到不了的

### 已修好
- **N1**：`deck_has_chara` 改用新的 `refresh_deck` 重新載入快取的牌組列（名稱、等級、經驗、狀態；丟掉卡片與槽位快取；列被刪時拋錯），對應 Ruby `cards` 的 refresh。Ruby 的 MultiDuel 與 `cards_id`（quest.rs:424）、通關對話（quest.rs:653）也加了同樣的 refresh。RaidData 改回 NONE 後連走兩格，第二格現在和 Ruby 一樣回 `ERROR_DECK_IS_ALREADY_QUESTED`。
- **N2**：成就引擎的 `binder_id`、`chara_card_deck_check`、`get_rare_card_check`、`get_own_vanguard_card_id` 會把牌組清單與牌組 refresh 載入引擎；`LiveAvatar::sync` 在角色沒有清單時接手這份清單，並依 id 套用 refresh。所以 `set_gems` refresh 之後若有卡片寶箱，清單會以 QUEST 狀態留在快取，和 Ruby 一樣。
- **N3、N4**：通關紀錄與費用分配寶箱改讀新載入的牌組清單（`deck_at_fresh`），對應 Ruby 的另一個 Avatar 物件。
- **N5**：nil 的 `scenario` 現在也會快取。
- 同一個 commit 的其他部分也和 Ruby 一致：`set_end_type` 為 nil 時 `get_end_at` 拋錯、`set_defeat_reward`／`found`／`defeat` 以 Sequel 規則讀布林、排名 `limit < 1` 拋錯、Match 的 nil `rule`／`cpu_card_data_id`（順序見 R37-4）。

### 反向退步：沒有
- 在別的 Avatar 物件上跑的引擎會丟掉它的清單，只有 Data 的登入引擎併入保留的角色，而 Data 不讀牌組狀態。
- Ruby 的 `cards(false)` 路徑沒有新增 refresh。
- Game、Match、Raid 用 `duel_deck`，本來就先 refresh。
- 理論上過期的引擎 refresh 可能蓋過較新的原地修改，但每個原地修改都緊接在 sync 之後。

### 新發現（低）
- **R37-1**：引擎仍自己載入清單，而不是沿用角色已經有的那份；Ruby 兩者共用同一份。看不到效果：binder id 不會變，Quest／Raid 的牌組檢查都在 refresh 之後，Lobby 的清單是一致的。
- **R37-2（N4 的殘留）**：Quest 登入後到角色第一次 refresh 之前，Ruby 的 `player.current_avatar` 就是 `@avatar` 本身（Sequel 設了反向關聯），所以讀到快取的 `current_deck`。但 136 筆有費用分配寶箱的格子都有怪物，refresh 一定先發生。
- **R37-3**：Ruby 用 SQL `filler = 1` 挑填充事件卡，Rust 改用布林讀取轉換，`2` 或 `'t'` 這類值會不同。出貨資料只有 0 與 1。
- **R37-4**：nil rule 的 CPU 房，Rust 的 `cpu_quickmatch_join` 在牌組檢查前就拋錯，Ruby 先回 `ERROR_NO_CURRENT_DECK`。呼叫端本來就關閉（`RADDER_CPU_POP_ENABLE = false`）。

報告：recheck.md。
