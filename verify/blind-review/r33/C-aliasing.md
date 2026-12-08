# Round 33 / C: object aliasing and shared mutable state (Ruby → Rust)

Reviewer theme: one object reachable through several paths, so that an in-place mutation made through one path (`<<`, `concat`, `delete`, `[]=`, `sort!`, `reject!`, attribute setters, `refresh`) shows through all the others. Each site was checked for whether Rust's copies (or its single storage) give the same visibility. I did not re-report R31A-1, R31B-1/2 or B30-1. I verified the language and library behaviour with Ruby 2.7.8 and with Sequel 4.49.0 from `scratchpad/gemhome` (see the end of section C).

Method. These sweeps were run over `app/server/src` (scripts in `scratchpad/c33/`):
1. `@@` class variables: every one was listed with a count of its uses.
2. Constants mutated in place (`CONST <<`, `CONST.concat`, `CONST[k] =`), plus locals assigned straight from a constant and then mutated.
3. Every `def` whose body mutates one of its own parameters (`parammut.rb`, 38 hits outside `rule/` and `chara_card.rb`, plus a second run over `rule/`, `chara_card.rb` and `duel_controller`).
4. Shared-default constructions (`Hash.new([])`, `Array.new(n, [])`), memoised `||=` ivars, and `def f(x = CONST)` defaults.
5. In-place mutators (`sort!`, `shuffle!`, `uniq!`, `reject!`, `map!`, `gsub!`, `sub!`, `delete!`, `concat`, `insert`) on objects that are not fresh locals.
6. Direct mutation of Sequel association arrays (`avatar_quest_inventories.delete`, `chara_card_decks <<`).
7. Two variables holding one model instance: `@avatar` vs `@player.current_avatar`, the duel's avatars, `@opponent_player`, a shared MatchLog, and Sequel reciprocal `many_to_one` objects.
8. Duel events whose return value is an internal object recorded for Watch (`evret.rb`). The Watch recording keeps live references in `@act_command` and marshals the whole array again on every `CACHE.set`.

## A. Sites and verdicts

| # | Ruby site | What is shared | Rust | Verdict |
|---|---|---|---|---|
| 1 | avatar.rb:4226 `is_daily_record_clear`: `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat(WEEK_QUEST_ACHIEVEMENT_CHECK_IDS)` | The constant itself grows by 7 on every call in the Game and Quest processes | live_avatar_quest.rs:1183 builds a new chained Vec | DIFF in object state only; nothing observable (C33-1, UNREACHABLE) |
| 2 | avatar.rb:2341-2350 `get_login_bonus`: `trs = EVENT_LOGIN_BONUS; trs << EVENT_LOGIN_BONUS` | The constant would come to contain itself | lobby.rs:372/381 has the flags off | same: `EVENT_LOGIN_BONUS_FLAG` and `PLUS_EVENT_LOGIN_BONUS_FLAG` are both false (locale_constants.rb_sb:70-71), so this is dead |
| 3 | avatar.rb:2291 `get_login_tower_bonus` `trs = TOWER_LOGIN_BONUS`, read only | — | lobby.rs | same |
| 4 | avatar.rb:441 `exchangeable?`: `Hash.new([])` then `nums[c.id] << c` (one default array for every key, no keys stored) | default array | not ported | dead: `exchangeable?` has no caller |
| 5 | chara_card_deck.rb:243-277 `@@CPU_DECK`: one CharaCardDeck object per CPU data, shared by every duel in the process. Its `card_inventories` cache is reloaded by each `cards`/`cards_id`/`mask_cards_id` (`refresh` clears associations, then `cards` loads them again) | the association snapshot | duel_load.rs:558-575, 830-864 `CpuDeckEntry.invs` is loaded once and never reloaded | **DIFF C33-2** (operator data only) |
| 6 | chara_card_deck.rb:243 `get_cpu_deck` falls back to a new object found by name when the cached object is empty | — | duel_load.rs:577 | same deck id |
| 7 | multi_duel.rb:44-94: `@cards1`/`@cards2` are the same Array objects as `Entrant#@chara_cards` and the AI's `@cards`/`@foeCards`; entrant.rb:398 `change_current_chara_card` and multi_duel.rb:147 `init_chara_card` write into them | one card array seen from three places | passives.rs:42-95: one `charas[side]` storage plus ghost slots; `unimplemented!` for an owner other than (1, 0) | same for reachable data (already in r3/feat-events-traps and 17-feats-d) |
| 8 | multi_duel.rb:52-58 1vs1: `event_cards1 << deck1.event_cards[0].flatten` (a nested array) | — | rule/deck.rs | outside this theme; same per earlier rounds |
| 9 | action_card.rb:351-369: one `c_num` hash shared by both players' `get_from_event_card` | counter shared across the two sides | deck.rs:264-279 shares one `num` | same |
| 10 | action_card.rb:374 `check_event_card_max(cards).reject!` on `cards1.flatten` (a fresh array) | — | deck.rs:252 | same |
| 11 | event_card.rb:117-124 `@@filler_cards`: the same EventCard objects are handed to every duel | the filler EventCard objects | rule/deck.rs | same: the duel never mutates EventCard rows (`init_event_card` acts on ActionCards) |
| 12 | feat.rb:479-494 `ai_card_check`: `owner.cards.clone`, then the `search_*` helpers `delete` from the clone | — | ai.rs | same |
| 13 | feat.rb:505 `ai_card_cond_gen`: `str.delete!("M0","E0","S0","A0")` mutates `f.condition` in place (it drops every `0`) | Feat row string | duel_load.rs:40, feat.rs:261 | same. The mutation comes after every other use of `f.condition` in that loop pass |
| 14 | feat.rb:200-236 the other generators: `match(str).to_a[0]` gives new strings, then `sub!` on those | — | — | no aliasing |
| 15 | combine_case / avatar.rb:498 `combine_case_set.concat(c.card.combine_cases)` | concat into a local | lAI | same |
| 16 | avatar.rb:484 `combine(inv_id_list)`: `shift` on the caller's list, which comes from a fresh `split` | — | — | same |
| 17 | chara_card_deck.rb:97 `get_slot_card_inventory(list)`: `delete` on the caller's local `set_id_list` | — | — | same |
| 18 | profound.rb:121 `search_profound(cond)`: `cond[:rarity]=` on fresh hash literals | — | — | same |
| 19 | quest.rb:310 `solve`: works on clones | — | — | same |
| 20 | profound_inventory.rb:380-392 `set_btl_result_notice`: `prm[:param][0] +=` on the cached params, then writes them back with `CACHE.set`, so each avatar's rank piles up | the cached notice params | profound.rs:1426-1455 | same (modelled) |
| 21 | profound_inventory.rb:461-598 `@@prf_ranking_str_set` (per process) | key set | profound.rs:884; one process per service (main.rs) | same |
| 22 | avatar.rb:1914/2059/2671/2717 `@@playing_prf_hash` (the cache key is never populated, so it is rebuilt on every call) | class variable | live_avatar_profound.rs:48, 332, 567 | same |
| 23 | friend_link.rb:56-66 `@@link_cache` plus the `unless`-newline cache that is never written | — | social.rs:375-392, profound.rs:798 | same |
| 24 | part_inventory.rb:66-82 plus avatar_part.rb:122-135: `attach(self.avatar)`. The Sequel reciprocal makes `self.avatar` the same object as `@avatar` for inventories reached through `@avatar.part_inventories`; `cs_part_drop` passes a stale `PartInventory[id]` whose `.avatar` is a new object, so the detach effect is applied twice | the avatar object, or a second copy | live_avatar_parts.rs:1-8, 368-392 (a separate `LiveAvatar::load`) | same (modelled) |
| 25 | avatar.rb:3456-3462 `quest_all_out`: `avatar_quest_inventories.each { … .delete(a) }` (deleting while iterating skips the next entry) | association array | avatar.rs:561-581 | same (modelled) |
| 26 | avatar.rb:3089, 4849 `avatar_quest_inventories.delete` outside a loop, then `refresh` | association array | live_avatar_quest | same |
| 27 | avatar.rb:1282 `create_deck`: `chara_card_decks << d` | association array | lA (B30-1 context) | known (B30-1, R31) |
| 28 | game_controller.rb:21-24, 48: `@opponent_player.match_log = @match_log` gives both controllers one MatchLog object, and each `finish_match`s it | the MatchLog | game.rs: `side.match_log` id → one `st.logs` entry | same |
| 29 | game_controller.rb:48/60/285: the duel's avatars are each controller's `@avatar` (`= @player.current_avatar`); `finish_game#set_result` and `duel_energy_use` act on them | the avatar objects | game.rs:609-650 `apply_results` on `st.sides[c].avatar`, then `flush` per side | same |
| 30 | game_controller.rb:194 `opponent_player.player.current_avatar.level`: the peer's in-memory avatar, before or after its own finish handler | the peer avatar | game.rs:694-698 reads the peer side's `LiveAvatar.row.level`, same handler order (side 0 then 1) | same |
| 31 | game_controller.rb:256-266 the winner name from `@player.current_avatar` / the peer's avatar | — | game.rs:730-745 | same |
| 32 | quest/raid/raid_rank/raid_chat/raid_data `@avatar = @player.avatars[0]` or `current_avatar` | one object (association cache plus `@current_avatar` memo) | per-connection LiveAvatar | same (r25, r30 A-9) |
| 33 | player.rb:350-362 `current_avatar` memoises an unsaved `Avatar.new` when the player has no avatar | memo | Auth only (player.rb:169); Match room snapshot matching.rs:668-690 | same |
| 34 | match.rb:198-249 `room_info`: `player_array` holds `Player[id]` objects whose `current_avatar` is memoised, and `current_cards_ids` refreshes that memo | the room's Player objects | matching.rs:109-114, 655-735 | same (modelled) |
| 35 | match.rb:153-158 `room_from_player_id` asks `Channel.channel_list[ch]`, which is not the `server_channel` instance, so its `room_list` is always empty | two Channel instances of one row | matching.rs:13-15 | same (modelled) |
| 36 | channel.rb:113-123 `@room_list ||=` / `@player_list ||=` on `server_channel` | memo | matching.rs `State.rooms/player_list` | same |
| 37 | game_controller.rb:326 `Channel::channel_list[id].penalty_type` (boot snapshot) | class-level Channel | game.rs:186, 317 (read at start) | same |
| 38 | match_controller.rb:225-258 `radder_matching_start`: `tmp_list = list.clone` is shallow, so `v[:started] = true` writes through to `@@radder_match_waiting_list` | the inner hashes | matching.rs:1273+ | same (09, r10, r28) |
| 39 | match_controller.rb:287-327 module-level `@match` kept across ticks | module ivar | matching.rs:288 `cpu_match` | same |
| 40 | ulserver.rb:221-224 `@@check_list[t] << self` (a connection registered twice is listed twice) | class list | session.rs:41-60 | same (modelled) |
| 41 | chatserver.rb:22-44 plus chat_controller.rb:105-150: `@@channel_list[4]` mixes player-id keys (connections) with room-id keys (hashes) | one hash, two kinds of value | chat.rs:47-110 `Key`/`Member` | same (modelled) |
| 42 | global_chat_controller.rb:70-205 `@@recipient_list`, `@@help_key_list`, `@@sending_key_list` (`@@sending_key_list = send_list_candidate`, where the candidate is a fresh `keys` array) | class lists | global_chat.rs | same |
| 43 | reward.rb:84-97, 403-407: `GENRE_ODDS.dup` (shallow, Integer values); `@current_genre_odds = @genre_odds` is an alias until `select_genre` does `.dup` | — | rule/reward.rs | same: nothing mutates it in place before the dup |
| 44 | chara_card.rb:250-265 per-card `@status` arrays are built fresh (no shared template) | — | chara.rs | same |
| 45 | entrant.rb:116-119 `@field_status` built fresh | — | — | same |
| 46 | chara_card_slot_inventory.rb:361-618 `@combine_* ||=` memo that survives `refresh` | memo | r17 C-cache | known/same |
| 47 | Watch recording, duel_controller.rb:1636 → watch_duel.rb:84-107: `@act_command` keeps references and every `CACHE.set` marshals it again | args recorded earlier | duel_ctrl.rs:239-262, watch_duel.rs:60-90 (JSON snapshot at record time) | same: every recorded argument is a scalar, a fresh literal array, a `join`ed String, or a `clone` (multi_duel.rb:362, 417-418). I checked each of the 141 call sites against `evret.rb`. `start`→`@result` and `change_initiative`→`@initi` are not recorded with their `ret` (`one_to_one/three_to_three_duel_start_handler` record `()`), and `set_initiative` assigns new arrays |
| 48 | duel_controller.rb:171, 1128-1146, chat_controller.rb, watch_controller.rb:217 `force_encoding("UTF-8")` in place on avatar names and on constant message strings (`SPECIAL_MESSAGE_SET[mess]` when `arg` is nil) | encoding flag of shared Strings | — | no effect: the strings are already UTF-8 (source encoding). The avatar-name case is in r7/send-fields |
| 49 | rule/event/event.rb `@@init_list`, `@@hook_removers`, `@@event_removers` (class-definition metaprogramming) | — | rule/event.rs | same (12-duel-core) |
| 50 | ai.rb:15-41 `@@current_list`, `@@init` (`AI.init` looks up decks 0-3 once) | — | duel_load.rs:486-497 `ai_init` | same |
| 51 | profound_inventory.rb:602-625 plus raid_rank_controller.rb:11 `@rank_prf_inv` kept per connection | memo | raid_data.rs:39-40, 356, 416 | same |
| 52 | achievement.rb:1562 `halloween_check`: `v.sort!` on the condition parameter | — | achievement.rs | same: `r_list & v` keeps `r_list`'s order, so the in-place sort cannot change the result |
| 53 | avatar.rb:4953 `ret.sort!` on fresh `Scenario.get_scenarios`/scenario lists | — | — | no aliasing. Sort stability is another theme |
| 54 | combine_weapon_card_inventory.rb:113-135 `set_param[:passive_id].concat` on a fresh literal | — | — | same |
| 55 | raid_data_controller.rb:45 `id_list.concat(new_ids)` on a local | — | — | same |
| 56 | constants: `def f(x = CONST)` defaults (avatar.rb:5252 `ba_name = QUEST_PRESENT_AVATAR_NAME_NIL`, etc.) | the default object | — | same: no callee mutates them |

Totals: 56 sites. 1 is a new behaviour difference (C33-2, operator data only). 1 is a state-only difference with nothing observable (C33-1). 3 are dead or switched off by a flag (#2, #4, plus the tower-bonus read in #3, which is read-only). The other 51 are the same; 17 of those depend on quirks that the port models on purpose.

## B. Findings

### C33-2 [low, operator data only; CONFIRMED code difference] The `@@CPU_DECK` object's `card_inventories` are reloaded on every duel in Ruby but frozen at first load in Rust

- Ruby, chara_card_deck.rb:243-251 (`get_cpu_deck`) returns the **same** process-wide object `@@CPU_DECK[ccd_id]` to every duel:
  ```ruby
  if @@CPU_DECK[ccd_id]&&@@CPU_DECK[ccd_id].card_inventories.length>0
    @@CPU_DECK[ccd_id]
  ```
  Every duel then calls `deck.cards` on that object (multi_duel.rb:46/62 `deck2.cards`; also `mask_cards_id` at game_controller.rb:77/87, and `cards_id`). `cards` runs `refresh` (chara_card_deck.rb:66), and Sequel 4.49 `_refresh_set_values` does `@associations.clear` (associations.rb:2345-2346). It then loads `self.card_inventories` again (:67). So the shared object's `card_inventories` cache always holds the rows as they stood at the last duel built from it. Two later reads use that cache:
  - the `length > 0` existence test above, which Game, Quest and Raid all go through;
  - avatar.rb:2160-2183 `profound_start_set_up`: `unless boss_deck&&boss_deck.card_inventories.length > 0` → `ERROR_PRF_BOSS_NOT_EXIST`, and `boss_name << ci.chara_card.name` for each `boss_deck.card_inventories`. raid_controller.rb:42 stores that as `@boss_name`, and :380, :466-468, :487 write it into `ProfoundLog::set_damage` rows and into the boss-damage notice.
- Rust, duel_load.rs:558-575 (`cpu_deck_id`) and :860-864 (`cpu_deck_card_inventories`) answer from `CpuDeckEntry.invs`. That field is written only at duel_load.rs:833 (boot, kept decks) and :568 (first lookup of a created deck), and nothing writes it again: `load_deck` and `deck_cards_id` do not touch it. The code comment says "the kept object loads its inventories once and answers from them after that", but Ruby's `cards` refresh replaces that snapshot on every duel. Users: quest.rs:313 (length test), game.rs:996 and watch.rs:1551 (through `cpu_deck_id`), and live_avatar_profound.rs:427-461 (`boss_name` and the boss-existence test).
- Concrete scenario (Raid server, operator edits CPU deck rows while it runs):
  1. The Raid server boots. "Monster: 7" holds inventories (ci1→CharaCard 501, ci2→502, ci3→503).
  2. Player A starts a raid on a profound with `core_monster_id = 7`. Both versions give boss_name `[n501, n502, n503]`. Ruby's `MultiDuel.new` then calls `boss_deck.cards`, which refreshes and reloads the snapshot.
  3. The operator runs `UPDATE card_inventories SET chara_card_id = 504 WHERE id = ci1`.
  4. Player B starts: Ruby's boss_name is still `[n501, …]` (the snapshot from step 2), and its duel reloads the snapshot to `[504, …]`.
  5. Player C starts. Ruby: boss_name `[n504, n502, n503]`, so `ProfoundLog::set_damage(..., boss_name = n504, ...)` writes `n504` into the profound_logs row and the damage notice. Rust: still `[n501, …]` (the boot snapshot) for the life of the process. The fought cards are 504 in both versions; only the logged name differs.
  - The same mechanism with `DELETE FROM card_inventories WHERE chara_card_deck_id = <Monster: 7>`: once one more duel has reloaded the snapshot, Ruby answers later `cs_boss_duel_start` with `sc_error_no(ERROR_PRF_BOSS_NOT_EXIST)` through the name fallback (its new object is empty). Quest skips the encounter (`card_inventories.length>0` false → `land_clear`). Rust keeps the non-empty boot snapshot, so on every attempt it goes on to duel set-up with an empty boss deck. That set-up fails, as Ruby's own first duel after the deletion does (`@cards2[0].init_event` on nil); I did not trace the exact Rust error path.
- Only operator writes to a CPU deck's `card_inventories` can trigger this. A client cannot. When another process re-runs `initialize_CPU_deck` (a restart after a `cpu_card_datas` change), the old deck row is deleted, and both versions raise in `cards`'s `refresh` (Rust models that raise). So that path does not trigger it.
- Confidence: high that the code differs (I re-read both sides and the Sequel source); low impact.

### C33-1 [low; UNREACHABLE (no observable output)] `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS` grows on every daily-record check in Ruby

- Ruby avatar.rb:4226: `check_list = WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat(WEEK_QUEST_ACHIEVEMENT_CHECK_IDS)`. `concat` mutates the constant and returns it. Ruby 2.7.8 run: call 1 gives `same_obj=true size=14 uniq=14`, call 2 gives `size=21`, call 3 gives `size=28`. Every element is a duplicate of the 14 ids.
- Rust live_avatar_quest.rs:1183 chains the two arrays into a new Vec each time.
- It is reached through `week_record_clear_check` from game_controller.rb:210 (Game process) and avatar.rb:3061 `quest_delete` ← `quest_all_clear` (Quest process only). The constant is used only for `include?` there. `all_week_record_check`, the one place where the constant's length and order matter (`check_list.first`, `each_with_index`, `check_list.last`), runs only in the Lobby process (lobby_controller.rb:97, 912), whose constant is never mutated. So no packet or DB row differs. The only effect is unbounded memory and CPU growth in a long-running Game or Quest process (7 Integers per player-match win or quest clear).

## C. Residual gaps and notes

- I checked the Sequel facts against the gem (`gemhome/gems/sequel-4.49.0`): `refresh` clears the association cache (associations.rb:2345-2346), and a `one_to_many` load sets the reciprocal (the basis of #24). Rust already models #24.
- Ruby 2.7.8 checks (`scratchpad/c33/demo.rb`):
  - `concat` aliasing: C33-1.
  - `Hash.new([])`: `nums.keys == []`, and `nums[99]` returns every pushed element (#4, dead).
  - `trs = CONST; trs << CONST` makes the constant contain itself (#2, flag off).
  - `"S10A20M0".delete!("M0","E0","S0","A0")` gives `"S1A2M"` (#13).
  - A shallow `Hash#clone` writes through to the original's inner hashes (#38).
- I found no client-reachable aliasing difference. The Rust port explicitly models nearly every Ruby aliasing quirk I enumerated: reciprocal objects, the stale `PartInventory`, deletion while iterating, the two Channel instances, the duplicate check-list registration, the mixed chat channel, the accumulating notice params, and `@@playing_prf_hash`.
- Not exhaustively traced: every one of the ~26k lines of `chara_card.rb` feat bodies for arrays obtained from `owner`/`foe` accessors and mutated (for example `foe.cards.delete(c)` in `steal_deal`). Those are engine-internal: Ruby and Rust both have one owner per array, and the feat rounds (r3, 14-17) compared them. I only checked the cross-object cases (#7, #9-#12, #44-#45, #47).
- Sort-stability and `sort!` ordering on fresh arrays (#53) belong to another theme and were not examined here.
