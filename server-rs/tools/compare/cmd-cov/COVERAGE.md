# Unlight 原版命令覆蓋清單（Ruby → Rust）

2026-12-04。範圍：原版 13 個服務 `app/server/src/protocol/command/*command.rb` 中啟用的 258 個接收命令。
每個命令只歸入最強的一類：新前端 > 原版 Flash > 劇本。所有類別都在原版 Ruby 與 Rust 上以同一份資料庫並排執行，比對回覆（逐值與原始位元組）與全部資料表。

## 總覽

| 類別 | 數量 |
|---|---|
| 新前端實際流程 | 109 |
| 原版 Flash 實際操作（兩版同步） | 57 |
| 劇本比對（Flash 有入口，需特殊情境，本輪未觸發） | 0 |
| 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 32 |
| 劇本比對（Flash 有送出函式但沒有畫面入口） | 43 |
| 劇本比對（Flash 沒有送出函式） | 17 |

說明：
- Game 與 Raid 對戰中的 20 個命令（移動、撤回、轉牌、換角、獎勵遊戲、`cs_debug_code`）以 `duel/` 的劇本在兩版上留下命令紀錄，回覆與資料表相同（見 `duel/README.md`）。
- 原版 Flash 補驗（`flash/`）：兩個 Ruffle 視窗分別連 Ruby 與 Rust，同步點擊，每一步後比對全部資料表。2026-12-04 加做 Raid（聊天、頭目對戰、設定、通知、更新、放棄、到期消滅、擊破頭目後的擊破／獎勵／結果排名通知）、Lobby（好友刪除、封鎖、配件丟棄、到期檢查）、Quest 搜尋到期、建立角色與教學、Match 開房到對戰結束、對手未進對戰就斷線時的刪房、排名頻道快速比賽取消、特價到期時的剩餘時間查詢、觀戰（頻道 watch_mode=1，進入、觀戰聊天、離開；兩人已進房但未開打時進觀戰等待再取消）。資料表全部相同。
- 「原版畫面不會呼叫」：逐一查原版 Flash 原始碼，送出函式存在但畫面沒有呼叫點（呼叫被註解，或畫面改用另一個服務的同名命令）。這些命令在劇本比對中兩版相同。
- 補驗中只見到時序或未固定亂數造成的差異：渦分數的亂數加分；Flash 倒數到渦關閉時才送的消滅檢查（兩版各自的關閉時間不同，之後以探針送同一命令，兩版都改成擊破後消滅）；頻道人數由 60 秒計時器更新；兩人同時離開對戰時誰先斷線、誰扣免費對戰次數；未固定種子的 Flash 對戰回合數與寶石數。邏輯相同。

## Auth（10）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `register` | 劇本比對（Flash 沒有送出函式） |  |
| `auth_start` | 新前端實際流程 |  |
| `auth_get_matcher` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_open_social_auth` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_open_social_register` | 新前端實際流程 |  |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_reregister` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_update_invited_user` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_update_tuto_play` | 原版 Flash 實際操作（兩版同步） |  |

## Lobby（55）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 新前端實際流程 |  |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_request_avater_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_update_card_inventory_info` | 新前端實際流程 |  |
| `cs_update_slot_card_inventory_info` | 新前端實際流程 |  |
| `cs_update_deck_name` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_create_deck` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_delete_deck` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_create_avatar` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_check_avatar_name` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_update_current_deck_index` | 新前端實際流程 |  |
| `cs_request_friend_list` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | Flash 的好友清單走 Data 的同名命令（DataCtrl），Lobby 版沒有呼叫點 |
| `cs_request_exchangeable_info` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_request_exchange` | 新前端實際流程 |  |
| `cs_request_combine` | 新前端實際流程 |  |
| `cs_avatar_update_check` | 新前端實際流程 |  |
| `cs_avatar_use_item` | 新前端實際流程 |  |
| `cs_request_shop_info` | 新前端實際流程 |  |
| `cs_avatar_buy_item` | 新前端實際流程 |  |
| `cs_avatar_buy_slot_card` | 新前端實際流程 |  |
| `cs_avatar_buy_chara_card` | 新前端實際流程 |  |
| `cs_avatar_buy_part` | 新前端實際流程 |  |
| `cs_request_real_money_item_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_real_money_item_result_check` | 新前端實際流程 |  |
| `cs_request_friend_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_friend_apply` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_friend_confirm` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_friend_delete` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_draw_lot` | 新前端實際流程 |  |
| `cs_copy_card` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_set_avatar_part` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_parts_vanish_check` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_part_drop` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_achievement_clear_check` | 新前端實際流程 |  |
| `cs_achievement_special_clear_check` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_notice_clear` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_sale_limit_info` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_achievement_info` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_event_serial_code` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_block_apply` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_new_profound_inventory_check` | 新前端實際流程 |  |
| `cs_change_favorite_chara_id` | 新前端實際流程 |  |
| `cs_change_result_image` | 新前端實際流程 |  |
| `cs_lobby_chara_dialogue_start` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | TalkButton 的顯示在 LobbyView 被註解 |
| `cs_lobby_chara_dialogue_update` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_lobby_chara_select_panel` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_infection_collabo_serial_code` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_clamps_click` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 只在 Clamps 出現後可點，而出現檢查在 LobbyView 被註解 |
| `cs_clamps_appear_check` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | LobbyView 中的呼叫被註解 |
| `cs_get_notice_selectable_item` | 新前端實際流程 |  |
| `cs_profound_notice_clear` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_inventory_update_check` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_deck_max_check` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | LobbyCtrl.deckMaxCheck 沒有呼叫點 |

## Data（17）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 新前端實際流程 |  |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_create_avatar_success` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_other_avatar_info` | 新前端實際流程 |  |
| `cs_request_story_info` | 新前端實際流程 |  |
| `cs_request_friends_info` | 新前端實際流程 |  |
| `cs_request_friend_list` | 新前端實際流程 |  |
| `cs_friend_invite` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | DataCtrl.friendInvite 沒有呼叫點 |
| `cs_send_comeback_friend` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_check_exist_player` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_request_channel_list_info` | 新前端實際流程 |  |
| `cs_request_rank_info` | 新前端實際流程 |  |
| `cs_request_ranking_list` | 新前端實際流程 |  |
| `cs_find_avatar` | 新前端實際流程 |  |
| `cs_get_profound` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | RaidView 用 RaidData 的同名命令 |

## Quest（41）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 新前端實際流程 |  |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_avatar_update_check` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | QuestView 用 Lobby 的同名命令 |
| `cs_get_quest` | 新前端實際流程 |  |
| `cs_request_quest_map_info` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 呼叫處被註解 |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_avatar_buy_item` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 商店面板的 ctrl 是 LobbyCtrl，買東西走 Lobby |
| `cs_get_quest_log_page_info` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | SocialLog 在 QuestView 只建立不顯示 |
| `cs_get_quest_log_info` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_set_quest_log` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_quest_confirm` | 新前端實際流程 |  |
| `cs_quest_start` | 新前端實際流程 |  |
| `cs_quest_abort` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_quest_delete` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_quest_next_land` | 新前端實際流程 |  |
| `cs_quest_check_find` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_send_quest` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_select_game_session` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_request_actioncard_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_request_actioncard_ver_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_start_ok` | 新前端實際流程 |  |
| `cs_set_direction` | 新前端實際流程 |  |
| `cs_move_card_add` | 新前端實際流程 |  |
| `cs_move_card_remove` | 新前端實際流程 |  |
| `cs_init_done` | 新前端實際流程 |  |
| `cs_move_done` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_attack_card_add` | 新前端實際流程 |  |
| `cs_attack_card_remove` | 新前端實際流程 |  |
| `cs_deffence_card_add` | 新前端實際流程 |  |
| `cs_deffence_card_remove` | 新前端實際流程 |  |
| `cs_card_rotate` | 新前端實際流程 |  |
| `cs_attack_done` | 新前端實際流程 |  |
| `cs_deffence_done` | 新前端實際流程 |  |
| `cs_chara_change` | 新前端實際流程 |  |
| `cs_result_up` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_down` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_cancel` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_retry_reward` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_debug_code` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 除錯版鍵盤指令 |

## Game（27）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_match_start` | 新前端實際流程 |  |
| `cs_request_actioncard_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_request_actioncard_ver_info` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_start_ok` | 新前端實際流程 |  |
| `cs_set_direction` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_move_card_add` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_move_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_init_done` | 新前端實際流程 |  |
| `cs_move_done` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_attack_card_add` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_attack_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_deffence_card_add` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_deffence_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_card_rotate` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_attack_done` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_deffence_done` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_chara_change` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_result_up` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_down` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_cancel` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_retry_reward` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_debug_code` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 除錯版鍵盤指令 |

## Match（16）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_request_match_list_info` | 新前端實際流程 |  |
| `cs_add_quickmatch_list` | 新前端實際流程 |  |
| `cs_quickmatch_cancel` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_create_room` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_room_join` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_room_exit` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_room_delete` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_matching_info` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_select_game_session` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_match_finish` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_achievement_clear_check` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | MatchView 中的呼叫被註解 |
| `cs_room_friend_check` | 新前端實際流程 |  |

## Chat（13）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_message` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_message_room` | 劇本比對（Flash 沒有送出函式） |  |
| `cs_message_duel` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_message_channel` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_message_audience` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_channel_in` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_channel_out` | 新前端實際流程 |  |
| `cs_audience_channel_in` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_audience_channel_out` | 原版 Flash 實際操作（兩版同步） |  |

## Watch（10）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_watch_start` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_watch_command_get_start` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_watch_finish` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_start_ok` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | WatchCtrl.startOk 沒有呼叫點（觀戰開始由 cs_watch_command_get_start 帶動） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_watch_cancel` | 原版 Flash 實際操作（兩版同步） |  |

## Raid（31）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_boss_duel_start` | 新前端實際流程 |  |
| `cs_start_ok` | 新前端實際流程 |  |
| `cs_set_direction` | 新前端實際流程 |  |
| `cs_move_card_add` | 新前端實際流程 |  |
| `cs_move_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_init_done` | 新前端實際流程 |  |
| `cs_move_done` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_attack_card_add` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_attack_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_deffence_card_add` | 新前端實際流程 |  |
| `cs_deffence_card_remove` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_card_rotate` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_attack_done` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_deffence_done` | 新前端實際流程 |  |
| `cs_chara_change` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_up` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_down` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_result_cancel` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_retry_reward` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_debug_code` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 除錯版鍵盤指令；Raid 對戰劇本有紀錄 |
| `cs_request_notice` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | RaidView 用 RaidData 的同名命令（已用 Flash 補驗） |
| `cs_request_update_inventory` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 同上 |
| `cs_give_up_profound` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 同上 |
| `cs_check_vanish_profound` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 同上 |
| `cs_check_profound_reward` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 同上 |
| `cs_update_current_deck_index` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |

## RaidChat（7）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_set_comment` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_comment` | 新前端實際流程 |  |
| `cs_update_boss_hp` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | RaidView 用 RaidData 的同名命令（已用 Flash 補驗） |

## RaidData（19）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |  |
| `cs_request_ranking_list` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 渦排名走 RaidRank 的同名命令（已用 Flash 補驗） |
| `cs_request_rank_info` | 新前端實際流程 |  |
| `cs_request_notice` | 新前端實際流程 |  |
| `cs_request_update_inventory` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_give_up_profound` | 新前端實際流程 |  |
| `cs_check_vanish_profound` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_check_profound_reward` | 新前端實際流程 |  |
| `cs_update_boss_hp` | 新前端實際流程 |  |
| `cs_update_current_deck_index` | 新前端實際流程 |  |
| `cs_get_profound` | 新前端實際流程 |  |
| `cs_request_profound_hash` | 新前端實際流程 |  |
| `cs_change_profound_config` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_send_profound_friend` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | RaidDataCtrl.sendProfoundFriend 沒有呼叫點 |
| `cs_profound_notice_clear` | 原版 Flash 實際操作（兩版同步） |  |

## RaidRank（7）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 劇本比對（Flash 有送出函式，但原版畫面不會呼叫） | 這個服務的 exit() 只關閉連線（Server.exit），logout() 只建立不送出；只有 Lobby、Data、Quest、Raid、GlobalChat 的 exit() 會送 logout |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |  |
| `cs_request_ranking_list` | 新前端實際流程 |  |
| `cs_request_rank_info` | 新前端實際流程 |  |
| `cs_get_profound_result_ranking` | 原版 Flash 實際操作（兩版同步） |  |

## GlobalChat（5）

| 命令 | 驗證方式 | 備註 |
|---|---|---|
| `negotiation` | 新前端實際流程 |  |
| `login` | 新前端實際流程 |  |
| `logout` | 新前端實際流程 |  |
| `cs_keep_alive` | 新前端實際流程 |  |
| `cs_add_help_list` | 新前端實際流程 |  |

