# 第二輪盲審：rust-backend 38c8a2a

審查範圍：第一輪（c2403c8）之後變動的約 95 個 Rust 檔（+9.5k/−3.2k 行），以及第一輪找到的每一條差異。13 位審查員分區進行，盲審規則與第一輪相同：不讀改寫者的測試、比對工具、README 與 commit 訊息，也不採信程式碼註解。各分區的完整報告在同目錄的 `r2/*.md`。

## 第一輪差異的現況

- **7 個高嚴重度差異全部修好**：必中之契、針灸、Match/Game 擠線、登入獎勵表（已改回 148 筆）、牌組 slot_check、quest_all_out 跳號 bug、NULL verifier 免密碼登入。
- **16 個中嚴重度差異大多修好**，包含 cards_max 更新封包、技能吸取的 get_feat_nos、Quest 同 IP 冷卻改回 8 小時並改用共用快取、other_duel_cnt_check、成就清單快取、Raid 登出例外、set_turn 計數器等。
- 低嚴重度項目大約四分之三修好。仍未修的多半觸發不到，例如需要 NULL 資料，或只影響日誌、只影響種子 RNG 的重播。另外還有刻意保留的測試掛鉤環境變數。

## 第二輪新發現

這輪沒有高嚴重度差異。中嚴重度有 4 個，都已由主審或審查員對照兩邊程式碼：

1. **程序崩潰時沒有先登出所有人**（`net.rs:159` `reactor_crash` 直接 `process::exit`）：Ruby 例外跳出 `EM.run` 時，會先對每條連線執行 unbind，把所有玩家登出並寫入 DB；Rust 直接結束，所有玩家在 DB 裡一直維持登入中。觸發方式：任何 client 送出 1 位元組指令的封包 `00 01 XX 0A`，或連線因無效指令過多而在登出時出錯。Rust 自己的 SIGINT 路徑有做這段清理，崩潰路徑則沒有。（LIKELY：Rust 端已確認；EventMachine 崩潰時會 unbind 是依據對其原始碼的理解。）
2. **Lobby 好友上限快取**（`services/lobby.rs:565` `friend_apply_capacity`）：Rust 在每次登入後第一次申請好友時記下好友上限，之後不再更新。Ruby 的 `Player#current_avatar` 與 Lobby 的 `@avatar` 通常是同一個物件，所以會讀到即時值。因此同一個連線中使用好友上限道具後再申請，Rust 會誤回 ERROR_FRIEND_OWN_MAX。改寫者的 commit 標題說這是在比照 Ruby 的快照行為。如果 Ruby 中途 refresh 過 player 的 association，兩個物件確實會分開，所以要看實際呼叫順序。這條列為 LIKELY，建議用實跑確認。
3. **缺最後一個欄位的 Lobby 指令**：Rust 只對 16 個指令接受最後一個欄位缺漏，其他指令在進入處理函式前就被拒絕。Ruby 則會帶 nil 執行處理函式，例如 `cs_real_money_item_result_check` 會照常發放付費道具、`cs_friend_confirm` 會回錯誤封包、`cs_update_slot_card_inventory_info` 會寫入 NULL 位置、`cs_change_result_image` 會重設圖片。只有改過的 client 才送得出這種封包。
4. **負的換角索引與武器陣列**：Rust 現在保留 -1 索引，但所有武器陣列都用角色數量換算位置。Ruby 是各陣列依自身長度從尾端取值：`@weapon_cards` 固定 3 格、`@weapon_passives` 可能較短、`@default_weapon_bonus` 是 Hash。兩角牌組送 `cs_chara_change(-1)` 時，命中的格子不同，換角封包也可能不同；遇到 Phantomas 時 Ruby 會凍結對戰，Rust 則繼續進行。只有改過的 client 能觸發。

低嚴重度約 45 個，重點如下：

- **修正過頭**：
  - Quest 判斷土地上有沒有怪物，改用過濾後的卡片清單。CPU 牌組的卡全部不存在時，Rust 會直接過關並發寶物，Ruby 則會開戰後崩潰。
  - `item_calc_check` 多做了 refresh。
  - 房間裡的 AI 玩家欄位被填成 1/1500/0/0/0，Ruby 是空值。
- **Chat、GlobalChat 擠線**仍刪新登入的玩家 id，Raid 系列已經改好。
- **Match**：
  - CPU 配對條件只有 `+` 時，Rust 會 panic，而且 5 秒計時器從此停止；Ruby 每次只記錄錯誤、下次照常執行。
  - 只協商未登入的連線登出時，會把另一條連線上同一玩家從頻道與快速配對名單移除。
- **字串**：名稱比對改用內部編碼。含無效 UTF-8 的名稱在 Rust 查不到，也可能無法登入。
- **RaidChat** 的留言含 NUL 位元組時，Ruby 寫入失敗、不會存也不會送出；Rust 會儲存並回傳。
- **計時器時機**：對戰與 AI 的共用計時器在第一場對戰時才啟動，Ruby 在程序啟動時就啟動。
- **RNG 消耗**：
  - 抽獎在沒有可抽項目時少一次 `rand(0)`。
  - `cs_get_quest` 的 nil `find_time` 少一次 `rand`。
  - `cpu_deck_id` 在快取失效時多一次抽取。
- **其他**：日誌格式（例如 `Some(0)`）、更新時間 `updated_at`、NULL 資料邊角等，細節見各分區報告。

## 結論

第一輪找出的高、中嚴重度差異都已修正，正常遊玩路徑上這輪沒有找到新的高嚴重度差異。剩下的中嚴重度差異集中在崩潰時的收尾、同一連線中的好友上限，以及改過的 client 才能送出的封包。
