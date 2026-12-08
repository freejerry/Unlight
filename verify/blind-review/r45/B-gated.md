# Round 45 B: rarely run branches gated by config, dates or special ids

**Tree.** 958e7bd, exported read-only to r45/src. Ruby is app/server/src. The live locale file is `constants/locale_constants.rb_sb`: `unlight.rb:26` requires `constants/locale_constants`, and `locale_constants.rb` is gitignored and copied from `_sb`.

**Blindness.** I followed the rules: no tests/, fixtures, tools/compare, tools/legacy, *.md or commit messages. I ignored parity claims in Rust comments.

**Ruby checks** (2.7.8):
- `srand(1); rand(1)` does not advance the generator. Neither do `[].sample`, `[1].sample` or `[1].shuffle`. The next `rand(100)` is 37 in every case. So skipping `rand(RADDER_CPU_CREATE_RAND = 1)` in `cpu_radder_matching_start` and the short-circuited `RADDER_CPU_POP_ENABLE && rand(..)` costs nothing.

## Flag values: Ruby against Rust

| Constant | Ruby value (file) | Rust | Same? |
|---|---|---|---|
| THIS_SERVER / USE_DB_TYPE | SERVER_SB=0 only (constants.rb:15-20). No other platform exists in this tree. | SB only | yes |
| BOT_SESSION | false (constants.rb:11) | not ported (always the session key) | yes |
| WATCH_MODE_ON | true | game.rs:72, watch.rs:55 true | yes |
| RADDER_CPU_POP_ENABLE | false; CPU_POP_TABLE is all false | timers omitted | yes (no rand consumed) |
| DUEL_IP_CHECK | false | omitted (`pa.last_ip` is never read) | yes |
| DUEL_RADDER_MATCH_COST | **true** | always cost / RADDER_DECK_COST_LIMEN | yes |
| DUEL_PENALTY | DUEL_PENALTY_TYPE_ABORT=1 | matching.rs:74 = 1 | yes |
| SERVER_USER_LIMIT | 0 | constants.rs:28 = 0, CLI default | yes |
| OLD_LOT | false | LOT_REALITY is the false branch | yes |
| COMEBACK_EVENT / RANDOM_SALE_FLAG | false / false | player.rs:43/50 false. The branch bodies are ported too. | yes |
| ROOKIE_PRESENT_FLAG | **true** | read from regist_constants.json | yes |
| CHARA_VOTE_EVENT | false | omitted (achievement.rs:2529, reward.rs:471) | yes |
| EVENT_LOGIN_BONUS_FLAG / PLUS_ / TOWER_LOGIN_BONUS_FLAG | false / false / false | omitted | yes |
| QUEST_EVENT_FLAG | true; its only use is commented out (`#if QUEST_EVENT_FLAG`) | create_event_quest_flag is unconditional | yes |
| ONE_DAY_SALE_FLAG | false | omitted | yes (the Ruby log line only reads `self.player`) |
| HIGH_LOW_EVENT_REWARD_ENABLE | false | omitted | yes |
| PRF_AUTO_CREATE_EVENT_FLAG | false | global_chat.rs:36 false; the admin script is a no-op | yes |
| CONDITIONS_DAILY_ACHIEVEMENT_FLAG | false; DAILY_ACHIEVEMENT_CHECK_IDS is `[]` | omitted. `week_record_check([] ,..)` is a no-op in Ruby. | yes |
| DB_CONNECT_CHECK | false | timers omitted | yes |
| TAG_COLLECT_EVENT_ON / XMAS_EVENT_ON | false | omitted (lobby.rs:361, regist.rs:274) | yes |
| TOTAL_EVENT_RANKING_TYPE_* | only PRF_ALL_DMG is true | `start_up_total_event`; `event_point` = 0 | yes |
| LOGIN_BONUS_OFFSET_TIME | 0 | achievement.rs:55 = 0 | yes |
| EVENT_201412_CHECK_INTARVAL / RATE | 1740 / 10 | live_avatar_money.rs:21-22 | yes |
| RANDOM_SALE_PROBABILITY / TIME / SALE_TYPE_TEN | 14 / 7200 / 1 | player.rs:51-53 | yes |
| BATTLE_TIMEOUT_TURN | 18 | duel.rs:15 | yes |
| PRF_BOSS_NAME_VIEW_START_HP_VAL | 2; Integer `/` then `.ceil` is a no-op | `div_euclid(2)` | yes |

## (A) Branches traced

| Ruby site | Gate | Rust site | Verdict |
|---|---|---|---|
| lobby_controller.rb:883-885 tag_collect / send_event_avatar_part | TAG_COLLECT_EVENT_ON, XMAS_EVENT_ON (both false) | lobby.rs:361 omitted | same |
| lobby_controller.rb:887-888 `cleared_achievement_progress_update if login_at < Time.local(2012,12,20,15)` | date | lobby.rs:363-367; a nil login_at raises on both sides | same (clock handled by the other reviewer) |
| lobby_controller.rb:890 create_event_quest_flag (TUTORIAL, EVENT, CHARA_VOTE in that order) | QUEST_EVENT_FLAG (commented out) | lobby.rs:369-371 | same |
| lobby_controller.rb:957-975 event_start_item_send (`login_at < 2006-09-14`), PLUS_EVENT inner branch | date / flag | lobby.rs:374-379 | same |
| lobby_controller.rb:897 tower bonus; avatar.rb:2340-2357 get_login_bonus (EVENT_ / PLUS_EVENT_LOGIN_BONUS_FLAG) | flags | lobby.rs:383-387: one `LOGIN_BONUS_ITEM.sample` | same (H4 table fix assumed) |
| lobby_controller.rb:546-556 clamps_appear? / avatar.rb:128-145 get_num_of_retries | EVENT_201412_* (reachable by command at any date) | live_avatar_money.rs:510-534 | same. Ruby's Float division `.to_i` against Rust's ms/1,740,000 cannot round differently across a multiple. |
| lobby_controller.rb:560-600 cs_clamps_click (present_has_received, CLAMPS_CLICK_PRESENT) | ivar | live_avatar_money.rs:536-550 and present_name | same |
| player.rb:169-212 login: comeback + random sale | COMEBACK_EVENT, RANDOM_SALE_FLAG | player.rs:513-590 | same while both are false. With either flag on, Rust only looks up the avatar inside the flag branch; Ruby's `current_avatar` lookup is a read with no effect. |
| player.rb:556-563 comebacked? | COMEBACK_EVENT | player.rs:452-461 | same |
| avatar.rb:291-323 rookie_present | ROOKIE_PRESENT_FLAG=true | regist.rs:280-322. `CharaCard[nil]` is a no-op in Ruby (get_chara_card returns false), and Rust skips a missing id. | same |
| avatar.rb:278, 281 TAG_COLLECT / set_one_day_sale_start_check in regist | flags | regist.rs:274 | same |
| data_controller.rb:121-126 RANK_TYPE_TV list while `now < Time.gm(2014,4,28)` | date (always past) | data.rs:411-418 | same |
| avatar.rb:4611-4613 get_rank TV → {0,0,0}; TE → event_point (0) | flag | ranking.rs:383-390 | same |
| total_event_ranking.rb:87-100, 177-187 start_up_prf_all_dmg (`created_at > 2116`, sum may be nil) | flags + date | ranking_update.rs:389-410 | same (a nil sum raises at update_ranking on both sides) |
| avatar.rb:4524-4537 event_point | flags | ranking.rs:384 | same |
| reward.rb:335-357 candidate_cards CHARA_VOTE_EVENT 4th slot; 456-463 HIGH_LOW_EVENT_REWARD_ENABLE | flags | reward.rs:471 | same |
| game_controller.rb:218-225 set_tag_item_id | HIGH_LOW_EVENT_REWARD_ENABLE | omitted | same |
| game_controller.rb:186-205 EVENT_DUEL_04/05, LOW_AVATAR_DUEL_RECORD_LV | special ids / level 20 | game.rs (constants at :79-81) | same (reviewed in earlier rounds) |
| quest_controller.rb:591, 635; raid_controller.rb:595 failed_achievement(EVENT_DUEL_05) | level > 20 | quest.rs:755 (one shared site for both paths), raid.rs:953 | same |
| quest_controller.rb:156-162 infinite tower power ups | quest_map_id == 991 | quest.rs:423-426 (`div_euclid`; floor_count ≥ 1) | same |
| avatar.rb:3231-3252 land_clear tower floor rewards 71..11 | map 991 + floor | live_avatar_quest.rs:1089-1092 | same |
| avatar.rb:4789-4842 send_quest: 99991-99996, QE_CHRISTMAS2014, QEV_XMAS replacement, QUEST_EVENT_QUEST_LIST, PRESENT_2014 (`== 0`), 201412/201701 (`0 or nil`) | special ids | live_avatar_quest.rs:1480-1515. Rarity is re-read after the replacement, as Sequel's FK change would. | same (C31-1 / F2 already known) |
| avatar.rb:3304-3452 quest_all_clear: ROOKIE, EVENT_QUEST_01..35, GODDESS 01..03, ranges 20568.., 1408 (flag false), CHARA_VOTE | special ids | live_avatar_quest.rs:476-481, 1288-1332 | same. I checked mechanically: all 39 `X[0]`/`X[1]` pairs refer to the same constant; the order is kept. |
| achievement.rb:1674-1735 get_record_clear_quest_no / prf_no / part (first match wins) | special ids | dumped tables | same |
| avatar.rb:1575-1587 EVENT_DUEL_01, [356,361], EVENT_CPU_DUEL_01 | result | live_avatar_duel.rs:223-252 | same |
| avatar.rb:1748-1756 EVENT_GET_PART_01..03 | part id | achievement.rs:61, 2496 | same |
| avatar.rb:1780-1788 get_item: CHARA_VOTE (false); EVENT_ITEM_FULL_CHECK even when the item does not exist | item id | achievement.rs:2529-2532 | same |
| avatar.rb:1862 EVENT_USE_ITEM_RECORD_ID when ret==0 | item id | live_avatar_items.rs:508-520 | same |
| avatar.rb:4068-4090 all_week_record_check | CONDITIONS_DAILY flag | achievement.rs:1612-1616 | same |
| achievement.rb:221-233 get_end_at (DAY, HOUR = val*60 s, `split(":")` extra fields) | Achievement.set_end_type data | achievement.rs:524-538 (`splitn(2)` + to_i gives the same val) | same |
| achievement.rb:262-275 check_expiration (strict > on both ends, one clock read) | event window | achievement.rs:541-552 | same |
| match_controller.rb:96-100, 178-184 cost against level | DUEL_RADDER_MATCH_COST=true | matching.rs:1049-1050, 1415 | same |
| match_controller.rb:195-202 ip_check / admin override (`pa.role` only if needed) | DUEL_IP_CHECK, ROLE_ADMIN | matching.rs:1437 (short-circuit kept) | same |
| match_controller.rb:213-216, 286-327, 509-546 CPU quick match (cpu_matching_type != 0, COST conditions, rand(1)) | channels.cpu_matching_type (DB config) | matching.rs:1454, 1503-1601 | same (rand(1) consumes nothing) |
| match_controller.rb:330-339 radder_match_update (`cpu_matching_type? == 0`, nil ≠ 0) | DB config | matching.rs:1390-1400 | same |
| match_controller.rb:449-455 cs_create_room penalty | DUEL_PENALTY=ABORT | matching.rs:1083 | same |
| match_controller.rb:898-901 CRULE_EVENT channel non-admin logout | channels.rule == 10 | matching.rs:1618-1622 | same |
| match_controller.rb:405-410, 606-615 EVENT_DUEL_3VS3 / FRIEND+rule records | rule / option | matching.rs | same (reviewed in earlier rounds) |
| game_controller.rb:330-380 do_logout DUEL_PENALTY_TYPE_ABORT / AI | channels.penalty_type (DB config, both live) | game.rs:1195-1300 | same |
| matching.rb:55-62 CPU_SPAWN hourly timer → cpu_room_update (CPU_POP_TABLE all false) | constant | omitted | same (Ruby only reads the channel; a nil `order` makes it log a rescued TypeError every minute, log only) |
| global_chat.rb:73-90, global_chat_controller.rb:210-245 auto profound | PRF_AUTO_CREATE_EVENT_FLAG | global_chat.rs:129 | same |
| script/create_event_profound.rb | same flag | unlight-admin no-op | same |
| watch_controller.rb:1296-1302 all_duel_update | WATCH_MODE_ON | watch.rs:1478 | same |
| game_controller.rb:96 WatchDuel creation | WATCH_MODE_ON && watch_mode==1 | game.rs:1074 | same |
| duel_controller.rb:134-162 cs_debug_code (codes 0-4, admin only) | ROLE_ADMIN | duel_ctrl.rs:586-651; game.rs:1399, quest.rs:1206, raid.rs:1351 | the bodies match; **the admin source differs, see B45-1** |
| ulserver.rb:164 BOT_SESSION | false | not ported | same |
| authserver.rb:38 user limit | SERVER_USER_LIMIT=0 | auth.rs:276 | same |
| rare_card_lot.rb:8-35 OLD_LOT (also prints at load) | false | live_avatar_items.rs:873-876 | same (the stdout line is cosmetic) |
| profound.rb:240-246 param_view_start_damage | constant | profound.rs:632 | same |

Rust-only gated branches (environment variables, absent from Ruby):

| Variable | Site | When unset |
|---|---|---|
| UNLIGHT_QUEST_FOE_DAMAGE | quest.rs:436 | foe damage is [0,0,0], as in Ruby |
| UNLIGHT_DUEL_SEED, UNLIGHT_WATCH_SEED, UNLIGHT_KERNEL_SRAND, UNLIGHT_COMBINE_SRAND | quest/game/raid/watch, rng.rs:193, combine.rs:1437 | normal seeding |
| UNLIGHT_LOGIN_BONUS_INDEX | lobby.rs:79 | random |
| UNLIGHT_HALLS_MUTATION_PLAYER | live_avatar_items.rs:973 | early return, no query |
| UNLIGHT_WEAPON_SYNTHESIS_PLAYER / DEDICATED_CRAFT_* | combine.rs:1267-1300 | early `Kernel`, no query |
| UNLIGHT_QUEST_TICK_MS | quest.rs:542 | 100 ms → 0.3 s / 1 s, as in quest.rb:39/48 |
| UNLIGHT_CLOCK_FILE, UNLIGHT_TIME_SCALE | time.rs:25-37 | real clock |
| UNLIGHT_DEBUG_DECK, UNLIGHT_DUMP_DUEL, UL_CMD_TRACE | stderr / file only | nothing |
| UNLIGHT_SRP_RAND | auth.rs:151 | normal draw (lazy closure) |
| UNLIGHT_MEMCACHE | cache.rs:29 | localhost:11211 |

## (B) Findings

**B45-1 (low, LIKELY): `cs_debug_code`'s admin check reads the current DB role on Quest and Raid, but the role cached at negotiation on Game. Ruby uses the cached role on all three.**
- Ruby (duel_controller.rb:136) checks `unless @player && @player.role == ROLE_ADMIN`. `@player` is `Player[id]`, loaded in `negotiation` (ulserver.rb:156). Player has no caching plugin, and no Quest, Raid or Game controller path refreshes `@player` before logout. So all three servers check the role as it was at negotiation.
- Rust:
  - Game (game.rs:1400-1401) uses `s.player…role`, the session copy, like Ruby.
  - Quest (quest.rs:1207-1211) and Raid (raid.rs:1352-1356) run `SELECT role FROM players WHERE id = ?` on every command.
- Reachable when an operator grants or revokes ROLE_ADMIN, or deletes the player row, while that player is connected to Quest or Raid. An admin demoted mid-session can still run debug codes in Ruby but not in Rust, and the reverse for a newly promoted one. A deleted row means "not admin" in Rust, while Ruby keeps the old role.
- What changes: whether the debug damage, HP and last-turn effects, and their duel packets, happen.
- Operator action only. Confidence LIKELY: I found no `@player.refresh` in quest_controller.rb or raid_controller.rb, but I did not trace every model method that could reload that exact object.

No other differences found in this theme. Every flag that is off in the shipped locale has its branch either omitted or ported behind a constant with the same value. The two flags that are on (DUEL_RADDER_MATCH_COST, ROOKIE_PRESENT_FLAG) and WATCH_MODE_ON are honoured. Data-configured branches (channel penalty_type, cpu_matching_type and its condition string, CRULE_EVENT, infinite tower map 991, event quest, part and item ids) keep Ruby's conditions, bounds and order.

## (C) Gaps

- I did not re-derive the clock and timezone arithmetic of any date gate: `Time.local`, `Time.new(..).utc` against `local_to_utc`, and the yday comparisons. The other reviewer covers that.
- I did not re-trace the bodies of disabled branches that Rust ported anyway (comeback presents, random sale). Their flags are compile-time false.
- `TOTAL_EVENT_RANKING_TYPE_FRIEND`, `ITEM_NUM`, `ITEM_POINT` and `ACHIEVEMENT` (start_up / point_avatars) and `get_login_tower_bonus` are not ported. Their flags are false, so they are dead code for the shipped constants. Turning any of them on would need new Rust code, not a constant change.
- The admin script side effects of `require 'unlight'` (table auto-creation on load) were not re-checked for `create_event_profound`.
