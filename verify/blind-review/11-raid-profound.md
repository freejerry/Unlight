# 11 — Raid server + profound (vortex) models: Ruby vs Rust blind review

Scope (Ruby): `app/server/src/controller/raid_controller.rb`, `src/protocol/raid_server.rb` (+ raid command table `protocol/command/raidcommand.rb`, `raid.rb` entry), `src/model/{profound, profound_inventory, profound_data, profound_log, profound_comment, profound_treasure_data}.rb`. The Avatar profound methods that the raid controller calls (`avatar.rb` 1868-2245, 2732-2760, 4620-4750) were read too, since their port lives in `db/live_avatar_profound.rs`.

Scope (Rust): `server-rs/crates/unlight-server/src/services/raid.rs`, `db/profound.rs`, `db/live_avatar_profound.rs`, plus `db/cache.rs`, `net.rs` (error handling), `duel_ctrl.rs` (pre-phase hook), `rule/chara.rs` (`chara_cure_status`, `chara_set_state_raid`), `db/live_avatar_quest.rs::get_realty`, `db/live_avatar_duel.rs::set_exp/set_gems_f`.

Paths below are relative to `app/server/src/` (Ruby) and `server-rs/crates/unlight-server/src/` (Rust).

## Coverage table

### protocol/raid_server.rb
| Ruby def | Rust | Status |
|---|---|---|
| RaidServer.setup (Command, initialize_CPU_deck) | main.rs:150-151, raid.rs `Request::decode` | same |
| unbind | raid.rs:1315 `unbind` -> `leave` | DIFF (see F1) |
| online_list | session::OnlineList | same (generic) |

### controller/raid_controller.rb
| Ruby def | Rust | Status |
|---|---|---|
| cs_avatar_use_item | raid.rs:1029 | same (log text only) |
| cs_boss_duel_start | raid.rs:703 `boss_duel_start` | same |
| do_determine_session | raid.rs:768 (inline) | same (-1 sent as u32::MAX) |
| cs_request_notice | raid.rs:1043 | same |
| cs_request_update_inventory | raid.rs:1051 | same |
| cs_give_up_profound | raid.rs:1056 | same |
| cs_check_vanish_profound | raid.rs:1066 | same |
| cs_check_profound_reward | raid.rs:1071 | same |
| cs_update_current_deck_index | raid.rs:1079 | same |
| regist_avatar_event | raid.rs:137 `ach_frame` + `flush` | same |
| regist_raid_event | raid.rs:574 | same (order of registration kept) |
| achievement_clear/add_new/delete/update_achievement_info/update_combine_weapon_data handlers | raid.rs:166-195 | same |
| boss_on_rage_against_event_handler | raid.rs:562 | same |
| send_profound_info / resend_profound_inventory / _finish handlers | raid.rs:141-164 | same |
| item_use_event_handler | raid.rs:165 | same |
| 10 phase handler overrides (duel_start_turn ... duel_finish_turn) | duel_ctrl.rs:872-893 + raid.rs:454 `pre_phase` | same |
| boss_duel_finish_check | raid.rs:411 | same |
| send_score | raid.rs:230 | same |
| duel_bonus_handler | raid.rs:551 | same |
| send_damage_handler | raid.rs:364 | same |
| reset_buff_data_handler | raid.rs:267 + 237 | same (except F6, unreachable) |
| damage_log_handler / party_damage_log_handler | raid.rs:490-499 | same |
| set_damage_log | raid.rs:283 | same |
| heal_log_handler / party_heal_log_handler | raid.rs:500-509 | same |
| set_heal_log | raid.rs:339 | same |
| send_boss_buff_handler | raid.rs:237 (`initial=true`) | same (except F6) |
| set_boss_buff_handler | raid.rs:521 | same |
| unset_boss_buff_handler | raid.rs:542 | same |
| reset_boss_buff_handler | raid.rs:511 | same |
| update_boss_buff_handler (empty) | — | dead (empty body, never registered) |
| duel_finish_handler | raid.rs:848/865 | same (minor note N3) |
| pushout | raid.rs:1192-1203 | DIFF (F1 consequence) |
| do_login | raid.rs:1207-1215 | same |
| do_logout | raid.rs:1090 + 1118 `leave` | DIFF (F1) |
| inherited DuelController cs_* (start_ok ... chara_change, result_*, debug_code) | raid.rs:964-1017, 1251-1268 | same (cs_result_* no-op: `@reward` never set on Raid) |

### model/profound.rb
| Ruby def | Rust | Status |
|---|---|---|
| get_playing_prf | profound.rs:335 | same |
| make_profound_hash | profound.rs:383 | DIFF low (F9) |
| get_new_profound_for_map / _for_group | profound.rs:421 `get_new_profound` | same modulo RNG source (F10) |
| search_profound | profound.rs:392 | same |
| get_profound_for_hash | profound.rs:327 `find_by_hash` | same |
| get_realty | live_avatar_quest.rs:378 | same modulo RNG source |
| battle | profound.rs:466 | same |
| finish | profound.rs:475 | same |
| is_finished? | profound.rs:491 | same |
| is_vanished? | profound.rs:511 | same |
| vanish_profound | profound.rs:526 | same |
| is_defeat? | profound.rs:537 | same |
| set_losstime | profound.rs:545 | same |
| set_defeat_avatar_id | profound.rs:555 | same |
| param_view_start_damage | profound.rs:564 | same (integer division) |
| get_treasure_list | profound.rs:570 | same |
| get_boss_buff | profound.rs:582 | same |
| set_boss_buff | profound.rs:587 | same |
| unset_boss_buff | profound.rs:615 | same (nil-entry case preserved) |
| reset_boss_buff | profound.rs:624 | same |
| update_boss_buff | profound.rs:630 | same; dead in Ruby (no caller) |
| check_non_limit_buff | profound.rs:648 (18,21,26 = STIGMATA,CURSE,TARGET) | same |
| change_copy_type | profound.rs:653 | same |
| change_set_defeat_reward | profound.rs:662 | same |
| (refresh, implicit) | profound.rs:348 | DIFF low (F8) |

### model/profound_data.rb
| Ruby def | Rust | Status |
|---|---|---|
| ProfoundData::data_version | — | not found; dead (no caller in servers/scripts) |
| ProfoundData::refresh_data_version | — | not found; dead |
| version | — | not found; dead |
| ProfoundData::get_max_ttl | profound.rs:190 | same |
| get_boss_data | profound.rs:203 | same (no model cache, F4) |
| get_boss_name | profound.rs:209 | same (nil name raises earlier, all Ruby callers force_encoding it) |
| get_boss_max_hp | profound.rs:217 | same (nil hp edge, F7) |
| get_data_csv_str | — | not found; dead |

### model/profound_treasure_data.rb
| get_level_treasure_list | profound.rs:235 | DIFF low (F4: no 24h cache; nil rank range) |

### model/profound_inventory.rb
| Ruby def | Rust | Status |
|---|---|---|
| get_new_profound_inventory | profound.rs:955 | same |
| get_profound_data_list | — | not found; dead |
| is_acquired_profound (class) | — | not found; dead (Avatar#is_acquired_profound has no caller) |
| get_defeat_user_data | — | not found; dead |
| is_defeat_boss | — | not found; dead |
| get_found_user_data | — | not found; dead |
| get_profound_avatar_list | — | not found; dead |
| get_profound_avatar_num | profound.rs:982 (+ AvatarBrief::get_friend_avatar_ids 712) | DIFF (F3) |
| get_avatar_check_list | profound.rs:1009 | same |
| get_avatar_battle_list | profound.rs:1019 | same |
| get_avatar_profound_for_id | profound.rs:1029 | same |
| is_defeat? | profound.rs:1061 | same |
| is_vanished? | profound.rs:1081 | same |
| is_new? / inprogress / is_solve? / is_failed? / solve / fail / give_up / is_not_end? | profound.rs:1090-1143 | same |
| reward_ready / reward_ready? / reward_already / reward_already? | profound.rs:1145-1161, 1328 | same |
| get_chara_cards_damages | profound.rs:1163 | same |
| set_deck_idx | — | not found; dead (no caller) |
| update_battle_count | profound.rs:1168 | same (nil edge F7) |
| update_score | profound.rs:1178 | same (nil edge F7) |
| update_damage_count | profound.rs:1201 | same |
| update_defeat | profound.rs:1221 | same |
| update_chara_damage | profound.rs:1237 | dead in Ruby (no caller) |
| get_finish_ranking_notice_str | profound.rs:1252 | DIFF low (F11) |
| boss_battle_finish | profound.rs:1308 | same (nil profound_id edge prints "0" vs "") |
| check_get_reward | profound.rs:1325 | same |
| set_btl_result_notice | profound.rs:1346 + 1366 + live_avatar_profound.rs:583-588 | same (accumulating suffix quirk kept) |
| get_reward | live_avatar_profound.rs:593 `prf_get_reward` | same |
| rank_cache_get/set/delete | profound.rs:1376-1395 | same |
| init_ranking | profound.rs:1398 | same |
| get_filter | — | not found; dead |
| get_score_filter | profound.rs:1409 `score_list` | same |
| get_dmg_ranking | profound.rs:1423 | same |
| get_arrow_set | profound.rs:1453 | same |
| get_order_ranking_id | profound.rs:1466 | same (only default args used) |
| create_arrow | profound.rs:1480 | same |
| all_cache_delete | profound.rs:1516 | same (one service per process, so the static str-key set matches @@prf_ranking_str_set) |
| get_ranking_str | profound.rs:1537 | same (nil score edge) |
| arrow_cache_delete | — | not found; dead |
| last_ranking | profound.rs:1568 | same |
| get_self_rank | profound.rs:1581 | same |
| get_treasure_rank | profound.rs:1595 | same |
| get_avatar_treasure_rank | profound.rs:1621 | same |

### model/profound_log.rb
| Ruby def | Rust | Status |
|---|---|---|
| set_damage | profound.rs:1704 | same |
| get_start_boss_damage | profound.rs:1745 | DIFF low (F5, nil chara_no/damage) |
| get_all_damage | profound.rs:1766 | same |
| get_now_damage | profound.rs:1782 | same |
| get_profound_damage_log | profound.rs:1810 | same |
| get_chara_ranking | merged into 1822 | same (only reached via _no_set) |
| get_chara_ranking_no_set | profound.rs:1822 | same |

### model/profound_comment.rb
| set_comment | profound.rs:1874 | same |
| get_comment | profound.rs:1898 | same |

### Avatar methods used by the raid controller (live_avatar_profound.rs)
send_prf_info (124) same; is_vanished_profound (178) same; get_prf_inv_num (190) same; set_new_prf_inv_notice (205) same; new_profound_inventory_check (222) same; profound_vanish_check (367) same; profound_start_set_up (391) same apart from the RNG source of `AI.chara_card_deck(0)` (F10); profound_duel_start (454) same (deck_idx arg unused in Ruby too); check_raid_btl_cnt_record (475) same; profound_duel_finish (487) same, NameError on a foreign inventory kept; resend_profound_inventory (559) same; check_profound_reward (576) same; get_profound_tresure (641) same; get_profound_rank (654) same.

---

## Findings

### F1 — `do_logout` raises when another player defeated the boss; Ruby stops cleanup there, Rust carries on (MEDIUM-HIGH, CONFIRMED divergence; consequences partly LIKELY)

Ruby `controller/raid_controller.rb:680-723`:
```ruby
if @prf_inv
  if @prf_inv.profound.is_defeat?
    all_damage = ProfoundLog::get_all_damage(@prf_inv.profound_id)
    if all_damage >= @prf_inv.profound.p_data.get_boss_max_hp
      defeat_avatar = Avatar[@prf_inv.profound.defeat_avatar_id] if ... != 0
      if defeat_avatar
        @prf_inv.boss_battle_finish
        err = defeat_avatar.profound_duel_finish(@prf_inv) if defeat_avatar
        @prf_inv.profound.set_losstime
  ...
delete_connection
if @duel ... @duel.exit_game; sc_error_no(ERROR_GAME_QUIT) ... @duel = nil end
@avatar = nil; @prf_inv = nil; ...
```
`model/avatar.rb:2232-2238`: `profound_duel_finish` runs `unless inv&&inv.avatar_id == self.id; ret = ERROR_PRF_INV_IS_NONE`. `ERROR_PRF_INV_IS_NONE` is defined nowhere, so this raises NameError. `@prf_inv` belongs to the logging-out avatar, so the check fails whenever `defeat_avatar` is a different player.

Rust `services/raid.rs:1103-1106` raises the same error (`profound_duel_finish` bails at live_avatar_profound.rs:488-490). But `leave` (raid.rs:1122-1144) only logs it and then always runs online.delete, `stop_ticker`, `conn.world.take()` plus `sc_error_no(ERROR_GAME_QUIT)`, clears `prf_inv`, `boss_name` and `finished_duel_type`, and closes the connection.

When it triggers: player A is in a boss duel (`@prf_inv` set) and player B lands the killing blow, so `defeat_avatar_id = B` and the logs reach max HP. A then disconnects, logs out or is pushed out before A's own duel reaches the next phase handler and finishes. A duel waiting on A's input is in exactly this state.

What Ruby does next:
- **unbind path**: `delete_connection` ran first. The exception is rescued with `puts`. The MultiDuel is never `exit_game`d, and `@avatar` and `@prf_inv` stay set, so the duel keeps running from `MultiDuel.update`. At the next phase, `boss_duel_finish_check` sees DEFEAT, so the duel ends with RESULT_WIN. `duel_finish_handler` then runs for the disconnected player: exp and gems (`set_exp`/`set_gems`), `combine_weapon_passive_cnt_update`, `check_profound_reward`/`get_reward` with notices, and achievement checks. This last part is LIKELY, because it depends on the duel moving on without client input. In Rust the world is dropped, so that duel's exp and gems are never granted.
- **logout() path** (Logout command, `check_connection`, exit): the exception escapes `ULServer#logout` before `close_connection`, so the socket stays open. When it later unbinds, `do_logout` runs again and repeats `boss_battle_finish`, which rewrites the `profound_btl_fin_notice_*` cache entry and wipes the rank suffixes stacked up by `set_btl_result_notice`.
- **pushout path** (`ulserver.rb:187-195`): the old connection's `logout` runs synchronously inside the new connection's `login`. The exception aborts the new login, so no `regist_connection`, no `login_cert` and no `do_login`. Rust sends `Control::PushOut` and finishes the new login straight away (raid.rs:1192-1206).
- In every path Ruby skips `combine_weapon_passive_cnt_update` and `achievement_check(PRF_ALL_DMG_CHECK_IDS)`. Rust skips them too, because of the `?`.

### F2 — What a raid listener exception does to the duel loop (MEDIUM, LIKELY)

Ruby `raid.rb:39-45`:
```ruby
EM::PeriodicTimer.new(0.3, proc { begin MultiDuel.update rescue => e ... end })
```
and `rule/multi_duel.rb:20-22` `@@current_list.each{ |a| a.update }`. Listener code such as `set_damage_log`, `send_damage_handler` and `boss_duel_finish_check` runs inside `event_resume`. If one of them raises (a DB error, or nil boss name, avatar name or damage), the exception:
- abandons the current phase function partway (the context entry stays `:active`, see `rule/context.rb:99-113`), and
- skips `update` for every duel after that one in `@@current_list` for that tick. A deterministic error repeats every tick and stalls the other players' duels on the same Raid process.

Rust `services/raid.rs:213-227` (`step`) records the first error in `st.err`, mutes the remaining raid listeners for that run, and lets the duel engine finish the phase normally. `run` (601-617) returns the error, which is logged per connection (net.rs:289), and other connections are unaffected. In particular `reset_buff_data_handler` skips cure/`sc_entrant_cured_event` (raid.rs:268-275), `chara_ranking` returns `[]` (460-467), and `send_damage_handler` skips the damaged/healed event. The two sides behave differently, and only Ruby's failure leaks into other players. Only reachable with corrupt or NULL data or DB failures.

### F3 — `get_friend_avatar_ids` with a friend player who has no avatar (MEDIUM, LIKELY)

Ruby `model/avatar.rb:2088-2099` with `player.rb:350-358`:
```ruby
other_avatar = other_player.current_avatar if other_player   # Avatar.new(...) (unsaved, id nil) when the player has no avatars
ids << other_avatar.id
```
So Ruby adds `nil` to the list. `profound_inventory.rb:126` then does `exclude([[:avatar_id,friends_list]])`, which becomes `avatar_id NOT IN (…, NULL)` and matches no rows, so `get_profound_avatar_num` returns 0 and the member limit check in `get_profound` always passes.

Rust `db/profound.rs:712-727`:
```rust
let av = match other { Some(o) => Self::current_of(pool, o).await?, None => None };
ids.push(av.ok_or_else(|| nil("id"))?.id);
```
For a friend player with no avatar row this raises. `get_profound` and `get_profound_avatar_num` then fail with an error and no inventory is created (no error code goes to the client). Ruby creates the inventory and ignores the member limit. Scenario: the finder of a vortex has a FriendLink (TYPE_FRIEND) to a player who never created an avatar, for example through an invitation, and someone joins by hash. The reverse case, where the Player row is missing, raises in both (Ruby on `nil.id`); Rust falls back to reading `avatars` by player_id, so it does not raise if orphan avatars exist.

### F4 — Treasure list and master-data caching removed (LOW, CONFIRMED)

Ruby `model/profound_treasure_data.rb:45-79` caches `prf_level_#{lv}_treasure_list` in CACHE for 24h. Rust `db/profound.rs:235-266` reads the DB every time. Ruby `ProfoundData` uses `plugin :caching` (memcached, 1h default) for `p_data` lookups, and `CpuCardData`/`CharaCard` (boss name and HP) go through cached `[]` too. Rust reads the DB directly. Effect: after an operator edits `profound_treasure_datas` or `profound_datas` while running, Rust uses the new values at once, while Ruby keeps rewarding and timing with the old ones for up to 24h or 1h. Also in `get_level_treasure_list`: a RANK row with NULL `rank_min`/`rank_max` raises in Ruby (`nil..nil` is a bad range) but becomes rank 0..0 in Rust (`n(min)..=n(max)`).

### F5 — `get_start_boss_damage` with NULL `chara_no`/`damage` (LOW, edge)

Ruby `model/profound_log.rb:79-85` `dmg[log.chara_no] += log.damage`: NULL chara_no raises TypeError, and NULL damage raises "nil can't be coerced". Rust `db/profound.rs:1754-1760` uses `ruby_index(3, n(log.chara_no))` and `n(log.damage)`, so NULL counts as index 0 and damage 0 and the duel starts. The same NULL-as-0 substitution appears in `get_now_damage` (1795-1799) and `get_all_damage` (prf_id nil gives 0 instead of IS NULL). Only reachable with corrupt log rows; raid code always writes these columns.

### F6 — Boss buff with no `:limit` (LOW, UNREACHABLE)

Ruby `raid_controller.rb:418-422/502-506` evaluates `check_non_limit_buff(b_id) || now <= v[:limit]`. For a non-limit buff it calls `set_state_raid` and sends `sc_buff_on_event` before `(v[:limit] - now)` raises. Rust `raid.rs:246` evaluates `b.limit.ok_or_else(...)?` before the check, so nothing is applied or sent. Entries without `:limit` only come from `Profound#update_boss_buff`, which has no caller (its handler is empty), so this cannot happen.

### F7 — NULL integer columns on ProfoundInventory/Profound (LOW, edge)

Ruby raises NoMethodError on NULL for `self.score += …` (profound_inventory.rb:286), `btl_count += c` (270), `damage_count += d` (294), `self.score > 0` (372, raid_controller.rb:456/640, avatar.rb:1931), `inv.btl_count <= 0` (avatar.rb:2202), and `max_hp += cc.hp` with NULL hp (profound_data.rb:114). Rust uses `n()` = 0 everywhere (profound.rs:1171,1196,1213,1335; live_avatar_profound.rs:183,461; profound.rs:226). Schema defaults are 0, so this needs NULLs written outside the game.

### F8 — `refresh` of a deleted row (LOW, edge)

Sequel `refresh` raises `Sequel::NoExistingObject` when the row is gone. Rust `Profound::refresh` (profound.rs:348-353) and `ProfoundInventory::refresh` (904-910) silently keep the stale object. This matters only if an operator deletes a profound or inventory while a duel or listener holds it, e.g. `is_defeat?(true)` in `boss_duel_finish_check`.

### F9 — `make_profound_hash` time zone (LOW)

Ruby `profound.rb:74`: `Digest::MD5.hexdigest(Time.now.to_s+"profound"+rand(1024).to_s)[0..10]` uses process-local time (`Time.now`, not `.utc`, so e.g. "+0900"). Rust `profound.rs:383-388` formats UTC with "+0000". The hash input differs, but the value is random anyway, so this is not observable unless someone tries to reproduce hashes.

### F10 — RNG source for vortex creation and the random CPU boss deck (LOW)

Ruby uses the single process-wide `Kernel#rand` stream, the same one the duels consume, for `get_realty`, `q[rand(q.count)]`, `make_profound_hash`'s `rand(1024)`, `rand(PRF_MAP_ID_MAX)`, `rand(PRF_POS_IDX_MAX)` (in that order), and `AI.chara_card_deck(0)`'s `rand(4)` (ai.rb:27). Rust uses `thread_rng` for these (profound.rs:384,427-433; live_avatar_quest.rs:379; live_avatar_profound.rs:410), in a different order (hash last). It seeds a new `RubyRandom` per duel (raid.rs:760) instead of continuing a process stream. Ruby also consumes an extra `rand(0)` float when the data list is empty, which Rust does not. Not reproducible on either side, so this matters only for seeded comparisons.

### F11 — `get_finish_ranking_notice_str` builds the string unconditionally (LOW, edge)

Ruby `profound_inventory.rb:337-338` builds `"#{rank}&#{ava.name.force_encoding…}&…"` only `if count < FIN_VIEW_RANKING_NUM` or when the entry is the inventory's own avatar. Rust `profound.rs:1276` always formats `ava.name()?`. With 100 or more ranked entries and an avatar whose `name` is NULL past position 100, Rust raises where Ruby skips it.

### Notes (not counted as differences)
- N1: `set_btl_result_notice` keeps the Ruby quirk of appending each avatar's `_rank-score` to the cached param, so suffixes pile up across avatars (profound.rs:1342-1369).
- N2: `reset_buff_data_handler`'s `unset_boss_buff(b_id, v[0])` (value nil, so nothing is removed and expired buffs are re-applied with turn 0 every turn) is kept (raid.rs:255-259).
- N3: `duel_finish_handler` calls `@avatar.set_exp(tmp_exp, false)` and `set_gems(tmp_gems, false)` without refresh. Rust `set_exp`/`set_gems_f` always refresh (live_avatar_duel.rs:27-28,73-74). The avatar was refreshed a few lines earlier, so this only matters if another process writes exp/gems in that window. It belongs to the avatar port.
- N4: In Ruby, `get_friend_avatar_ids`/`FriendLink::get_link` never use the cache: the `unless`-on-its-own-line parses as `unless (link = …all)`. Rust always queries, which matches.
- N5: `ProfoundInventory#save_changes` port compares against the last saved snapshot, while Sequel tracks assignments. They differ only for an A→B→A assignment within one save (no such path in scope).
- N6: `cs_boss_duel_start` before login: both send `sc_error_no(ERROR_PRF_NOT_FINISHED)`.

## Coverage stats
- Ruby defs in scope: 151 (raid_controller 51, raid_server 3, profound 25, profound_inventory 54, profound_data 8, profound_log 7, profound_comment 2, profound_treasure_data 1), plus 15 Avatar profound methods used by the controller.
- Reviewed: 151/151 (100%).
- Not found in Rust: 16, all dead or empty. ProfoundData `data_version`, `refresh_data_version`, `version`, `get_data_csv_str`; ProfoundInventory `get_profound_data_list`, `is_acquired_profound`, `get_defeat_user_data`, `is_defeat_boss`, `get_found_user_data`, `get_profound_avatar_list`, `set_deck_idx`, `get_filter`, `arrow_cache_delete`; RaidController `update_boss_buff_handler` (empty); `get_chara_ranking`, merged into `get_chara_ranking_no_set`; `pushout`/`online_list`, handled by generic session code.
- Findings: High 0, Medium-High 1 (F1), Medium 2 (F2, F3), Low 8 (F4-F11).
