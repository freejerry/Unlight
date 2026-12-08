# Round 3: Duel lifecycle across services, end-of-duel accounting, ranking updates

Ruby root: `app/server/src` (same on every branch). Rust root: `server-rs/crates/unlight-server/src` (rb = 38c8a2a, the checked-out branch).
Blindness rules followed. I did not open tests, fixtures, tools/compare, tools/legacy or *.md, and I ignored parity claims in code comments.

## (A) What was covered

### A1. Duel creation, update loops, removal from the loop

| Ruby | Rust | Status |
|---|---|---|
| game.rb / quest.rb / raid.rb `EM::PeriodicTimer` 0.3 s `MultiDuel.update`, 1 s `AI.update`, each in its own `begin/rescue` | ticks.rs `spawn` / `spawn_conn`; game.rs:308-334, quest.rs:484-496, raid.rs:806-811 | same. The walk runs in creation order and stops at the first exception. When an object leaves the list during its own update, the next one is skipped (sync runs after each update and the walk then does `i+1`). The timer re-arms after the walk, as `PeriodicTimer#schedule` does. |
| multi_duel.rb `MultiDuel.update`, `#update`, `@@current_list <<` (constructor), `destruct` | duel.rs:225-229 `duel_update` (guarded by `finished`), game.rs:406-419 `sync_ticks`, quest.rs:1155-1163 / raid.rs:1155-1163 `after` | same. The duel leaves the list at `finish_game`'s `destruct` (Rust: `finished`) or at `exit_game` with both entrants out (Rust: `alive=false`). This answers the open question in r2/12-F8: `d.alive` does mirror `destruct`. |
| multi_duel.rb `initialize` (order: fillers side 1 then side 2, entrants, Deck, card init + init_event per side, event decks, finish listener, exp/gems, AI) | duel.rs:97-197 `new_multi_duel` | same order (filler and deck details belong to duel-core) |
| `change_player_to_ai`, `refresh_quest_ai` (no caller: the call is commented out), `check_abnormal_end_data` (no caller), `calc_gem` (empty), `game_start?` (no caller) | duel.rs:200-205; dead | same / dead |
| `exit_game` (listener teardown, `finish_ai`, nil'ing `@alpha/@beta/@entrants`), Entrant `exit_game` | game.rs:537-556 `entrant_exit_game` / `duel_exit_game` plus the `exited` flag | same for Game. Quest and Raid never run it; see N1. |
| `win_bp`, `lose_bp`, `game_start_ok?`, `timeout?`, `get_reward_result`, `set_over_turn`, `finish_game` (Reward.new order, gems→exp→damage→remain_hp per side, `:damage` missing for beta on a beta win, SURVIVER bonus, wild items only to the winner, `set_result` for `:none`/`:proxy_ai`, `destruct`) | duel.rs:471-535; game.rs:503-535 `apply_results` | same |
| ai.rb `AI.update`, `initialize` (`@@current_list.push`, `@entrant.start_ok`), `update`, `finish_ai`, OneToOneAi goal `entrant.dead?` | ticks.rs Kind::Ai; `w.ai.alive`/`serial` | same (Quest/Raid exception: N1) |
| game_controller.rb `cs_match_start` (PvP 1vs1/3vs3, CPU 1vs1/3vs3, opponent lookup, `oppnent_event_destructor`, watch reset, same-IP check, `start_match` before `three_to_three_duel`, WatchDuel after start, deck log) | game.rs:748-959 | same apart from NULL columns (N3) |
| `duel_finish_handler`, `remove_avatar_event`, `regist_avatar_event`, `pushout`, `do_login`, `do_logout` (ABORT branch, AI branch with proxy AI, else branch), `check_zero_turn_cut`, `oppnent_event_destructor`, `opponent_duel_out` | game.rs:558-646, 993-1157, 1388-1557 | same. Checked: CPU-match ABORT raising after the self-destructor; `game_start_ok?` after `exit_game` always gives NOT_START; the logged-out side's handler still runs `finish_aborted_match` and the watch finish; a second `cs_match_start` from the opponent replaces its MatchLog object with one that has no `@before_bp`. |
| gameserver.rb `setup`/`unbind`, ulserver.rb `logout`, `delete_connection`, `check_connection`, `check_connection_sec`, `set_check_split_list` | game.rs `unbind`/`leave`/`check_connection_sec`; quest/raid `leave`/`unbind` | same apart from timer cadence (N2) |
| quest_controller.rb `cs_quest_next_land` (duel creation, `if @duel` guard), `cs_quest_abort`, `cs_quest_delete`, `do_logout`, `duel_finish_handler` (bonus and non-bonus paths, order of set_reward/refresh/finish packet/exp/deck exp/gems/send_result/failed_achievement/reward_event, then exit, then land clear) | quest.rs:253, 373-500, 548-687, 862-880 | same apart from N1 |
| raid_controller.rb `cs_boss_duel_start`, 10 phase overrides + `boss_duel_finish_check`, `duel_finish_handler`, `do_logout` | raid.rs:416-463, 706-946, 1083-1145 | same apart from N1. `set_exp(x,false)` / `set_gems(x,false)` without a refresh in Ruby against Rust's refresh: Ruby has just refreshed (`@avatar.refresh`, and `duel_deck` inside `set_duel_deck_exp`), so I found no difference. |
| What each side and spectators receive: sc_error_no 4/5/9/55, watch `set_cache_abort_command`+`clear_duel_data` on abort/destructor, `set_cache_finish_command(winner)` (live player, else `Player[pl_id].current_avatar.name`), recording continuing for a logged-out initiator under the AI penalty | game.rs as above | same |
| watch.rb timers | watch.rs:1405-1440 | N2 (round-1 F8 is now Delay rather than Burst; one difference remains) |

### A2. End-of-duel accounting

| Ruby | Rust | Status |
|---|---|---|
| avatar.rb `set_result` (point_calc `.to_i`, clamp, refresh, win/lose/draw `save_changes`, TotalDuelRanking.update_ranking, EVENT_DUEL_01 [1205], [356,361], update_result_event) | live_avatar_duel.rs:143-199 | same |
| `set_exp`/`check_level_up` (Float→Integer typecast truncation, energy_max/energy/level, recursion), `set_gems`, `set_duel_deck_exp`/`set_deck_exp` (`i + i*bp*(POW-1)`, nil exp→0), CharaCardDeck `check_deck_level_up` (nil max_cost→45, level→1, saved only on level-up) | live_avatar_duel.rs:27-139 | same |
| `duel_energy_use`, `set_special_result` (EVENT_CPU_DUEL_01), `week_record_clear_check`/`is_daily_record_clear`, `failed_achievement`, `set_reward` (`set_channel_rule` is stored but nothing reads it), `get_reward` | live_avatar_duel.rs:203-241; reward.rs:229-237 | same |
| Game `duel_finish_handler` accounting order: refresh → finish packet → AP (DUEL/FRIEND/RADDER) → chara vote → set_reward → special result → exp → deck exp (with `is_get_bp`) → gems → EVENT_DUEL_04/05 → week records → DUEL_RULE_ACHIEVEMENTS → RECORD_OTHER_AVATAR_DUEL_IDS → send_result_to_avatar → slot listener → reward handlers → reward_event → finish(_aborted)_match → watch → exit | game.rs:558-746 | same (HIGH_LOW_EVENT_REWARD_ENABLE = false) |
| match_log.rb `start_match`, `set_finish` (refresh, START-only columns, `if self.get_bp` truthy for 0, `@before_bp_*` on the shared object), `finish_match`, `finish_aborted_match`, `abort_match` (defined twice, same body), `warn_same_ip` | match_log.rs:211-300 | same apart from N4 |
| Entrant `update_exp`, `update_gems` | (duel-core) | not re-reviewed |
| Constants: DUEL_AP/FRIEND/RADDER, penalty times/counts, ERROR_* 4/5/9/55, LOW_AVATAR_DUEL_RECORD_LV, EVENT_DUEL_04/05, WEEK_DUEL ids, DUEL_RULE_ACHIEVEMENTS, RECORD_OTHER ids, GAME_CHECK_* | game.rs:57-99 | same |

### A3. Rankings (line by line)

| Ruby | Rust | Status |
|---|---|---|
| total_ranking.rb `initialize_ranking`, `get_order_ranking`, `create_arrow`, `get_arrow_set`, `get_order_ranking_id`, `update_ranking`, `last_ranking`, `all_cache_delete` (per-process `@total_ranking_str_set`), `get_ranking_str`, `arrow_cache_delete` (dead), `included` (dead) | ranking.rs:97-263; live_avatar_items.rs:669-818 | same: keys, TTLs (300/86400), arrow thresholds, nil "before" snapshot, slice and negative arrow index, `ORDER BY point DESC LIMIT 1000` tail replacement, the trailing `get_ranking` call |
| total_duel/quest/event `get_ranking` (top 100 / 1000; TE→0), `ranking_data(_count)`, `data_type` (event = "frog"), TotalDuel `point_avatars` (30 days, local `Date.today`, `if a.point` keeps 0) | ranking.rs:186-212; ranking_update.rs:311-320 | same |
| TotalEventRanking `start_up` → `start_up_prf_all_dmg` (`select_append` aggregate row, nil sum raising in `lr < nil`, local `Time.new(2116,…)`) | ranking_update.rs:382-403 | same |
| weekly_duel_ranking.rb `get_ranking` (row id as rank; cached with no TTL), `get_order_ranking` (no ORDER BY, CAST string compare), `create_arrow`, `get_order_ranking_id`, `update_ranking` (local Sunday, MatchLog order, nil get_bp raise, stable sort, full-row `save`, name only if Avatar exists, defaults on insert, out-of-range rows 100..999 with sleep, cache deletes), `get_ranking_str`; `point_avatars`/`last_ranking` (dead) | ranking.rs:351-470; ranking_update.rs:42-238 | same |
| weekly_quest_ranking.rb read side (`get_ranking`, `get_order_ranking` with `id <= 100`, `get_ranking_str`); update side not run by any script | ranking.rs | same / dead |
| estimation_ranking.rb `reset_table` (TD,TQ,TE × 100 per server type, `EstimationRanking[cnt+1]` through the cache), `get_ranking` (string CAST, `.to_i` truncation, 101 rules), `is_reset_table?`, `update_total_duel_ranking`, `create_step` (floor division), `create_user_num`, `create_estimate_rank` (`save_changes`, Float user_num, cache delete); `update_total_quest_ranking`/`update_total_event_ranking` (no caller; the event one would raise on `server_type`) | ranking.rs:304-339; ranking_update.rs:240-378 | same / dead |
| script/update_ranking.rb (after `require 'unlight'`: flush_all, initialize_ranking ×4) | bin/unlight-admin.rs:66-75, ranking_update.rs:405-411 | same |

## (B) New findings

### N1. Quest/Raid: the AI stays in `AI.@@current_list` when the finish handler skips or aborts before `exit_game`. Rust always drops it. Severity: low. Confidence: CONFIRMED (code); the observable effect is minor.
- Ruby quest_controller.rb:554-643. `exit_game` (and with it `@ai.finish_ai`) runs only inside `if @avatar&&current_inv`, after the result block:
  ```ruby
  @duel = nil
  current_inv = AvatarQuestInventory[@current_inv_id]
  if @avatar&&current_inv
    ...
    duel.entrants[@no].exit_game
    duel.entrants[1].exit_game
    duel.exit_game
  ```
  Raid has the same shape: raid_controller.rb:546-604, `if @avatar&&@prf_inv`. An exception raised before those lines (a DB error, the nil cases in the result block) skips them in the same way.
- Rust quest.rs:548-555 and 1155-1162. `duel_finish_handler` sets `duel_on = false` first. `after()` then syncs the AI list with `w.filter(|_| conn.duel_on)` → `None`, so the AI is removed in every case. Raid does the same through `conn.world.take()` (raid.rs:835, 1155-1162). Neither service ever calls `finish_ai` or `exit_game`, so the normal path is equivalent. Only the skipped path differs.
- Trigger (Quest): during a quest duel the client sends `cs_quest_abort` or `cs_quest_delete` for the current inventory. Both run `quest_all_clear` → `quest_delete`, which deletes the row. At the duel's end `AvatarQuestInventory[@current_inv_id]` is nil. Ruby leaves the AI in the list:
  - Its `OneToOneAi` goal (`entrant.dead?`) ends it at the next AI tick only if the CPU entrant is dead.
  - If the CPU won, it stays until the process exits.

  Each 1-second `AI.update` still visits it. That changes which AI is skipped when another AI removes itself during the walk, adds a later "AI: [Destruct]" log, and an exception from it would stop the walk for the AIs after it. No packet difference found.

### N2. Non-duel periodic timers run at a fixed rate in Rust; EM re-arms after the callback. Severity: low (timing). Confidence: CONFIRMED.
- Ruby watch.rb:50-66, game.rb:70-76, quest.rb/raid.rb (60 s), all `EM::PeriodicTimer`. `fire` runs the block and then `schedule`s `interval` from the end of the block.
- Rust watch.rs:1408-1410 and 1424-1426, game.rs:320-323, quest.rs:98-101, raid.rs:631-634: `tokio::time::interval(..)` with `MissedTickBehavior::Delay`. When the callback is shorter than the period, the deadlines stay at `start + k·period`. `Delay` only matters after a missed tick.
- Effect: in Ruby the period is `interval + callback time`. In Rust it is exactly `interval`. The visible case is Watch `all_duel_update`: spectators get their 10-command batches and their `wait_count` decrements at a slightly higher rate when the update takes noticeable time.
- The duel/AI timers in ticks.rs re-arm after the walk (`Instant::now() + interval`) and are correct.
- Status of r1/10-F8: changed (Burst → Delay); a smaller difference remains.

### N3. Game `cs_match_start` with NULL `match_rule` / `match_stage` / `cpu_card_data_id`. Severity: low. Confidence: CONFIRMED code; LIKELY UNREACHABLE.
- Ruby game_controller.rb:44-93 compares the raw values:
  - `nil == RULE_1VS1` and `nil == RULE_3VS3` are both false, so no duel is created.
  - A nil `cpu_card_data_id` takes the CPU branch with `AI.chara_card_deck(nil)` and `wild_items_id = nil`.
  - A nil `match_stage` goes to `MultiDuel.new(..., nil)`.
- Rust game.rs:803-805: `let rule = n(ml.match_rule); let stage = n(ml.match_stage);` maps nil to 0, so a 1vs1 duel on stage 0 is created. game.rs:868: `cpu = n(ml.cpu_card_data_id)` = 0.
- Every `create_room` writes these columns, so this needs a hand-edited match_logs row. It is the same pattern as r1/10-F7 on the Watch side.

### N4. `MatchLog#set_finish` with the winner's or loser's Avatar row missing. Severity: low. Confidence: CONFIRMED code; UNREACHABLE in normal play.
- Ruby match_log.rb:189-196: `self.get_bp = Avatar[self.a_avatar_id].point - @before_bp_a if @before_bp_a && Avatar[self.a_avatar_id].point`. `Avatar[id]` = nil → `nil.point` raises NoMethodError. The rest of `duel_finish_handler` (watch finish, `exit_game`) is then skipped for that side.
- Rust match_log.rs:265-283: `point(id)` returns `None` for a missing row. The column is simply not written, and the handler continues to the watch finish and the exit.
- Trigger: an avatar row deleted while its duel runs (an admin action).

### Re-checked, no difference (for the record)
- Game PvP finish ordering. Ruby's listener order on `three_to_three_duel` finish is `finish_game` → side-0 handler → side-1 handler. Rust's `pump` sends each side's packets queued before the marker, then runs `apply_results`, then handler 0, then handler 1. The packet order per connection is the same.
- The AI penalty (`change_player_to_ai(ai_index)`) puts the AI on the leaver's side, as in Ruby.
- A logged-out side keeps its LiveAvatar (Ruby: the MultiDuel's `@avatars` object), so `set_result` still applies to it. Its events are dropped (`listening=false`, like `remove_avatar_event`).
- `EVENT_DUEL_04`: the opponent's level is read after the earlier handler's level-ups, as in Ruby.
- `win_bp`/`lose_bp` use the in-memory points before either `set_result`.
- Weekly/total ranking string comparison on SQLite (`CAST(id AS varchar) <= 100`) is identical on both sides.
- `create_user_num` only counts, so the tie order of `point_avatars` does not matter. `WeeklyDuelRanking.update_ranking` relies on a stable `sort` (glibc caveat from SUMMARY).

## (C) Residual gaps
- `rule/event` engine semantics after a `three_to_three_duel` finish: Ruby runs `exit_game` (listener teardown) synchronously inside the finish listeners, and Rust runs it later in `pump`. I found no event that fires between the two in the same `event_resume`, but I did not trace the EventRule framework end to end. duel_ctrl's `DuelCtrl.finished` flag is set and never read.
- Entrant `update_exp`/`update_gems`/`dice`, Reward internals and `init_chara_card` (the transform feat) belong to duel-core and feats and were not re-read.
- Text columns: `TotalRow`/`WeeklyRow` names are decoded as plain `String`, so invalid UTF-8 would fail. Ruby would work. This is only reachable if `Avatar.name_check` admits such names, and I did not verify that (another area).
- `Avatar#is_daily_record_clear` mutates `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS` with `concat` on every call. The set of ids is unchanged, so the effect is memory and time only. Area 04's scope.

## Coverage stats
- Ruby defs or code units in scope: about 167. Breakdown:
  - multi_duel 27, ai 8, game_controller 17
  - quest lifecycle 7, raid lifecycle 15
  - server/timer/ulserver 13
  - avatar accounting 14, deck 2, entrant 4, match_log 7, reward 1
  - total_* 26, weekly_* 11, estimation 9, update_ranking script 1
- Reviewed: 167 (100%). Dead or uncalled: 12 (`refresh_quest_ai`, `check_abnormal_end_data`, `calc_gem`, `game_start?`, `arrow_cache_delete`, `TotalRanking.included`, `TotalDuelRanking.start_up`, Weekly `point_avatars`/`last_ranking`, WeeklyQuest update side, Estimation quest/event updates).
- New findings: 0 high, 0 medium, 4 low (N3 and N4 unreachable in normal play).
