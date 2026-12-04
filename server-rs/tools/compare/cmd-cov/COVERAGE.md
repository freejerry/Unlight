# Unlight 原版命令覆蓋清單（Ruby → Rust）

2026-12-04。範圍：原版 13 個服務 `app/server/src/protocol/command/*command.rb` 中啟用的 258 個接收命令。
每個命令只歸入最強的一類：新前端 > 原版 Flash > 劇本。所有類別都在原版 Ruby 與 Rust 上以同一份資料庫並排執行，比對回覆（逐值與原始位元組）與全部資料表。

## 總覽

| 類別 | 數量 |
|---|---|
| 新前端實際流程 | 109 |
| 原版 Flash 實際操作（兩版同步） | 21 |
| 劇本比對（Flash 有入口，尚未用 Flash 補驗） | 63 |
| 劇本比對（Flash 有送出函式但沒有畫面入口） | 27 |
| 劇本比對（Flash 沒有送出函式） | 17 |
| 沒有命令紀錄（見說明） | 20 |
| 未跑（Flash 有入口） | 1 |

說明：
- 「沒有命令紀錄」的 20 個是 Game 與 Raid 服務在對戰中的移動、撤回、轉牌、獎勵遊戲等命令。Quest 服務的同名命令在種子固定的對戰中已逐位元組相同（種子 7、11、23）。Game 與 Raid 的這些命令在 2026-12-02 的 Flash 對 Flash 對戰、新前端 3v3 與 Flash Raid 驗收中跑過，但當時沒開命令紀錄，所以這裡沒有逐一證明，也沒有和原版逐筆比對。
- Flash 補驗未涵蓋的入口與原因：觀戰（測試頻道 watch_mode 關閉）、快速比賽取消（需排名頻道，新前端已驗）、Raid 系列（需渦）、限時配件消失與丟棄（需到期或滿格）、建立角色與教學（2026-12-02 已用 Flash 實跑通過，當時未開命令紀錄）。
- 補驗中只見到時序造成的差異：頻道人數由 60 秒計時器更新；兩人同時離開對戰時誰先斷線、誰扣免費對戰次數。邏輯相同。

## Auth（10）

| 命令 | 驗證方式 |
|---|---|
| `register` | 劇本比對（Flash 沒有送出函式） |
| `auth_start` | 新前端實際流程 |
| `auth_get_matcher` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_open_social_auth` | 劇本比對（Flash 沒有送出函式） |
| `cs_open_social_register` | 新前端實際流程 |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_reregister` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_update_invited_user` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_update_tuto_play` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Lobby（55）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 新前端實際流程 |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_request_avater_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_update_card_inventory_info` | 新前端實際流程 |
| `cs_update_slot_card_inventory_info` | 新前端實際流程 |
| `cs_update_deck_name` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_create_deck` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_delete_deck` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_create_avatar` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_check_avatar_name` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_update_current_deck_index` | 新前端實際流程 |
| `cs_request_friend_list` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_exchangeable_info` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_request_exchange` | 新前端實際流程 |
| `cs_request_combine` | 新前端實際流程 |
| `cs_avatar_update_check` | 新前端實際流程 |
| `cs_avatar_use_item` | 新前端實際流程 |
| `cs_request_shop_info` | 新前端實際流程 |
| `cs_avatar_buy_item` | 新前端實際流程 |
| `cs_avatar_buy_slot_card` | 新前端實際流程 |
| `cs_avatar_buy_chara_card` | 新前端實際流程 |
| `cs_avatar_buy_part` | 新前端實際流程 |
| `cs_request_real_money_item_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_real_money_item_result_check` | 新前端實際流程 |
| `cs_request_friend_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_friend_apply` | 原版 Flash 實際操作（兩版同步） |
| `cs_friend_confirm` | 原版 Flash 實際操作（兩版同步） |
| `cs_friend_delete` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_draw_lot` | 新前端實際流程 |
| `cs_copy_card` | 原版 Flash 實際操作（兩版同步） |
| `cs_set_avatar_part` | 原版 Flash 實際操作（兩版同步） |
| `cs_parts_vanish_check` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_part_drop` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_achievement_clear_check` | 新前端實際流程 |
| `cs_achievement_special_clear_check` | 劇本比對（Flash 沒有送出函式） |
| `cs_notice_clear` | 原版 Flash 實際操作（兩版同步） |
| `cs_request_sale_limit_info` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_achievement_info` | 原版 Flash 實際操作（兩版同步） |
| `cs_event_serial_code` | 原版 Flash 實際操作（兩版同步） |
| `cs_block_apply` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_new_profound_inventory_check` | 新前端實際流程 |
| `cs_change_favorite_chara_id` | 新前端實際流程 |
| `cs_change_result_image` | 新前端實際流程 |
| `cs_lobby_chara_dialogue_start` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_lobby_chara_dialogue_update` | 劇本比對（Flash 沒有送出函式） |
| `cs_lobby_chara_select_panel` | 劇本比對（Flash 沒有送出函式） |
| `cs_infection_collabo_serial_code` | 原版 Flash 實際操作（兩版同步） |
| `cs_clamps_click` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_clamps_appear_check` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_get_notice_selectable_item` | 新前端實際流程 |
| `cs_profound_notice_clear` | 原版 Flash 實際操作（兩版同步） |
| `cs_inventory_update_check` | 劇本比對（Flash 沒有送出函式） |
| `cs_deck_max_check` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Data（17）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 新前端實際流程 |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_create_avatar_success` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_other_avatar_info` | 新前端實際流程 |
| `cs_request_story_info` | 新前端實際流程 |
| `cs_request_friends_info` | 新前端實際流程 |
| `cs_request_friend_list` | 新前端實際流程 |
| `cs_friend_invite` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_send_comeback_friend` | 劇本比對（Flash 沒有送出函式） |
| `cs_check_exist_player` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_request_channel_list_info` | 新前端實際流程 |
| `cs_request_rank_info` | 新前端實際流程 |
| `cs_request_ranking_list` | 新前端實際流程 |
| `cs_find_avatar` | 新前端實際流程 |
| `cs_get_profound` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Quest（41）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 新前端實際流程 |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_avatar_update_check` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_get_quest` | 新前端實際流程 |
| `cs_request_quest_map_info` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_avatar_buy_item` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_get_quest_log_page_info` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_get_quest_log_info` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_set_quest_log` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_quest_confirm` | 新前端實際流程 |
| `cs_quest_start` | 新前端實際流程 |
| `cs_quest_abort` | 原版 Flash 實際操作（兩版同步） |
| `cs_quest_delete` | 原版 Flash 實際操作（兩版同步） |
| `cs_quest_next_land` | 新前端實際流程 |
| `cs_quest_check_find` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_send_quest` | 原版 Flash 實際操作（兩版同步） |
| `cs_select_game_session` | 劇本比對（Flash 沒有送出函式） |
| `cs_request_actioncard_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_request_actioncard_ver_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_start_ok` | 新前端實際流程 |
| `cs_set_direction` | 新前端實際流程 |
| `cs_move_card_add` | 新前端實際流程 |
| `cs_move_card_remove` | 新前端實際流程 |
| `cs_init_done` | 新前端實際流程 |
| `cs_move_done` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_attack_card_add` | 新前端實際流程 |
| `cs_attack_card_remove` | 新前端實際流程 |
| `cs_deffence_card_add` | 新前端實際流程 |
| `cs_deffence_card_remove` | 新前端實際流程 |
| `cs_card_rotate` | 新前端實際流程 |
| `cs_attack_done` | 新前端實際流程 |
| `cs_deffence_done` | 新前端實際流程 |
| `cs_chara_change` | 新前端實際流程 |
| `cs_result_up` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_result_down` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_result_cancel` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_retry_reward` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_debug_code` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Game（27）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_match_start` | 新前端實際流程 |
| `cs_request_actioncard_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_request_actioncard_ver_info` | 劇本比對（Flash 沒有送出函式） |
| `cs_start_ok` | 新前端實際流程 |
| `cs_set_direction` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_move_card_add` | 沒有命令紀錄（見說明） |
| `cs_move_card_remove` | 沒有命令紀錄（見說明） |
| `cs_init_done` | 新前端實際流程 |
| `cs_move_done` | 沒有命令紀錄（見說明） |
| `cs_attack_card_add` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_attack_card_remove` | 沒有命令紀錄（見說明） |
| `cs_deffence_card_add` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_deffence_card_remove` | 沒有命令紀錄（見說明） |
| `cs_card_rotate` | 沒有命令紀錄（見說明） |
| `cs_attack_done` | 原版 Flash 實際操作（兩版同步） |
| `cs_deffence_done` | 原版 Flash 實際操作（兩版同步） |
| `cs_chara_change` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_result_up` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_result_down` | 沒有命令紀錄（見說明） |
| `cs_result_cancel` | 沒有命令紀錄（見說明） |
| `cs_retry_reward` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_debug_code` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Match（16）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_request_match_list_info` | 新前端實際流程 |
| `cs_add_quickmatch_list` | 新前端實際流程 |
| `cs_quickmatch_cancel` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_create_room` | 原版 Flash 實際操作（兩版同步） |
| `cs_room_join` | 原版 Flash 實際操作（兩版同步） |
| `cs_room_exit` | 原版 Flash 實際操作（兩版同步） |
| `cs_room_delete` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_matching_info` | 原版 Flash 實際操作（兩版同步） |
| `cs_select_game_session` | 劇本比對（Flash 沒有送出函式） |
| `cs_match_finish` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_achievement_clear_check` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_room_friend_check` | 新前端實際流程 |

## Chat（13）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 原版 Flash 實際操作（兩版同步） |
| `cs_message` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_message_room` | 劇本比對（Flash 沒有送出函式） |
| `cs_message_duel` | 原版 Flash 實際操作（兩版同步） |
| `cs_message_channel` | 原版 Flash 實際操作（兩版同步） |
| `cs_message_audience` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_channel_in` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_channel_out` | 新前端實際流程 |
| `cs_audience_channel_in` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_audience_channel_out` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Watch（10）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_watch_start` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_watch_command_get_start` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_watch_finish` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_start_ok` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_watch_cancel` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## Raid（31）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_boss_duel_start` | 新前端實際流程 |
| `cs_start_ok` | 新前端實際流程 |
| `cs_set_direction` | 新前端實際流程 |
| `cs_move_card_add` | 新前端實際流程 |
| `cs_move_card_remove` | 沒有命令紀錄（見說明） |
| `cs_init_done` | 新前端實際流程 |
| `cs_move_done` | 沒有命令紀錄（見說明） |
| `cs_attack_card_add` | 沒有命令紀錄（見說明） |
| `cs_attack_card_remove` | 沒有命令紀錄（見說明） |
| `cs_deffence_card_add` | 新前端實際流程 |
| `cs_deffence_card_remove` | 沒有命令紀錄（見說明） |
| `cs_card_rotate` | 沒有命令紀錄（見說明） |
| `cs_attack_done` | 沒有命令紀錄（見說明） |
| `cs_deffence_done` | 新前端實際流程 |
| `cs_chara_change` | 沒有命令紀錄（見說明） |
| `cs_result_up` | 沒有命令紀錄（見說明） |
| `cs_result_down` | 沒有命令紀錄（見說明） |
| `cs_result_cancel` | 沒有命令紀錄（見說明） |
| `cs_retry_reward` | 沒有命令紀錄（見說明） |
| `cs_debug_code` | 未跑（Flash 有入口） |
| `cs_request_notice` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_update_inventory` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_give_up_profound` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_check_vanish_profound` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_check_profound_reward` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_update_current_deck_index` | 劇本比對（Flash 有送出函式但沒有畫面入口） |

## RaidChat（7）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_set_comment` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_comment` | 新前端實際流程 |
| `cs_update_boss_hp` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## RaidData（19）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_avatar_use_item` | 劇本比對（Flash 有送出函式但沒有畫面入口） |
| `cs_request_ranking_list` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_rank_info` | 新前端實際流程 |
| `cs_request_notice` | 新前端實際流程 |
| `cs_request_update_inventory` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_give_up_profound` | 新前端實際流程 |
| `cs_check_vanish_profound` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_check_profound_reward` | 新前端實際流程 |
| `cs_update_boss_hp` | 新前端實際流程 |
| `cs_update_current_deck_index` | 新前端實際流程 |
| `cs_get_profound` | 新前端實際流程 |
| `cs_request_profound_hash` | 新前端實際流程 |
| `cs_change_profound_config` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_send_profound_friend` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_profound_notice_clear` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## RaidRank（7）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_keep_alive` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |
| `cs_request_ranking_list` | 新前端實際流程 |
| `cs_request_rank_info` | 新前端實際流程 |
| `cs_get_profound_result_ranking` | 劇本比對（Flash 有入口，尚未用 Flash 補驗） |

## GlobalChat（5）

| 命令 | 驗證方式 |
|---|---|
| `negotiation` | 新前端實際流程 |
| `login` | 新前端實際流程 |
| `logout` | 新前端實際流程 |
| `cs_keep_alive` | 新前端實際流程 |
| `cs_add_help_list` | 新前端實際流程 |
