# Round 38 / B: non-duel service handlers, side effects before a raise

Scope: the `cs_*` handlers and their event handlers in Auth, Lobby, Data, Chat, GlobalChat, Match (non-duel), RaidChat, RaidData, RaidRank, and the non-duel commands of Game, Quest and Raid, plus the avatar/model methods they call. Ruby is `app/server/src`. Rust is `server-rs/crates/unlight-server/src/services/*.rs` and `db/*.rs`, at tree `rb` = bbea24e. Known findings from earlier rounds are not repeated: H/M list, R36 R1/R2/N1-N3, R37-1..4, M10, M12.

## How Ruby dispatches

- `ULServer#do_command` (protocol/ulserver.rb:79-98) rescues `StandardError` around `@func_list[cmd[0]].call(cmd[1])`. A raise keeps everything done before it: frames already given to `send_data`, DB writes, memcached sets, and changes to in-memory objects. It drops the rest of the handler and logs a `fatal`. The connection stays open.
- `login` runs `regist_connection`, then `login_cert`, then `do_login`. A raise in `do_login` leaves the connection registered.
- Avatar events (`@event.xxx_event`) go to the controller listener as they fire, so their frames go out before anything the handler sends later.

## How Rust dispatches

- `net.rs:933` `dispatch` maps a handler `Err` (or a caught panic) to the same rescue and log. `Uncaught` (a ScriptError) leaves the reactor.
- Per-service `after_error` re-syncs the cached avatar.
- Rust queues avatar events in `av.ach.events`. Each service sends them through `flush`/`reply` before its next frame. Lobby (`lobby.rs:779-786`), Quest (`quest.rs:1226-1233`), RaidData (`raid_data.rs:367-369`), Raid (`raid.rs:1374-1377`) and Match (`matching.rs:1921-1924`) also flush on error.

## (A) Raising sites checked

| # | Ruby site | Rust site | Verdict |
|---|---|---|---|
| 1 | lobby_controller.rb:39-52 `cs_update_card_inventory_info`: `CACHE.set`, update, `sc_error_no`, then `@avatar.player_id` on nil at `CACHE.delete` | lobby.rs:643-658 | same: bails before any side effect when there is no avatar; the flag stays set after a raise in update |
| 2 | lobby_controller.rb:55-69 `cs_update_slot_card_inventory_info` (fail packet args after the update) | lobby.rs:660-687 | same; `update_slot_card_deck` fires no events, so the unflushed send is fine |
| 3 | lobby_controller.rb:86-101 `cs_create_avatar`: invite, regist, `rookie_present`, `regist_avatar_event`, success, info, week check, feed | lobby.rs:810-890 | same order; a rookie_present raise leaves the avatar without events (modelled) |
| 4 | lobby_controller.rb:115-118 `cs_delete_deck` (`delete_deck`, then `update_current_deck_index(1)`) | lobby.rs:940-945 | same |
| 5 | lobby_controller.rb:121-126 `cs_update_current_deck_index`: pack nil `current_deck` after the save | lobby.rs:946-951 | same |
| 6 | avatar.rb:1136-1143 `update_deck_name`: in-memory name set, then `save_changes` raises | live_avatar.rs:445-468 | same (cached name changed before the literal check) |
| 7 | lobby_controller.rb:173-182 `cs_avatar_use_item`: `e > 0` on false; `ItemInventory[inv_id].avatar_item_id` on nil | lobby.rs:1037-1053 | same |
| 8 | item_inventory.rb:56-76 `use`: `avatar_item.duration` raises before the state write; an effect raise leaves state USED | live_avatar_items.rs:399-432, 441-520 | same |
| 9 | lobby_controller.rb:272-284 `cs_draw_lot`: `ret[1].id` in the log line, then `LotLog`, then pack nil | lobby.rs:1063-1086 | same order |
| 10 | lobby_controller.rb:225-237 `cs_block_apply`: `false[0]` with no avatar; pack nil id after the DB write | lobby.rs:631-642 | same |
| 11 | lobby_controller.rb:212-222, 240-264 friend apply/confirm/delete with a nil id | lobby.rs:607-658 | same |
| 12 | lobby_controller.rb:340-349 `cs_part_drop` → `cs_set_avatar_part`, `part_drop` with the stale inv | lobby.rs:1116-1123, live_avatar_parts.rs:368-392 | same |
| 13 | avatar.rb:822-873 `equip_part`: `rindex("_p")+2` raises after earlier `p.unequip` writes; nil `avatar_part` on a body swap | live_avatar_parts.rs:312-366 | same order (Rust skips `i` itself in the loop; it is unequipped, so there is no effect) |
| 14 | avatar.rb:4685-4711 `clear_notice`: `Hash[]` odd args before any write; `nc.split` | lobby.rs:957-960 + live_avatar.rs:841-866 | same |
| 15 | avatar.rb:4713-4735 `get_notice_selectable_item`: `clear_body` write, then `Achievement[a_id]` nil raise after earlier `get_treasures` | live_avatar_money.rs:560-608 | same |
| 16 | lobby_controller.rb:388-411 `cs_event_serial_code`: item given, then `es.extra_id > 0` | lobby.rs:156-182 | same |
| 17 | lobby_controller.rb:497-534 `cs_infection_collabo_serial_code`: presents, success, then undefined `s` | lobby.rs:1095-1110 | same |
| 18 | lobby_controller.rb:543-596 `clamps_appear?` / `cs_clamps_click` (name lookup before each `get_treasures`; flag set per item) | live_avatar_money.rs:536-549 | same |
| 19 | lobby_controller.rb:878-917 `do_login`: `login_at < st` on nil after `regist_avatar_event`; bonus, week checks; log-line read order | lobby.rs:296-368 | same |
| 20 | data_controller.rb:24-35 `cs_request_other_avatar_info`: `CACHE.set` before the pack raise | data.rs:300-321 | same |
| 21 | data_controller.rb:225-249 `do_login`: events of `get_apology_items` / `get_avatar_info_set` sent as fired, then a raise | data.rs:100-152 | **DIFF, finding 2** |
| 22 | data_controller.rb:15-22 `cs_create_avatar_success` on nil `@player` | data.rs:280-291 | raise vs no-op; nothing is observable (only a log line) |
| 23 | data_controller.rb:150-164 `cs_get_profound` | data.rs:198-215, 452-460 | same (flush on error) |
| 24 | chat_controller.rb:18-60 `cs_message*`: Hash member raises mid-loop on channel 4; nil channel | chat.rs:307-389 | same (frames already sent to earlier members stay) |
| 25 | chat_controller.rb:94-101 `do_login`: `avatars[0].name` / `force_encoding` nil after `regist_connection` | chat.rs:285-292 | same |
| 26 | global_chat_controller.rb:89-200 `sending_help_list` / `sending_init`: cache deletes before the `member_limit/10` raise; `slice` nil sets the list to nil before `.size`; nil recipient player mid-loop; `index(...)+1` | global_chat.rs:300-480 | same order (M12 is known) |
| 27 | global_chat_controller.rb:202-237 auto profound timers (flag off) | global_chat.rs:200-262 | same, dead in the shipped locale |
| 28 | raid_chat_controller.rb:10-21 `cs_set_comment`: save raises before the read and send | raid_chat.rs:226-240 | same |
| 29 | raid_chat/raid_data `cs_update_boss_hp`: `param_view_start_damage`, the `get_now_damage` cache set before the loop, `force_encoding` nil, `prf.state` on nil, pack nil | raid_chat.rs:45-91, profound.rs:1901-1935 | same order; `name_view` is always true for every sent log, so `state_update` is always false |
| 30 | raid_data_controller.rb:13-26 `cs_avatar_use_item` (`@reward` is nil here) | raid_data.rs:134-148 | same |
| 31 | raid_data_controller.rb:88-93 `cs_update_current_deck_index` (pack nil after the update; nil index raises at `0 < nil` first) | raid_data.rs:188-195 | same |
| 32 | raid_data_controller.rb:146-178 `cs_request_profound_hash` | raid_data.rs:209-235 | same |
| 33 | raid_data/raid_rank `cs_request_ranking_list`, `cs_request_rank_info` | raid_data.rs:236-244, 327-332 | same |
| 34 | raid_data/raid_chat/raid_rank `pushout` (`player.logout(true)` raise skips `regist_connection`) | raid_data.rs:302-316, raid_chat.rs:181-197 | same |
| 35 | raid_controller.rb:31-97 `cs_boss_duel_start`: `@prf_inv`/`@boss_name` set before the `get_start_boss_damage` raise; `@duel` before `sc_determine_session`; `profound_duel_start` after `three_to_three_duel`; `send_score` | raid.rs:754-874 | same |
| 36 | profound_log.rb:73-88 `get_start_boss_damage` (`dmg[chara_no] +=` with nil / out of range) | profound.rs:1853-1874 | same |
| 37 | quest_controller.rb:111-217 `cs_quest_next_land`: `chara_card_decks[di].cards` after the `next_land` writes; `get_treasure_bonus_level` | quest.rs:268-344 | same; Rust bails on a nil quest where Ruby's getter returns 0, but `next_land` already returned an error for a nil quest, so this cannot happen |
| 38 | quest_controller.rb:145-200 duel start order (`MultiDuel.new` before `do_determine_session`; the `parent_id` nil raise after `@duel` is set) | quest.rs:376-502 | same |
| 39 | quest_controller.rb:44-55 / duel_controller.rb:121-131 `cs_avatar_use_item` with a reward | quest.rs:812-872, game.rs:1332-1370 | **DIFF, finding 1** |
| 40 | quest_controller.rb:23-31 `cs_get_quest` (`ret > 0`) | quest.rs:1123-1140 | same |
| 41 | duel_controller.rb:89-119 `cs_result_*` (update, event, update; a nil `@reward` after the finish handler) | quest.rs:887-913 | same |
| 42 | match_controller.rb:107-151 `cs_add_quickmatch_list`: `RADDER_DUEL_AP[nil]` raises after the penalty and deck checks; `rand` inside the hash literal | matching.rs:997-1048 | same |
| 43 | match_controller.rb:843-857 `cs_achievement_clear_check` (`sc_add_notice` undefined) and `cs_room_friend_check` (host before guest) | matching.rs:1918-1931, 1739-1765 | same |
| 44 | match_controller.rb:896-938 `do_login` / `do_logout` | matching.rs:1585-1613, 1983-2040 | see gap C2 |
| 45 | authserver.rb:36-101 `auth_start` / `auth_get_matcher`: `auth_on` write before the nil `verifier.hex` raise; ivars kept | auth.rs:123-171, 280-305 | same (the H7 nil verifier now raises at the Ruby position) |
| 46 | authserver.rb:173-193 `cert` / `pushout` (`auth_cert` sent and `login` written before a pushout raise; `regist_connection` skipped) | auth.rs:174-230 | same |

## (B) Findings

### 1. Reward dice items (Lucky Clover, White Heath, cookies): `sc_use_item` goes out before the reward frames the item caused (medium, CONFIRMED)

**Ruby.** avatar.rb:1852-1864 `use_item` runs:

```ruby
ret = it.use(self,quest_map_no)
@event.item_use_event(it.id) if @event && ret==0
```

`it.use` reaches avatar_item.rb:612-636 `reward_dice_reroll` / `reward_dice_amend`. These call `@owner.get_reward.reroll_event` / `amend_event`. Then rule/reward.rb:272-301 (`reroll`/`amend`) calls `update`, which is `event_resume`. The Reward leaves ExitPhase and re-runs BottomDiceNumPhase and HighLowPhase. The reward listeners send those phase frames while `it.use` is still running. `sc_use_item` (the item_use_event listener in Quest and Game) and any `EVENT_USE_ITEM_RECORD_ID` achievement frames come after them. Then the controller's `@reward.update` runs.

**Rust.** `db/live_avatar_items.rs:467-479` runs the reroll/amend through `WorldReward`, so the engine queues the phase frames in `ctrl.out`. Line 505 then pushes `AchEvent::ItemUse` into `av.ach.events`. The frames go out later:

- Quest (`services/quest.rs:836-850`): `self.pump(conn, ctx)`. Its loop at quest.rs:565-568 calls `Self::flush(ctx, av)` before encoding each queued frame, so `sc_use_item` (plus achievement frames) goes out before the first reroll frame.
- Game (`services/game.rs:1339-1367`): `self.pump(st, d)`. Each frame goes through `send_to` (game.rs:259-266), which first sends `event_msgs(s)`, the avatar's pending events. The order is the same: `sc_use_item` first.

**Trigger.** Normal play. In a quest land bonus or a duel reward game, the player loses the high/low and the reward waits in ExitPhase with `lose` true. The player uses item_no 3 (reroll) or an amend item within range.

- Ruby: [bottom-dice / high-low phase frames] [`sc_use_item`] [achievement frames, if any].
- Rust: [`sc_use_item`] [achievement frames] [bottom-dice / high-low phase frames].

**Observable.** The same frames reach the client in a different order. No DB difference.

### 2. Data `do_login` drops achievement frames that fired before a raise (low, CONFIRMED)

**Ruby.** data_controller.rb:225-243 calls `regist_avatar_event` before `@avatar.get_apology_items` and `sc_avatar_info(*@avatar.get_avatar_info_set)`. Every `achievement_clear` / `add_new_achievement` / `delete_achievement` / `update_achievement_info` event is sent by its listener as it fires. Examples:

- `get_apology_items` → `get_treasures` → `get_chara_card` → `achievement_check`, at avatar.rb:1842 and :4274.
- The card check inside `get_avatar_info_set`.

If a later statement raises, the frames already sent stay with the client.

**Rust.** `services/data.rs:122-140` runs these on a local `ach = Achievements::new(...)` and sends its queue only at line 129 (`Self::send_achievement_events`) and line 137. Each step propagates its error with `?` before that send:

- `ach.get_apology_items().await?` (line 124)
- `AvatarState::load(..)?` and `lv.refresh().await?` (lines 126-128)
- `ach.achievement_check(..).await?` (line 136)

The local `ach` is then dropped with its queued events. `DataServer` has no `after_error`, and `handle` (data.rs:261) returns the error without draining anything.

**Trigger.** Login to the Data server with an `avatar_apologies` body whose first item gives a chara card that completes a card achievement, and whose next item is malformed. For example, `"2020-01-01_1/5/1+1/5"`: the second entry has no count, so `num` is nil, and `nil.times` raises in `get_treasures`. The same happens if `write_notice` raises after the items.

- Ruby sends `sc_achievement_clear` (and `sc_update_achievement_info`) before the raise.
- Rust sends neither. The DB writes are the same in both (card rows, record progress).

Reachable only with operator-written apology data, or with a raise inside the achievement check.

## (C) Residual gaps and notes

- **C1.** I did not re-derive the internals of `combine`, `exchange`, `buy` (Shop), `draw_lot`, `copy_card`, the profound model methods (`profound_duel_finish`, `check_profound_reward`, `send_profound_friends`, `new_profound_check`), or `regist`. For these I checked only the controller-level order of the call against the packets around it. Earlier rounds compared them line by line.
- **C2 (low, likely unreachable).** In Match `do_login`, when no `channels` row matches this host and port, `server_channel` is nil. Ruby has already put the connection in `@@online_list` (via `regist_connection`) before `server_channel.rule` raises. Rust bails at matching.rs:1589, before `st.conns.insert(player.id, ctx.id)` (line 1593). Rust therefore lacks the entry that Ruby's `online_list[...]` lookups (opponent, `update_count`) would find. Without a channel no room can exist, so I found no command that observes it. This is a server misconfiguration case.
- **C3.** In the Game `cs_avatar_use_item` error path (`e > 0`), Rust sends `sc_error_no` via `send_to` (game.rs:1355) before pumping any frames from the trailing `@reward.update`. Ruby sends the `update` frames first. `update` (`event_resume`) emits frames only if the reward state changed, which an unsuccessful item does not do, so I found no input that shows it.
- **C4.** Not reviewed this round: Watch `cs_watch_start` and Game `cs_match_start`, which belong to the duel-start scope; lobby chara scenarios, which are dead because the table is empty; and GlobalChat auto-profound timers, which are dead because the flag is off.
- **C5.** RNG streams: Rust reseeds the kernel RNG per command and gives duels their own RNG, so draw-count equality across `DialogueWeight` and the duel shuffle cannot be compared stream-for-stream. Not reported as a new difference.

## Coverage

- Handlers and model methods in scope checked for raise order: 46 sites (table A), across all 12 named controllers plus the item, notice, part, deck and profound model paths they call.
- New findings: 2 (1 medium, 1 low). Residual notes: 5 (C2 and C3 are possible differences I could not trigger).
