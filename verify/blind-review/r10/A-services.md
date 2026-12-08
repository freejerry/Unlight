# Round 10 / A: services (lobby.rs, matching.rs, game.rs, quest.rs), whole-file re-read

Commit: rb = c0c9197 (HEAD). Ruby: app/server/src. I read every Rust file listed below in full, top to bottom, next to its Ruby counterpart(s). Read only; nothing in the repo was modified.

## (A) Coverage

| Rust file (lines) | Ruby counterparts read in full |
|---|---|
| services/lobby.rs (1204) | lobby.rb, protocol/lobbyserver.rb, controller/lobby_controller.rb (96 defs); for the calls: player.rb `login_bonus_set`/`update_login_at`, avatar.rb `get_login_bonus`, `name_check`, `get_avatar_info_set`, `clear_notice`, `get_notice_selectable_item`, shop.rb `get_sale_list` |
| services/matching.rs (1824) | matching.rb, protocol/matchserver.rb, controller/match_controller.rb (41 defs), model/match.rb (all), channel.rb (`boot`, `shut_down`, `congestion_rate`, `before_channel`, `update_count`, `is_radder?`, `cpu_matching_*`), OrderHash (constants.rb:467-527), cpu_room_data.rb `cpu_card_data_id`, cpu_card_data.rb `current_cards_ids`/`get_allocation_id`, avatar.rb `duel_deck`, `duel_check_energy`, `current_cards_ids`, chara_card_deck.rb `cards`, `cards_invalid?`, `current_cost` |
| services/game.rs (1633) | game.rb, protocol/gameserver.rb, controller/game_controller.rb (17 defs); multi_duel.rb `initialize`, `finish_game`, `win_bp`/`lose_bp`, `destruct`, `exit_game`; avatar.rb `set_reward`, `set_exp`, `set_deck_exp`, `set_gems`, `set_special_result`, `duel_deck_*_str`; chara_card_deck.rb `cards_id`, `mask_cards_id` |
| services/quest.rs (1224) | quest.rb, protocol/quest_server.rb, controller/quest_controller.rb (50 defs); avatar.rb `quest_start`, `next_land`, `get_land_*`, `get_treasure_bonus_level`, `floor_count_*`; ai.rb `AI.chara_card_deck`/`AI.init`; chara_card_deck.rb `get_cpu_deck`; player.rb `logout`; ulserver.rb `login`/`logout`/`do_command`/`regist_connection` |

Function-level map (Ruby def → Rust):

**Lobby** (lobby_controller.rb → lobby.rs)
- cs_update_deck_info :15, cs_request_growth_tree_info :134: not in lobbycommand.rb's receive list, so dead (unreachable).
- cs_update_card_inventory_info :38 → :662 same; cs_update_slot_card_inventory_info :57 → :678 same; cs_inventory_update_check :73 → :724 same.
- cs_create_avatar :86 → create_avatar :804 same (friend-memo state rechecked; info_set from a separate AvatarState, already known from r2/r6).
- cs_check_avatar_name :105 → :598/name_check :413 same; cs_update_deck_name :111 → :910; cs_create_deck :116 → :594; cs_delete_deck :120 → :911; cs_update_current_deck_index :126 → :917; all same.
- cs_request_exchangeable_info :139 → :1081; cs_request_exchange :146 → :1087; cs_request_combine :157 → :1094; all same. The binder-id log raise in exchange is log-only.
- cs_avatar_update_check :167 → :909; cs_avatar_use_item :172 → :1032-1048; cs_request_shop_info :183 → :705; cs_avatar_buy_* :192-214 → :977-1031; cs_request_real_money_item_info :217 → :713; cs_real_money_item_result_check :225 → :1117; all same.
- cs_friend_apply/block_apply/friend_confirm/friend_delete :235-288 → :602-661 same.
- cs_draw_lot :291 → :1057; cs_copy_card :306 → :1049; cs_set_avatar_part :320 → set_avatar_part :886; cs_parts_vanish_check :335 → :1101; cs_part_drop :340 → :1102; all same.
- cs_achievement_clear_check :352 → :923; cs_achievement_special_clear_check :361 → :933; cs_notice_clear :366 → :944; cs_request_sale_limit_info :371 → :948; cs_request_achievement_info :380 → :955; all same.
- cs_event_serial_code :389 → event_serial_code :158 same; cs_new_profound_inventory_check :417 → :1162 same; cs_change_favorite_chara_id :426 → :961 same; cs_change_result_image :432 → :970/set_result_image :428 same (the `image_no` log text differs for a nil field; log only).
- cs_lobby_chara_dialogue_start/update/select_panel :438-468 and finish/flag_check/flag_set/jump/give_item :470-507 → :1169-1193 and lobby_chara_command :190; same.
- cs_infection_collabo_serial_code :510 → :1124 and the no-avatar path :745; same.
- cs_clamps_appear_check/clamps_appear?/cs_clamps_click :541-602 → :1144-1156; same.
- cs_get_notice_selectable_item :604 → :1157; cs_profound_notice_clear :612 → :536/:974; cs_deck_max_check :619 → :1110/:735; all same.
- regist_avatar_event :625 and the 33 `*_event_handler` defs :670-865 → `listen_lobby` + flush :235. All 33 listeners are mapped and the packet arguments match, including `sc_update_energy_max(ret)` (not `ret[0]`) and `sc_use_coin(ret.join(","))`.
- pushout :872 → Control::PushOut :775; do_login :878 → do_login :344; do_logout :924 → do_logout :454; all same.
- tag_collect_event_set_initial_avatar_item :930 and send_event_avatar_part :947: dead (TAG_COLLECT_EVENT_ON and XMAS_EVENT_ON are false).
- event_start_item_send :961 → :370-377 same (the PLUS_EVENT branch is dead).
- lobbyserver.rb: setup → new/spawn_timers; unbind → unbind :793; online_list → OnlineList; all same.

**Match** (match_controller.rb / matchserver.rb / match.rb → matching.rs)
- method_missing :9: dead (Ruby 1.9.2 only). update_room :25, check_connection :30, opponent_duel_out :942: empty, and nothing calls them.
- self::check_boot :35 → check_boot :517: DIFF only with NULL channel columns (N1).
- init/radder_match_waiting_list :57/:61 → State.waiting same; cs_request_match_list_info :70 → match_list_info :1471 same.
- add_quickmatch_list :81 + cs_add_quickmatch_list :107 → :869 same; cs_quickmatch_cancel :154 → :1527 same.
- radder_matching_check :168 → :1224; radder_matching_start :225 → :1273; cpu_radder_matching_start :287 → :1310; radder_match_update :332 → :1198. All same, except with a NULL `cpu_matching_type` (N1).
- cpu_radder_matching_check :266, cpu_radder_match_update :344, cpu_room_update :495: dead (RADDER_CPU_POP_ENABLE is false; CPU_POP_TABLE is all false).
- create_quickmatch_room :354 → :1139 same; join_quickmatch_room :375 → :1153 same.
- cs_create_room :436 → :923 same.
- get_cpu_room :509 → :1353 and check_condition :537 → inline. Same, except NULL CpuRoomData columns (N1).
- normal_join :546 → :1027; cpu_join :639 → :1087; cpu_quickmatch_join :697 → :1115; cs_room_join :759 → :1540; cs_room_exit :794 → room_exit :777; cs_match_finish :816 → :1563; cs_room_delete :826 → :1553; all same.
- cs_achievement_clear_check :843 → :1709 same; cs_room_friend_check :853 → :1574 same (friend?(nil): see (C)).
- regist_avatar_event and its 4 handlers :859-888 → flush :1454 same; pushout :892, do_login :896, do_logout :917 → control/do_login :1415/leave :1779 same; update_count :947 → check_boot tail :552 same.
- matchserver.rb setup/unbind/server_channel/exit_server/update_login_count → setup :407, unbind :1765, server_channel :455, exit_server :1639, check_boot :553; all same.
- match.rb: initialize, cpu?, delete_player, exit_room, room_join, room_from_player_id, room_size, room_list_info_str, room_info, room_info_str, enter_player → Room/OrderHash/room_info_str :590/room_join :700/exit_room :717; same, apart from the known stale-key item. room_ai_join and get_players: dead.

**Game** (game_controller.rb / gameserver.rb → game.rs)
- cs_match_start :16 → match_start :796 same; cs_request_actioncard_info/ver_info :106/:112 → :1227/:1241 same.
- 5 achievement handlers :118-144 → event_msgs :210 same.
- duel_finish_handler :148 → duel_finish_handler :606 + finish_reward :697 + apply_results :551. Same (one NULL-column variant in N1).
- regist_avatar_event :284 / remove_avatar_event :299 → Login arm :1478 / do_logout :1082 `listening`; same.
- pushout :310 → Control::PushOut :1543; do_login :314 → :1478; do_logout :320 → do_logout/logout_duel :1096; check_zero_turn_cut :395 → :1069; oppnent_event_destructor :408 → :1049; opponent_duel_out :425 → inline :1153; all same.
- gameserver.rb setup/unbind/exit_server/player → new/spawn_timers/unbind :1587; same.

**Quest** (quest_controller.rb / quest_server.rb → quest.rs)
- cs_avatar_update_check :17 → :224; cs_get_quest :22 → :1064; cs_request_quest_map_info :34 → :1019/:1036; cs_avatar_use_item :44 → avatar_use_item :769; cs_avatar_buy_item :59 → :226/:230; all same.
- cs_get_quest_log_page_info :64 → :233/:238. Same, except that the entry log is skipped without an avatar (log only).
- cs_get_quest_log_info :70 → :1054/:1059 same.
- cs_set_quest_log_info :81: the protocol name is `cs_set_quest_log`, which is undefined → :1082 raise, same.
- cs_quest_confirm :87 → :243; cs_quest_check_find :94 → :249/:250; both same.
- cs_quest_start :100 → :251: DIFF, log path only (N2).
- cs_quest_next_land :117 → :264 + start_quest_duel :388 same; cs_quest_abort :229 → :340 same; do_determine_session :241 → inside start_quest_duel :457-482 same; cs_quest_delete :274 → :348 same; cs_send_quest :280 → :354 same.
- regist_avatar_event :295 and the 27 handler defs :336-503 → flush :116 same. That includes `sc_update_energy_max(ret[0])` (bit 0) and get_quest_event's nil branch (never nil). update_quest_max_event_handler :446 is never registered, so it is dead.
- pushout :509 → Login push-out :985-998 (Player#logout(true) refreshes first, so the object identity does not matter); same.
- do_login :515 → :192; reset_current_param :525 → :77; do_logout :532 → leave :883; duel_finish_handler :554 → :568 + duel_result_to_avatar :656; all same.
- quest_server.rb setup → new/spawn_timers. unbind → unbind :1218: same, except that Rust also logs "[LogOut]" (log only; Ruby's unbind calls do_logout directly).

## (B) New findings

### N1 (low, CONFIRMED; operator data only) NULL columns in `channels` / `cpu_room_datas` are read as 0 in matching.rs

What Rust does: `load_channel` (matching.rs:490-501) maps every NULL to 0 (`rule.unwrap_or(0)`, `cpu_matching_type: cmt.unwrap_or(0)`, `count`, `order`, `watch_mode`). `get_cpu_room`'s `pick` (matching.rs:1355-1358) does the same for `level`, `rule` and `cpu_card_data_no`.

What Ruby does: it uses the nil, which behaves differently in several places.

**1. `cpu_matching_type` NULL.**
- Ruby
  - `server_channel.cpu_matching_type? == 0` is false (match_controller.rb:334), so the 5 s quick-match update already runs with one waiting player.
  - `cpu_matching_type? != 0` is true at :213 and :294, so a player past `time_limit` gets `started = AI_PLAYER_ID` and is matched into a CPU room.
  - `get_cpu_room` takes the `else` branch.
- Rust (matching.rs:1209, :1261, cpu_radder_matching_start)
  - Treats the channel as type 0.
  - A lone player is never matched, and nobody is ever given a CPU opponent.

**2. `rule` NULL** (check_boot).
- Ruby
  - `before_channel` filters `rule IS NULL` (channel.rb:253).
  - `return if server_channel.rule == 0` does not return (nil ≠ 0), so the boot/shutdown logic runs.
- Rust (matching.rs:525-538)
  - Queries `rule = 0`, which finds a different channel set.
  - Then skips everything because `ch.rule != 0` is false.

**3. `count` NULL on the previous channel `b`.** This one only matters for the previous channel: `boot` resets the server's own count.
- Ruby: `nil / max` raises in `congestion_rate`.
- Rust: computes 0 % and can shut the channel down (`b.congestion_rate()? < 70`).

**4. `watch_mode` NULL.** MatchLog::create_room gets nil in Ruby but 0 in Rust, so the stored match_logs.watch_mode differs (NULL vs 0).

**5. CpuRoomData `level` NULL.**
- Ruby: the room name is `"R #{name}"`.
- Rust (matching.rs:1321): `"R0 {name}"`. This is visible in sc_matching_info_update and MatchLog.match_name.

**6. CpuRoomData `cpu_card_data_no` NULL.**
- Ruby: `cpu_card_data_id` returns nil (`nil != ""`), so the room's `cpu?` is true (`nil != 0`).
- Rust: uses 0, so it is a player room (`is_cpu` false). cs_room_join then takes normal_join instead of cpu_join.

Trigger: an operator stores NULL in one of those columns (the schemas default every one of them to non-NULL). No client packet can produce it.

Ruby lines: match_controller.rb:41-53, :213, :294, :301, :334, :499; channel.rb:230-261; cpu_room_data.rb:84-90. Rust lines: matching.rs:490-501, :525-549, :1209, :1261, :1321, :1355-1358.

### N2 (low; log path, CONFIRMED) `cs_quest_start` success log: Ruby `@avatar.duel_deck` refreshes and can raise; Rust does neither

- Ruby quest_controller.rb:112: `SERVER_LOG.info("...use_cards_id#{@avatar.duel_deck.cards_id(true)}") if @avatar`.
  - `duel_deck` is `refresh; chara_card_decks[current_deck]` (avatar.rb:433-436).
  - With `current_deck` NULL, `[nil]` raises TypeError.
  - With an index that has no deck, it returns nil, and `nil.cards_id` raises NoMethodError.
  - Either way the raise comes after `quest_start` has already saved and sent its events.
  - It also reloads `@avatar`'s columns and drops its cached associations.
- Rust quest.rs:260 → live_avatar_quest.rs:970-975 `duel_deck_cards`:
  - Uses `deck_at(n(self.row.current_deck))`, so NULL becomes index 0: the binder's cards are logged.
  - A missing deck gives `[]`.
  - It never raises and never refreshes `av.row`.
- Observable effect: only the fatal log line and the missing refresh. The refresh matters only if another server changed the avatar row in between, and the next Rust method that does not refresh itself would then save from a stale row.

### N3 (low, CONFIRMED; operator data) NULL `avatars.current_deck` selects the binder in Match/Game/Quest; Ruby raises

- Ruby `chara_card_decks[current_deck]` with nil raises TypeError. This hits:
  - `duel_deck` (avatar.rb:435): the Match deck checks, Game `MultiDuel.new` and the deck log.
  - `current_cards_ids` (avatar.rb:1230): the Match room info string.
  - The cost lookup in `get_allocation_id` (cpu_card_data.rb:103) and `get_cpu_room` (match_controller.rb:514).
- Rust uses 0 instead:
  - matching.rs:322-328 `cd.flatten().unwrap_or(0)`.
  - game.rs:265-270 `n(av.row.current_deck)`.
  - quest.rs:303 `deck_at(n(av.row.current_deck))`.
- Index 0 is the binder. The binder's card count is then used for `DUEL_CARDS_NUM`, so a binder with 1 or 3 cards lets the player create or join a room, and Game starts a duel with the binder deck. In Ruby every one of these raises. The room list also shows the binder's card ids where Ruby raises inside `room_info_str`, which breaks the whole list for everyone in the channel.
- How NULL gets there: only by the operator. The schema default is 1, and `cs_update_current_deck_index(nil)` raises at `0 < nil` before it writes.

### N4 (low, CONFIRMED; operator data) Game: NULL `avatars.point` / `level` read as 0 in the duel result

- game.rs:565-566 `point(...)`: `n(a.row.point)`.
  - Ruby `win_bp`/`lose_bp` (multi_duel.rb:257-276) pass nil into `set_result`.
  - Its BP arithmetic then raises inside `finish_game`, before `destruct` and `@result = ret`. So no finish handlers run, and the duel stays in the update list.
  - Rust applies 0 and continues.
- game.rs:626-630 `opp_level`: `n(a.row.level)`.
  - Ruby game_controller.rb:194: `nil <= 20` raises. That skips EVENT_DUEL_05, the week records, the rule records, RECORD_OTHER, `send_result_to_avatar` and the reward game.
  - Rust treats the level as 0 (≤ 20) and runs the EVENT_DUEL_04 check.
- Defaults are 1500 and 1, so this needs operator-edited rows.

## (C) Residual gaps / notes

- **No high or medium findings this round.** Cross-fix interactions I checked:
  - Lobby friend-capacity live/memo state across negotiation, login and create_avatar; `events_off` versus a later create_avatar.
  - Match `av_refresh` hand-off versus `CsAchievementClearCheck`; Game `gc` versus `apply_results` on logged-out sides.
  - Quest `reward_world`/`avatar_reward` swaps in use_item and reward commands; the quest `is_get_bp: true`. The engine never reads it, and Ruby's `0` is truthy, so this is not a difference.
  - Lobby/Game/Quest listener tables against each `regist_avatar_event`.
  - Duplicated ports: `duel_deck_id` in matching.rs and game.rs, `check_connection_sec` in Match and Game, the flush tables. They agree with each other, except for the shared NULL→0 choice in N3.
- **`friend?(nil)`** (Match `cs_room_friend_check` with an avatar whose `player_id` is NULL): Ruby compares `other_id == nil`, which matches a friend link with a NULL side (such links can come from the known nil-id friend-apply path). Rust compares against 0 (matching.rs:1583). This needs both an operator-made NULL `player_id` and a crafted link; I did not count it.
- **Quest `duel_finish_handler` when `AvatarQuestInventory[@current_inv_id]` is gone mid-duel** (quest.rs:572):
  - Ruby skips `exit_game`, so `@ai.finish_ai` never runs and the AI stays in `AI.@@current_list`.
  - Rust's `after()` drops the AI tick because `duel_on` is false.
  - Whether a leftover AI on a finished duel ever sends anything is not shown. UNREACHABLE unless the inventory row is deleted during the duel.
- **Log-only differences, not counted:**
  - The `cs_get_quest_log_page_info` entry log without an avatar.
  - Quest `unbind` logging "[LogOut]".
  - The `cs_change_result_image` nil `image_no` text.
  - The exchange log `binder.id` raise.
- **Known items re-seen unchanged, not re-reported:**
  - The OrderHash stale-key `reject_empty` (UNREACHABLE).
  - Sort stability in quick-match pairing.
  - `rand(0)` in `get_cpu_room`.
  - The Ruby 2.7 FrozenError cases.

## Coverage stats

- Ruby defs in scope: **226**:
  - lobby_controller 96, match_controller 41, game_controller 17, quest_controller 50.
  - lobbyserver 3, matchserver 11, quest_server 3, gameserver 5.
  - lobby.rb, matching.rb, game.rb and quest.rb have no defs; their timer bodies were read.
- Reviewed: **226 (100 %)**.
- Not found in Rust: 11, all dead or unreachable:
  - Lobby: cs_update_deck_info, cs_request_growth_tree_info (not in the command table); tag_collect_event_set_initial_avatar_item, send_event_avatar_part (flags off).
  - Match: method_missing; cpu_radder_matching_check, cpu_radder_match_update, cpu_room_update (timers disabled); update_room, check_connection (empty).
  - Quest: update_quest_max_event_handler (never registered).
- Rust lines read in full: 5,885.
- New findings: 4, all low (operator-data or log path).
