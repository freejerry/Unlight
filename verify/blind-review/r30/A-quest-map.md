# Round 30 / A: the quest map flow, end to end (Lobby, Data and Quest servers)

Tree: `rb` = 63cad72. Ruby: `app/server/src`. Rust: `server-rs/crates/unlight-server/src` (shortened to `lAQ` = `db/live_avatar_quest.rs`, `quest.rs` = `services/quest.rs`).
Read-only static trace. No test, fixture, compare, legacy or markdown file in server-rs was read. Prior reports read for status: 07-quest.md, r2/07-quest.md, 04-avatar2.md, r2/04-avatar2.md, and r10–r29 SUMMARY/recheck.

I followed one player through the flow in both codebases:
1. Data login: `quest_all_out` and the quest part of `get_avatar_info_set`.
2. Lobby login: `create_event_quest_flag`.
3. Quest login and resend.
4. Map list, getting a quest (instant or timed), the AP check, use and recovery events, and the find check.
5. Confirm, then start with a deck.
6. Each land: road check, the empty-deck check, then either a monster land (CPU deck choice, MultiDuel, determine_session, duel finish, reward game, damage carried over) or a land without a monster (treasure, end check).
7. Clear, lose, abort, delete, `quest_all_clear`: deck reset, `quest_delete`, flag and clear-num progress, event flag rows, presented-quest bonus, clear log, quest point and ranking, clear records.
8. Sending to a friend.
9. The quest item effects that move this state: heal, restart, time_go, skip, map_skip, get_boss, ex quests.

For each step I recorded every packet, DB write, RNG draw and cache read.

## (A) Sites traced

| # | Ruby site | Rust site | Status |
|---|---|---|---|
| 1 | data login `quest_all_out` avatar.rb:3456 (each+delete skip, clear_all, create_log PO_DELETE, deck reset) | db/avatar.rs:561-631 | same (H6 fix holds: skip-after-delete, log order, tower floor qp, NULL handling) |
| 2 | `get_avatar_info_set` quest fields avatar.rb:3909-3964, `quest_id_list_str` (quest_find? mutates cached invs), `quest_status/find_time/ba_name_list_str` | db/avatar.rs:983-1150 | same (status and find-time lists are built after the mutation, as in Ruby; `to_i` truncation) |
| 3 | lobby `do_login` → `create_event_quest_flag` avatar.rb:5077 (3× `get_event_quest_flag_inventory`, create_inv with map_start; chara vote uses `QUEST_CHARA_VOTE_MAP_END`) | lobby.rs:367-369, avatar.rs:868-895 | same (last match kept; insert relies on column defaults) |
| 4 | lobby `update_quest_inventory_max` / `update_quest_find_pow` handlers | lobby.rs:309-312 | same |
| 5 | quest `do_login` quest_controller.rb:515 (avatars[0], reset, regist events, `sc_actioncard_length`, `resend_quest_inventory`) | quest.rs:196-213 | same |
| 6 | `resend_quest_inventory` avatar.rb:2653 (skip PENDING; `defined?(Avatar[..].name)`; nil name raises) | lAQ:772-800 | same (F16 fixed) |
| 7 | `regist_avatar_event` listener set, 27 handlers, `sc_update_energy_max(ret[0])` = bit 0 | quest.rs:120-188, live_avatar.rs:221 `listen_quest` | same |
| 8 | `cs_request_quest_map_info` + `QuestMap::get_quest_map_list` (memcache `region:#{reg}`, no TTL; nil region) | quest.rs:1078-1112 | same (F9 fixed) |
| 9 | `cs_get_quest` → `@player.current_avatar.get_quest` (same object as `@avatar`: `avatars` association, `@current_avatar` memo; Quest never refreshes `@player` except in logout) | quest.rs:1123-1140; `get_quest_without_avatar` lAQ:395 | same (F17 fixed) |
| 10 | `get_quest` avatar.rb:2798: map check → `check_energy` (refresh) → `quest_inventory_capacity?` (refresh; resend on MAX) → flag/clear_num → `flag+1 < id` → instant: insert, `energy_use`, `quest_get_event`; timed: `get_quest_find_pow` (refresh), insert via `set_find_time` save_changes then full `save` with PENDING, event (QS_NEW, f_pow), then `energy_use` | lAQ:865-922, 817-858 | same (event order, two-step insert, RNG order including the nil-timer raise after `rand(MAP_REALITY_NUM)`) |
| 11 | `QuestMap#get_quest_id` / `get_realty` quest_map.rb:80-136 (realty draw, rarity fall-back loop, `q[rand(q.count)]` with `rand(0)` float draw on empty) | lAQ:416-471 | same |
| 12 | `energy_use` avatar.rb:1645 (refresh; `last_recovery_at` only when at max; `use_energy_event(false)`) | lAQ:563-580 | same |
| 13 | `get_next_recovery_time` / `energy_recovery_check` / `recovery_energy` (Float divmod, Integer typecast, remain-time event) | live_avatar.rs:488-576 | same |
| 14 | `cs_avatar_update_check` → `update_check` (tmp values from the cached row; deck lookup raises without deck) | live_avatar.rs:579-614 | same |
| 15 | `cs_quest_check_find` → `check_find_quest` / `quest_find?` (no status guard: any inv past find_at becomes NEW) | lAQ:924-940 | same (F10 part fixed: no write when already NEW) |
| 16 | `cs_quest_confirm` → `update_quest_state` (status `<` or PRESENTED; `deck_index unless 0`; nil index stored) | quest.rs:247-251, lAQ:944-969 | same |
| 17 | `cs_quest_start` → `quest_start` avatar.rb:3096 (owner, `inv.quest.ap`, check_energy, unsolved, deck exists/≠0, status NONE (nil ≠ NONE), log, energy_use, state INPROGRESS, deck QUEST) + `sc_quest_deleted`/`sc_error_no` + `duel_deck.cards_id(true)` log | quest.rs:255-267, lAQ:972-1007 | same |
| 18 | `cs_quest_next_land` guard `if @duel` | quest.rs:269 | same |
| 19 | `next_land` avatar.rb:3136 (owner, INPROGRESS, deck, deck QUEST, `check_road_exist?`, no-op state/deck saves) | lAQ:1009-1037 | same |
| 20 | `check_road_exist?` quest.rb:220 (`dest/3` floor, column 0 always ok, nil dept) | lAQ:350-361 | same (F15 still unreachable) |
| 21 | empty-deck override `chara_card_decks[di].cards.size<1` (overrides any ret; nil deck raises) | quest.rs:280-284, lAQ:1042 | same (F7 card filter note still applies) |
| 22 | success log `get_treasure_bonus_level` → `sc_next_success` → `get_land_enemy` → `AI.chara_card_deck(enemy, @player)` (rand(4) for 0; nil enemy raises at `@@CPU_DECK[nil]`) | quest.rs:293-322 | same (F5 fixed: draw now consumed) |
| 23 | `CharaCardDeck::get_cpu_deck` + `CpuCardData#get_allocation_id` (player.current_avatar = `@avatar`, current_deck cost) | duel_load::cpu_deck_id | same (F8 data-only, unchanged) |
| 24 | `enemy != 0 && card_inventories.length>0` → duel, else land without monster | quest.rs:306-323 | same |
| 25 | `ai_rank` from `CpuCardData[enemy]` (nil → CPU_AI_OLD); infinite-tower hp/ap/dp ups (`floor_count` cached, Integer `/`) | quest.rs:401-407 | same |
| 26 | `MultiDuel.new(...)` args: stage, `get_damage_set`, `[0,0,0]`, bonus level, wild 0, timeout, ai_rank, ups | quest.rs:415-464 | same except `is_get_bp` (N30A-1, no effect) |
| 27 | `@duel` set before `do_determine_session`; raise keeps it | quest.rs:462-470 | same (E2 fix holds) |
| 28 | `do_determine_session` (land_id of `@current_no`, first player card / last CPU card `parent_id`, `quest_start_dialogue` both ways, `sc_determine_session(-1,"CPU",...)`) | quest.rs:472-497, dialogue.rs:13-63 | same |
| 29 | `set_duel_handler(0)`, `sc_three_to_three_duel_start` (flag always true in this branch), `three_to_three_duel` | quest.rs:498-516 | same |
| 30 | duel commands (`if @duel`, nil `@no`) | quest.rs:743-808 | same |
| 31 | `duel_finish_handler` entry: `@duel=nil`, reload inv, `@avatar&&current_inv` else nothing (no exit_game) | quest.rs:584-593 | same |
| 32 | `bonus_on` via `get_land_treasure` + `TreasureData[tr].treasure_type == TG_BONUS_GAME` | lAQ:1516-1525 | same |
| 33 | bonus path: `@reward` = result reward (never nil), `set_reward`, refresh, `sc_one_to_one_duel_finish(...,true)`, set_exp / set_duel_deck_exp / set_gems, `send_result_to_avatar`, EVENT_DUEL_05 fail, listeners, `reward_event` (also on a loss) | quest.rs:598-629, 689-740 | same |
| 34 | non-bonus path: refresh, finish packet, tower `floor_count_up` on win (before set_exp), exp/gems, EVENT_DUEL_05 | quest.rs:700-740, lAQ:1540 | same |
| 35 | win: `land_clear` → log → `set_damage_set(result damage)` (nil entries skipped, Integer typecast) + deck_state event → `check_end_position?` | quest.rs:631-638, lAQ:1050-1110, 204-220, 1527 | same |
| 36 | `land_clear` avatar.rb:3216: owner, `land_cleared?`, `clear_land` save, progress event, treasure (`get_land_treasure` twice, TreasureData, tower floor 71..11 rewards, cost allocation, `get_treasures(t, value, slot)`, `get_quest_treasure_event` unless OWN_CARD) | lAQ:1050-1152 | same (r2 #7 fix holds) |
| 37 | end 0 → `quest_all_clear(..., true, result)` → `sc_quest_finish(WIN)` → log reads `current_inv.quest.kind` → story dialogue (`chara_card_decks[@current_deck_index].cards.first`, `quest_clear_dialogue` ordered by weight) → reset | quest.rs:639-662, dialogue.rs:66-88 | same |
| 38 | end 1 → log only; end >1 → `sc_quest_deleted` (40) + `sc_error_no` | quest.rs:663-676 | same |
| 39 | loss/draw → `quest_all_clear(false, result)` → `sc_quest_finish(LOSE)` → reset | quest.rs:677-682 | same |
| 40 | land without monster: `land_clear`, `check_end_position?`, `quest_all_clear(true, RESULT_WIN)`, `sc_quest_finish`, reset; errors as #38 | quest.rs:323-340 | same (Rust reloads inv; equal to Ruby's mutated object) |
| 41 | `cs_quest_abort` (no `@duel` guard, no reset_current_param, `RESULT_DELETE`, sends LOSE) | quest.rs:342-349 | same |
| 42 | `cs_quest_delete` (`@current_deck_index||0`) | quest.rs:350-355 | same |
| 43 | `quest_all_clear` avatar.rb:3295: set_damage_set([0,0,0])+event, `clear_quest_deck`, `quest_delete`, `create_log`, `set_quest_point`, ROOKIE/EVENT_01..35/GODDESS records, 20568.. ×1/×3/×5, 1408 (flag false), chara vote cost | lAQ:1270-1315 | same |
| 44 | `clear_quest_deck` (nil index skipped; 0/missing/not QUEST → no write) | lAQ:1165-1172 | same |
| 45 | `quest_delete` avatar.rb:3034: progress map check, `quest_clear_capaciry?` && BOSS → `quest_map_clear` else `update_quest_clear_num(1)`; cleared-map branch with `quest_flag_capaciry?(QUEST_CAP)`; `week_record_clear_check`; presented bonus; `save_changes`; `clear_all`; deleted event; refresh | lAQ:1186-1241 | same (F10 fixed; refresh-drops-unsaved-flag quirk kept via `sync`) |
| 46 | `quest_flag_capaciry?` / `quest_clear_capaciry?` / `get_quest_flag` / `get_quest_clear_num` (event inventories created on read) | lAQ:589-644 | same |
| 47 | `quest_map_clear` (normal: events only, saved by caller; event maps: EQFI save_changes + two events) | lAQ:657-700 | same |
| 48 | `update_quest_clear_num` (normal: event before save; event maps: `inc_quest_clear_num` read-add-write, nil raises) | lAQ:702-732 | same |
| 49 | `week_record_clear_check` / `is_daily_record_clear` (constant `concat` quirk) | lAQ:1176-1184 | same (r2 #11 unreachable, unchanged) |
| 50 | presented bonus: `Avatar[before]`, `SEND_QUEST_BONUS[rarity]` (negative from end), `ba.set_gems`, notice `name,5,0,gems` | lAQ:1243-1268 | same |
| 51 | `QuestClearLog::create_log` (fresh `i.avatar` decks, nil c_n, VALUE[num], `.to_i`, tower qp=floor_count, returns `i.quest_point`) | lAQ:1317-1362 | same |
| 52 | `set_quest_point` (refresh, `+=`, save_changes, `TotalQuestRanking::update_ranking`) | lAQ:1365-1382, live_avatar_items.rs:719-866 | same |
| 53 | `cs_send_quest` → `send_quest` avatar.rb:4758: owner/unsolved, cached `energy >= ap`, friend? (`FriendLink::get_link`: its `unless` swallows the assignment, so it is never cached), `quests_num < max*5`, tower ids, same IP with memcache 8 h and admin bypass (the set still runs for admins), Xmas 2014 sender, Xmas part swap (`get_quest_id` on map 226; association reloaded for rarity), event list, 2014/201412/201701 records, `energy_use`, `send_avatar`, deleted event, notice | lAQ:1409-1513 | same (F1/F2 fixed: 8 h, shared cache) |
| 54 | `cs_avatar_use_item` + `use_item` (refresh first) + `@reward.update` | quest.rs:811-870 | same (F3 handled through `reward_world`) |
| 55 | item `quest_time_go` (quest_pending? refresh, shorten, find-at event with `to_i`) | lAQ:1653-1679 | same |
| 56 | item `quest_chara_heal` / `quest_chara_all_heal` (first INPROGRESS inv decides "damaged", then all INPROGRESS healed) | lAQ:1681-1702 | same |
| 57 | item `quest_restart` (progress 0, damage 0 + deck event, progress event, state event) | lAQ:1704-1721 | same |
| 58 | item `quest_skip` (`inc_quest_clear_num`: event then save) | lAQ:1723-1735 | same |
| 59 | item `quest_map_skip` / `event_quest_map_skip` (`inc_quest_map_clear_num`, `inc_event_quest_map_clear_num`) | lAQ:1737-1767 | same |
| 60 | item `quest_get_boss` / `event_quest_get_boss` → `get_boss_quest` (area `sample`, `get_boss_quest_id` rand only when non-empty, id 1 skipped) | lAQ:1581-1622, 1769-1786 | same |
| 61 | EX/event-land items → `get_ex_quest` (no AP, no level check) | lAQ:1563-1579, 1636-1651 | same |
| 62 | `cs_get_quest_log_page_info` / `cs_get_quest_log_info` / `QuestLog#to_text` (memcache per id) | quest.rs:237-246, 1113-1122; lAQ:482-523 | same (F6 fixed) |
| 63 | `do_logout` (`@duel.entrants[@no]` with nil `@no` raises; ERROR_GAME_QUIT) | quest.rs:925-949 | same |
| 64 | pushout (old connection's own player) | quest.rs:1036-1066, 1224-1237 | same |
| 65 | Quest timers (`MultiDuel.update` 0.3 s, `AI.update` 1 s, rescue) | quest.rs:520-534, 1239-1283 | timer-model differences only (F13, N29-1/2; already reported) |
| 66 | constants used on the flow (QS_*, CDS_*, ERROR_*, map starts/caps/ids, area lists, QFT_SET, MAP_REALITY, CLEAR_LOG_VALUE, TOWER_FLOOR_*, XMAS, QEV_*, LOW_AVATAR_DUEL_RECORD_LV, EVENT_DUEL_05, NOTICE types) | lAQ:24-105, quest.rs:378-381, quest_constants.json | same |

66 sites traced; every one has a Rust counterpart.

## (B) Findings

Nothing new at high or medium severity. Every step of the flow sends the same packets in the same order. It makes the same DB writes (the same columns, and writes only on change where Ruby uses `save_changes`), the same RNG draws, and the same cache reads and writes.

### N30A-1 — low, UNREACHABLE (no observable effect): Quest duels are built with `is_get_bp = true`
- Ruby quest_controller.rb:169-174: `MultiDuel.new(@player.current_avatar, AI, deck, ai_deck, RULE_3VS3, 0, :quest_ai, ...)`. The 6th argument is `is_get_bp = 0`.
- Rust quest.rs:434: `DuelParams { ..., is_get_bp: true, ... }`.
- Why it has no effect: `w.duel.is_get_bp` is written at rule/duel.rs:129 and never read again. Ruby reads it in three places, and none of them is on the quest path:
  - `MultiDuel#finish_game` → `set_result`, only for `:none` / `:proxy_ai` (multi_duel.rb:597-602);
  - game_controller;
  - `set_reward(@reward, is_get_bp)`. The Quest path calls `set_reward(@reward)` (default 0) and Rust calls `w.set_reward(0, 0)` (quest.rs:701).

  `set_duel_deck_exp` also gets 0 on both sides (quest.rs:730).
- When it would matter: it becomes a real difference as soon as anything in the engine reads `duel.is_get_bp` for quest duels.

## (C) Status of earlier quest findings, re-checked along the flow

| Earlier finding | Status at 63cad72 |
|---|---|
| 07 F1 / M3 same-IP cooldown 24 h | FIXED: lAQ:409 uses 8 h |
| 07 F2 cooldown kept per process | FIXED: shared `db::cache` key `quest_sent_ip_check:#{a_id}` (lAQ:1450-1457) |
| 07 F3 unfinished reward game + next land duel | FIXED: `reward_world` / `avatar_reward` keep the bonus land's Reward (quest.rs:465-468, 821-884) |
| 07 F4 / r18 E2 raise after `MultiDuel.new` | FIXED: World and `duel_on` are set before `do_determine_session` (quest.rs:462-470) |
| 07 F5 `rand(4)` for `AI.chara_card_deck(0)` | FIXED (quest.rs:318-322) |
| 07 F6 QuestLog NULL `created_at` | FIXED (lAQ:512-518) |
| 07 F9 region list not cached | FIXED (quest.rs:1095-1106) |
| 07 F10 unconditional `updated_at` writes | FIXED for quest_delete, event flag rows and check_find_quest |
| 07 F16 resend with NULL sender name | FIXED (raises, lAQ:791) |
| 07 F17 `cs_get_quest` without avatar | FIXED (`get_quest_without_avatar`) |
| 07 F21 Xmas swap without map 226 | FIXED (`get_quest_id` raises on a missing map) |
| H6 `quest_all_out` iteration bug | FIXED (avatar.rs:564-581) |
| 07 F7, F8, F11, F12, F14, F15 (data-only / unstable sort / unreachable) | unchanged, still only data-dependent |
| 07 F13, N29-1/2 (timer model) | unchanged |
| r2 04 #16 stale Sequel association caches | still open (see gap 1 below) |

## (D) Residual gaps (not counted as findings)

1. **Association caches across processes (r2 04 #16, still open).** Within one Quest connection, every Ruby association read on this flow lands right after a `refresh`, or after a load done in the same command, so Ruby and Rust read the same rows. Two examples:
   - `chara_card_decks` in `next_land` and `clear_quest_deck`;
   - `avatar_quest_inventories` in the item effects and in `resend_quest_inventory`.

   The one remaining case: a `cs_quest_next_land` to a land with no monster and no treasure does not refresh, so the decks and the quest deck's `card_inventories` stay cached into the next `cs_quest_next_land`. If the Lobby process changed those rows in between, Ruby uses the stale objects and Rust re-reads. I found no client path that edits or deletes a deck in CDS_QUEST status in between without a refresh in Quest, so I left this LIKELY/low under #16.
2. **Unsigned fields.** `find_time`, `quest_map_id`, `inv_id` and `page` are `N` (unsigned) on both sides, so the negative-index cases of `QFT_SET` and `MAP_REALITY` can only be reached through `ruby_index` paths that both sides handle the same way.
3. **Ranking internals.** `TotalQuestRanking#update_ranking` row logic was compared (#52). Its `get_ranking` cache refill and arrows were not re-traced here; they belong to the ranking area (09 / r27).
4. **Duel engine internals.** Turns, feats, AI and the Reward dice were out of scope. Only their entry and exit points on the quest path were traced.

## Coverage stats
- Sites on the flow: 66 traced, 66 with a Rust counterpart, 0 not found.
- Ruby defs touched: quest_controller.rb 50/50; avatar.rb quest and energy methods 47; quest.rb 9 used defs; quest_map.rb 4; avatar_quest_inventory.rb 14/14; quest_clear_log.rb 1; event_quest_flag_inventory.rb 4; treasure_data.rb 2; dialogue_weight.rb 2; ai.rb 2; chara_card_deck.rb `get_cpu_deck`; avatar_item.rb quest effects 13; player.rb `current_avatar` and `friend?`; friend_link.rb `get_link`; lobby `do_login` quest part. All were reviewed; none is missing in Rust.
- Findings: 0 high, 0 medium, 1 low (N30A-1, no observable effect).
