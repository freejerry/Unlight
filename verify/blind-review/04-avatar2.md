# Blind review 04: app/server/src/model/avatar.rb lines 1800-5406

Ruby: `app/server/src/model/avatar.rb` (paths below are relative to `/home/user/Unlight`).
Rust: `server-rs/crates/unlight-server/src/` (abbreviated `rs/`).

## Scope and coverage table

211 `def`s in lines 1793-5399 (`grep -n '^\s*def '`). Grouped by area. "same" means no behaviour difference found after reading both sides; "DIFF" refers to a numbered finding.

### Cards / items / shop (1793-2660)
| Ruby def (line) | Rust | Status |
|---|---|---|
| get_slot_card 1793 | rs/db/achievement.rs:1845 | same |
| get_chara_card 1830 | achievement.rs:1881 (+add_chara_card 1933) | same |
| use_item 1852 | rs/db/live_avatar_items.rs:349/355 | DIFF #9 (edge) |
| get_treasures 2249 | achievement.rs:1716 | same |
| get_login_tower_bonus 2290 | none | dead (TOWER_LOGIN_BONUS_FLAG=false) |
| get_own_card 2299 | achievement.rs:1674 | same (see #15) |
| get_own_vanguard_card_id 2317 | achievement.rs:1630 | DIFF #15 (edge) |
| get_gem_man_id 2335 | inline achievement.rs:1667 | same (RNG source differs, unavoidable) |
| get_login_bonus 2340 | rs/services/lobby.rs:334 | same (event flags false) |
| parts_dupe_check 2360 | achievement.rs:1762 | same |
| draw_lot 2373 | live_avatar_items.rs:838 | DIFF #8 |
| copy_card 2413 | live_avatar_items.rs:292 | same (nil rarity edge, #14) |
| use_ticket 2424 | live_avatar_items.rs:269 | same |
| use_copy_tickets 2441 | live_avatar_items.rs:282 | same |
| use_coin 2453 | live_avatar_items.rs:146 | same |
| buy_item / buy_slot_card / buy_chara_card 2475/2492/2515 | live_avatar_items.rs:189 `buy` | same |
| buy_part 2533 | live_avatar_items.rs:235 | same |
| get_all_deck_num_include_payment_log 2556 | rs/db/live_avatar.rs:316 | DIFF #19 (low) |
| get_real_money_item 2567 | rs/db/live_avatar_money.rs:384 | DIFF #6 |
| real_money_item_to_item 2597 | live_avatar_money.rs:319 | same |
| real_money_deck_set_all_cards 2624 | live_avatar_money.rs:358 | same |

### Profound (1868-2250, 2668-2762, 4620-4657)
| Ruby def | Rust | Status |
|---|---|---|
| send_prf_info 1868 | rs/db/live_avatar_profound.rs:124 | same (stale-cache note #16) |
| get_check_profound_inventory_list 1917 | ProfoundInventory::get_avatar_check_list (profound.rs:1009) | same |
| get_profound_inventory_list 1922 | get_avatar_battle_list (profound.rs:1019) | same |
| is_vanished_profound 1927 | live_avatar_profound.rs:178 | same |
| get_prf_inv_num 1942 | live_avatar_profound.rs:190 | same |
| is_acquired_profound 1952 | none | dead (no caller) |
| set_new_prf_inv_notice 1959 | live_avatar_profound.rs:205 | same |
| new_profound_inventory_check 1974 | live_avatar_profound.rs:222 | same |
| get_profound_from_hash 1982 | live_avatar_profound.rs:234 | same |
| get_profound 2007 | live_avatar_profound.rs:270 | DIFF #4 (via get_friend_avatar_ids) |
| send_profound_friends 2069 | live_avatar_profound.rs:347 | DIFF #4 |
| get_friend_avatar_ids 2088 | rs/db/profound.rs:712 | DIFF #4 |
| profound_vanish_check 2102 | live_avatar_profound.rs:367 | same |
| profound_start_set_up 2124 | live_avatar_profound.rs:391 | same (NameError for missing ERROR_PRF_INV_IS_NONE reproduced) |
| profound_duel_start 2199 | live_avatar_profound.rs:454 | same (nil btl_count edge #14) |
| check_raid_btl_cnt_record 2217 | live_avatar_profound.rs:475 | same |
| profound_duel_finish 2232 | live_avatar_profound.rs:487 | same |
| new_profound_check 2668 | live_avatar_profound.rs:498 | same |
| resend_profound_inventory 2732 | live_avatar_profound.rs:559 | same |
| check_profound_reward 2745 | live_avatar_profound.rs:576 | same (ProfoundInventory internals out of scope) |
| get_profound_inventory_from_prf_id 4620 | none | dead (no caller) |
| get_profound_rank 4625 | live_avatar_profound.rs:654 | same |
| get_profound_rank_from_inv 4637 | profound.rs:1298 | same |
| get_profound_tresure 4648 | live_avatar_profound.rs:641 | same |

### Quest (2653-3800, 4758-4858, 4927-4937, 5052-5080)
| Ruby def | Rust | Status |
|---|---|---|
| resend_quest_inventory 2653 | rs/db/live_avatar_quest.rs:637 | same |
| get_quest_flag 2763 / get_quest_clear_num 2780 | live_avatar_quest.rs:515 `quest_progress` | same |
| get_quest 2798 | live_avatar_quest.rs:681 | same (#12 unreachable) |
| get_ex_quest 2875 | live_avatar_quest.rs:1284 | same |
| get_boss_quest 2904 | live_avatar_quest.rs:1308 | same |
| check_find_quest 2954 | live_avatar_quest.rs:718 | same |
| quest_pending? 2965 / quest_time_go 2979 | live_avatar_quest.rs:1371 (item effect) | same |
| update_quest_state 3020 | live_avatar_quest.rs:735 | same |
| quest_delete 3034 | live_avatar_quest.rs:940 (+present_bonus 983) | same |
| quest_start 3096 | live_avatar_quest.rs:757 | same (nil status edge #14) |
| next_land 3136 | live_avatar_quest.rs:791 | same |
| get_land_enemy 3176/3182 (duplicate def) | Quest::position_enemy live_avatar_quest.rs:296 | same |
| get_land_treasure 3188 / get_land_stage 3193 / get_treasure_bonus_level 3198 | live_avatar_quest.rs:306/311/316 | same |
| get_damage_set 3205 / set_damage_set 3210 | QuestInv::damage_set 197, set_damage_set_event 1248 | same |
| land_clear 3216 | live_avatar_quest.rs:841 | DIFF #7 |
| check_end_position? 3262 | live_avatar_quest.rs:908 | same |
| clear_quest_deck 3277 | live_avatar_quest.rs:919 | same |
| quest_all_clear 3295 | live_avatar_quest.rs:1008 (+create_clear_log 1055) | DIFF #10 (edge) |
| quest_all_out 3456 | rs/db/avatar.rs:392 (+quest_clear_log 419) | DIFF #1, #10 |
| quest_chara_all_heal 3474 / quest_chara_heal 3487 | live_avatar_quest.rs:1395 | same |
| inc_ap_max 3501 / inc_friend_max 3512 / inc_part_max 3522 | live_avatar_items.rs:455/462/469 | same |
| reset_result 3532 / reset_bp 3542 | live_avatar_items.rs:477/495 | same |
| get_bp 3551 | row.point (trivial getter) | same |
| inc_quest_clear_num 3556 | live_avatar_quest.rs:1435 (quest_skip) | same |
| inc_quest_map_clear_num 3564 | live_avatar_quest.rs:1449 | same |
| inc_event_quest_map_clear_num 3581 | live_avatar_quest.rs:1466 | same |
| quest_inprogress? 3595 / quest_dameged? 3607 / quest_progress_and_start? 3619 | inline live_avatar_quest.rs:1397/1418 | same |
| quest_flag_capaciry? 3631 | live_avatar_quest.rs:529 | same |
| quest_clear_capaciry? 3650 | live_avatar_quest.rs:523 | same |
| quest_inventory_capacity? 3689 | live_avatar_quest.rs:1278 | same |
| quest_restart 3695 | live_avatar_quest.rs:1416 | same |
| update_quest_clear_num 3711 | live_avatar_quest.rs:577 | same |
| quest_map_clear 3745 | live_avatar_quest.rs:553 | same |
| send_quest 4758 | live_avatar_quest.rs:1144 | DIFF #5 |
| floor_count_check 4927 / floor_count_up 4932 | live_avatar_quest.rs:1256/1261 | same |
| get_event_quest_flag_inventory 5052, get_event_quest_flag 5066, get_event_quest_clear_num 5071, create_event_quest_flag 5077 | rs/db/avatar.rs:582 `event_flag`; lobby.rs:330 | same |

### Duel / energy / sale / misc
| Ruby def | Rust | Status |
|---|---|---|
| reset_free_duel_count 3792 | live_avatar.rs:471 | same |
| duel_energy_use 3799 | rs/db/live_avatar_duel.rs:203 | same |
| duel_check_energy 3814 | rs/services/matching.rs:392 | same |
| combine_weapon_passive_cnt_update 3824 | rs/db/combine.rs:1248 | same |
| get_other_avatar_info_set 3855 | rs/db/social.rs:213 | same |
| get_avatar_info_set 3865 | avatar.rs:697 `info_set` + data.rs:96-110 | same (nil quest_flag edge #14) |
| get_sale_limit_rest_time 4860 | live_avatar.rs:482 | same |
| set_sale_limit 4875 | live_avatar.rs:509 | same |
| is_sale_time 4887 | live_avatar.rs:504 | same (add_time always 0 at callers) |
| can_sale_start 4898 | achievement.rs:1565 | same |
| set_favorite_chara_id 4908 | live_avatar.rs:522 | same |
| set_result_image 4916 | lobby.rs:369 | same |
| get_result_images 5083 | none | dead (empty, no caller) |
| set_one_day_sale_start_check 5087 | omitted in data.rs:95 | same (ONE_DAY_SALE_FLAG=false; only a log line lost) |
| get_rank 4600 | data.rs:313, ranking.rs:339 | DIFF #3 |
| event_point 4525, event_point_friend 4542, _achievement 4572, _item_num 4584, _item_point 4589, _prf_all_dmg 4594 | ranking.rs:349 (constant 0) | same (only PRF_ALL_DMG flag true → 0); others dead |
| init 2996 / method_missing 3001 | structural (event queue) | n/a |
| set_reward 3006 / get_reward 3015 | rs/rule/reward.rs:214 / RewardAccess | same (channel_rule unused in Ruby) |

### Achievements (3970-4523)
| Ruby def | Rust | Status |
|---|---|---|
| get_achievement_info_set 3970 | achievement.rs:1123 | same |
| achievement_inventories_list_str 3997, _state 4007, _progress 4017, _end_at 4030 | none | dead (no caller) |
| cleared_achievement_progress_update 4040 | achievement.rs:1136 | same (Achievement#progress_update out of scope) |
| get_card_level_record_check 4055 | achievement.rs:1954 | same |
| all_week_record_check 4066 | achievement.rs:1061 | same (DAILY_ACHIEVEMENT_CHECK_IDS empty, CONDITIONS flag false) |
| check_set_end_at_records 4094 | achievement.rs:1037 | same |
| week_record_check 4114 | achievement.rs:1068 | same |
| week_record_clear_check 4215 | live_avatar_duel.rs:226; inline quest_delete | same |
| is_daily_record_clear 4225 | live_avatar_quest.rs:929 | DIFF #11 (unreachable effect) |
| achievement_check 4239 | achievement.rs:799 (+clear 846) | DIFF #17 (edge) |
| check_new_achievement 4366 | achievement.rs:920 | DIFF #2 |
| check_exclusion_achievement 4426 | achievement.rs:965 | same |
| add_loop_achievement 4446 / stop_loop_achievement 4458 | inline achievement.rs:886-893 | same |
| check_set_loop_achievement 4468 | achievement.rs:989 | same |
| get_achievementB 4499 | none | dead (no caller) |
| failed_achievement 4511 | achievement.rs:1896 | same |

### Notices / apology / lobby chara script
| Ruby def | Rust | Status |
|---|---|---|
| get_apology_items 4658 | achievement.rs:1999 | DIFF #18 (edge) |
| get_notice 4677 | live_avatar.rs:573 | same |
| clear_notice 4685 | live_avatar.rs:606 (+check_pairs in lobby.rs:758) | same |
| get_notice_selectable_item 4713 | live_avatar_money.rs:463 | same |
| write_notice 4737 | achievement.rs:1575 / live_avatar_profound.rs:117 | same |
| get_profound_notice 4742 / profound_notice_clear 4750 | live_avatar.rs:633/639 | same |
| get_lobby_chara_scenario 4939 | rs/db/scenario.rs:275 | DIFF #13 (low) |
| start_lobby_chara_script 4957 / run 4972 / finish 4985 | scenario.rs:340/354/366 | same |
| get_lobby_chara_scenario_flags 4990, flag_check_lobby_chara_script 5012, flag_set_lobby_chara_script 5037 | lobby.rs:184-189 (raise) | unreachable in Ruby (controller calls `flasg` / non-existent `flag_set_lobby_chara`); Rust raises too |
| jump_lobby_chara 5002 / give_item_lobby_chara 5007 | scenario.rs:372/379 | same |

### AvatarEvent class (5099-5405)
initialize, use_energy, use_free_duel_count, update_remain_time, update_energy_max, get_exp, level_up, get_deck_exp, deck_level_up, update_gems, update_result, update_recovery_interval, update_quest_inventory_max, update_exp_pow, update_gem_pow, update_quest_find_pow, update_quest_point, vanish_part, item_get, deck_get, item_use, coin_use, part_get, slot_card_get, chara_card_get, quest_get, quest_state_update, quest_progress_update, quest_deck_state_update, quest_deleted, quest_flag_update, floor_count_update, quest_clear_num_update, quest_find_at_update, event_quest_flag_update, event_quest_clear_num_update, update_friend_max, update_part_max, get_quest_treasure, achievement_clear, add_new_achievement, delete_achievement, start_sale, update_achievement_info, drop_achievement, send_profound_info, resend_profound_inventory, resend_profound_inventory_finish, change_favorite_chara_id, update_combine_weapon_data (50 defs) → `AchEvent` / `QuestEvent` variants dispatched in rs/services/{lobby,quest,game,raid}.rs. Payload fields checked at the push sites listed above: same. `Avatar::null_info_set` 5359: dead (empty, no caller).

## Findings

### 1. `quest_all_out` processes every finished/in-progress quest; Ruby skips every second consecutive one — medium/high, CONFIRMED
Ruby avatar.rb:3456-3464:
```ruby
avatar_quest_inventories.each do |a|
  if a.status == QS_INPROGRESS|| a.status == QS_SOLVED||a.status == QS_FAILED
    a.clear_all(false)
    ...
    self.avatar_quest_inventories.delete(a)
```
`avatar_quest_inventories` returns the same cached Array object. Deleting the current element inside `each` shifts the next element into the current index, so Ruby never visits it.
Rust rs/db/avatar.rs:393-409 iterates `std::mem::take(&mut self.quests)` and handles every element.
Scenario: at Data server login, an avatar has two adjacent quest inventories with status INPROGRESS/SOLVED/FAILED (for example after a disconnect during a quest with a solved quest still held). Ruby clears only the first of each adjacent pair. The second keeps its status and avatar_id and gets no QuestClearLog row. Its deck is still reset to CDS_NONE. Rust clears both and writes two logs. DB state and the quest list sent at login differ.

### 2. `check_new_achievement` uses a list that Ruby caches for the whole process lifetime — medium, CONFIRMED
Ruby achievement.rb:78-89 (called from avatar.rb:4376):
```ruby
ret = CACHE.get("achi_new_list#{clear_id}")
unless ret
  ... if a.check_expiration&&(a.prerequisite == 0||clear_id == a.prerequisite)
  CACHE.set("achi_new_list#{clear_id}",ret)        # no TTL
```
Rust achievement.rs:924-933 re-evaluates `a.check_expiration(now)` on every call and never caches.
`CACHE.flush_all` runs only when a process starts (constants.rb:374), and the Ruby memcached entry has no expiry. So in Ruby, the set of addable records is fixed at the first call after the last process start.
Scenario: an event record has `event_start_at` in the future when the first `achievement_check` runs after a server start. In Ruby it is never handed out until some server or script restarts. Rust hands it out as soon as the start time passes. In the same way, a record whose `event_end_at` passes is still created by Ruby (as long as it was cached) and not by Rust. The list is also cached once per `clear_id`.

### 3. `get_rank` uses the Data server's in-memory point; Rust reads the DB — medium, LIKELY
Ruby avatar.rb:4602-4605: `TotalDuelRanking.get_ranking(self.id, server_type, self.point)` / `self.quest_point`, with no `refresh`. The Data server's `@avatar` is loaded once at login (data_controller.rb:228). Points change in Game/Quest processes.
Rust rs/services/data.rs:315-321 runs `SELECT point, quest_point FROM avatars` on every request.
Scenario: a player logs in, wins ranked duels (the point changes in the Game server), then opens the ranking tab (cs_request_rank_info). Ruby estimates the rank from the login-time point and echoes that point in `sc_update_rank`. Rust uses the current point. Both the packet's rank and its point differ.

### 4. Friend whose player has no avatar: Ruby continues, Rust raises — low/medium, LIKELY
Ruby avatar.rb:2094-2096 `other_avatar = other_player.current_avatar; ids << other_avatar.id`. `Player#current_avatar` (player.rb:350-358) returns `Avatar.new(...)` when the player has no avatars. So Ruby pushes `nil` and carries on. In `send_profound_friends` (2075-2081) that unsaved Avatar is truthy, and Ruby writes cache key `"get_friend_prf:"` (nil id).
Rust profound.rs:722 `ids.push(av.ok_or_else(|| nil("id"))?.id)` raises. live_avatar_profound.rs:356 skips the friend.
Scenario: a raid boss is found by player A, who has a friend link to a player B who never created an avatar. Another avatar then tries to join from the hash (`get_profound` with owner=false). Ruby proceeds (membership check, then the inventory is created). Rust aborts the request with an error. `send_profound_friends` also differs in the cache key it writes.

### 5. `send_quest` Christmas swap: Ruby reads the new quest's rarity, Rust the old one — low/medium, LIKELY
Ruby avatar.rb:4813-4846: after `ai.quest_id = QuestMap[QM_EV_XMAS2014_LAND].get_quest_id; ai.save`, later lines use `ai.quest.rarity`. Sequel 4 (`gem 'sequel','~>4.0'`) drops the cached many_to_one `quest` when its foreign key changes (autoreloading associations), so this is the swapped quest's rarity.
Rust live_avatar_quest.rs (send_quest, `for key in ["EVENT_201412_RECORD_IDS", "EVENT_201701_RECORD_IDS"] { ints(&C[key][quest.rarity...])`) uses the `quest` loaded before the swap.
Scenario: an avatar wearing part 200 (QEV_XMAS_PART_ID) sends a rarity 6+ quest. The quest is swapped to an XMAS2014 quest of rarity 1-5. Ruby runs achievement_check on records 629-631 / 1101-1105. Rust does not, because the original rarity 6+ has no key.

### 6. `get_real_money_item` has no transaction, row lock or re-check — medium (edge), CONFIRMED
Ruby avatar.rb:2573-2591 wraps everything in `PaymentLog.db.transaction`, calls `p_log.lock!; p_log.refresh`, and on `result == STATE_END` does `return` (the method returns nil and the items already collected in `ret` are not reported).
Rust live_avatar_money.rs:384-410: plain SELECT, then an UPDATE per log, with no transaction, no lock and no re-check.
Scenarios:
- An exception while handing out items (for example a bad RealMoneyItem) rolls back the payment state and all grants in Ruby. In Rust the earlier grants and the `result = END` writes stay.
- Two concurrent logins: Ruby's lock makes the second one see END and return nil. Rust can hand out the items twice.

### 7. `land_clear` with cost-allocated treasure: Rust raises or skips where Ruby does otherwise — low, CONFIRMED (data-dependent)
Ruby treasure_data.rb:96-108 (from avatar.rb:3245):
```ruby
range = cond[0].split("~", 2).map{ |n| n.to_i }
if check_condition(range, deck_cost) ... return [...]
# no match: `each` returns cost_conditions → trs = array of conditions
```
Then `get_treasures(trs[0], trs[2], trs[1])` matches no genre and returns 0, and `get_quest_treasure_event(*trs)` sends the condition arrays.
Rust live_avatar_quest.rs:871-874 `bail!("land_clear: no treasure allocation matched the deck cost")`. Also:
- An `allocation_id` entry without `~` ("5:10"): Ruby `range[1]` is nil, so `value <= nil` raises. Rust treats hi=0 as `lo < cost` (live_avatar_quest.rs:897-898).
- An entry that does not match the regex: Ruby `nil[0]` raises. Rust `continue`s.
- Rust also `refresh`es before reading `floor_count` (live_avatar_quest.rs:861-862). Ruby reads the in-memory value.

### 8. `draw_lot` has a test-only RNG override gated by env var — low, CONFIRMED
rs/db/live_avatar_items.rs:826-850, 860-861: with `UNLIGHT_HALLS_MUTATION_PLAYER` set, that player's first draw of each tier uses a seeded `RubyRandom` (seeds 7/3/0) instead of the process RNG. Ruby has nothing like this. Production is unaffected unless the variable is set, but it is product code that departs from Ruby.

### 9. `use_item` with a missing `avatar_item` row writes before failing — low, CONFIRMED
Ruby item_inventory.rb:61 `self.avatar_item.duration` raises NoMethodError before any write.
Rust live_avatar_items.rs:377-411 joins with LEFT JOIN (item_no NULL → 0). `inventory_use` writes `state=USED, use_at` and `updated_at`, then the state is restored and the call bails. The net row differs (`use_at`, `updated_at`). An item whose `item_no` has no effect raises in both: Ruby through `false > 0` in the controller, Rust through `bail!`.

### 10. Quest clear logs: deck lookup and card count differ from `QuestClearLog.create_log` — low, CONFIRMED (edge)
Ruby quest_clear_log.rb:74-91: `i.avatar.chara_card_decks[d_i]`. A nil `deck_index` raises TypeError, a negative one wraps, and `num = chara_card_decks[aqi.deck_index].cards.size` raises when the deck is missing. `cards` drops inventories whose CharaCard is missing.
Rust:
- avatar.rs:421 `q.deck_index.unwrap_or(1).max(0)`: nil becomes deck 1, a negative index becomes the binder, and a missing deck writes 0/0/0 without raising.
- live_avatar_quest.rs:1058-1072: `num = ids.len()` counts raw inventories (no chara_cards join), so `CLEAR_LOG_VALUE[num]` and `quest_point` can differ when a deck holds an inventory with a deleted card.

### 11. `is_daily_record_clear` mutates a constant in Ruby — low, UNREACHABLE effect
Ruby avatar.rb:4226 `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat(WEEK_QUEST_ACHIEVEMENT_CHECK_IDS)` appends 7 ids to the constant on every call. That would change `week_record_check`'s chain (`next_idx` would run into quest ids). But `is_daily_record_clear` is only reached in the Game (game_controller.rb:210) and Quest (quest_delete) processes, and `all_week_record_check` runs only in the Lobby process. So the only effect is unbounded memory growth. Rust does not mutate anything.

### 12. `set_find_time` with a negative timer — UNREACHABLE
Ruby `QFT_SET[time]` wraps negative indices. Rust `qft.get(timer as usize)` falls back to `qft[10]` (live_avatar_quest.rs:707-708, 1298-1299). `cs_get_quest` find_time is `:int, 4` (unsigned) and item timers are non-negative constants, so a negative timer cannot occur.

### 13. Lobby chara scenario: sort stability on equal priority — low, LIKELY
Ruby avatar.rb:4952 `ret.sort!{|a, b| b.priority <=> a.priority }` (unstable qsort), then `.first`. Rust scenario.rs:325 `sort_by` (stable). With two or more scenarios of equal priority for the favourite chara, the dialogue chosen can differ.

### 14. nil-column edge cases where Rust substitutes 0 — low, CONFIRMED (needs NULL data)
- quest_start / next_land: Ruby `chara_card_decks[i].status == CDS_NONE` with NULL status gives ERROR_DECK_IS_ALREADY_QUESTED. Rust `deck_at` maps NULL to 0 (live_avatar_quest.rs:612), so the quest starts.
- get_avatar_info_set: `quest_flag` and `quest_clear_num` have no `||0` in Ruby (3936-3937); Rust sends 0 (avatar.rs:860-861).
- profound_duel_start: `inv.btl_count <= 0` with nil raises in Ruby; Rust treats it as 0 (live_avatar_profound.rs:462).
- copy_card: `c.rarity < 6` with nil raises in Ruby; Rust treats it as 0 (live_avatar_items.rs:307).
- get_quest_find_pow: nil `quest_find_pow` raises in Ruby; Rust uses 1.
- update_quest_state: nil `inv.status` raises in Ruby; Rust uses 0.

### 15. `get_own_vanguard_card_id`: NULL card position — low, CONFIRMED (edge)
Ruby chara_card_deck.rb:73-79 calls `a.positon = 2` (typo) on a NULL position, which raises NoMethodError. Equal positions also sort unstably. Rust achievement.rs:1647-1650 uses `ORDER BY i.position, i.id` (NULL first, then id), so it never raises and the TG_OWN_CARD reward chara can differ.

### 16. Stale association caches in Ruby, fresh reads in Rust — low, LIKELY
`send_prf_info(inv, false)` (avatar.rb:1874 `chara_card_decks[inv.deck_idx]`) and `resend_quest_inventory` (2654 `avatar_quest_inventories`) use Sequel's cached associations. Rust `deck_at` / `resend_quest_inventory` always re-query. The output differs only if the association was loaded before another object changed the rows without a `refresh`.

### 17. `achievement_check` edge differences — low, CONFIRMED (edge)
- Notice format when the avatar has no `@event`: Ruby `"#{i[0]}_#{i[1]}_#{i[2]}_#{i[3]}"` turns nil into "". Rust achievement.rs:860 writes 0 for nil in positions 0-2.
- A START inventory whose `achievements` row is missing, with `no == false`: Ruby raises at `ai.achievement.cond_check`. Rust skips it (achievement.rs:818-820) and leaves it out of the update lists.

### 18. `get_apology_items` malformed body — low, CONFIRMED (edge)
Ruby avatar_apology.rb:75-87:
- An entry without `_` gives `item_str = nil` and `nil.split` raises.
- A NULL body raises.
- A non-numeric date makes `Time.new` raise.

Rust achievement.rs:2012-2023 produces empty item lists, defaults the date parts to 1, and still writes an apology notice and clears the body.

### 19. `decks_num` refreshes in Rust only — low, LIKELY
Ruby avatar.rb:613 `self.chara_card_decks.size` (no refresh, cached), used by `get_all_deck_num_include_payment_log`. Rust live_avatar.rs:310-312 refreshes first. `cs_deck_max_check` can see a different count if decks were added without an intervening refresh.

## Coverage stats
- defs in scope: 211
- reviewed (mapped and compared): 211 (100%)
- dead or unreachable in Ruby with no Rust port needed (13): get_login_tower_bonus, is_acquired_profound, get_profound_inventory_from_prf_id, get_achievementB, achievement_inventories_list_str / _state / _progress / _end_at (4), get_result_images, Avatar::null_info_set, flag_check_lobby_chara_script, flag_set_lobby_chara_script, get_lobby_chara_scenario_flags (the last three crash in the Ruby controller first; Rust raises equivalently)
- structural (2): init, method_missing
- NOT FOUND and reachable: 0
- Out of scope (internals of other models; only the call semantics were checked): ProfoundInventory#get_reward / set_btl_result_notice, Achievement#cond_check / get_progress / progress_update, QuestMap#get_quest_id, RareCardLot::draw_lot, Shop.buy_article, AvatarItem effect bodies.
