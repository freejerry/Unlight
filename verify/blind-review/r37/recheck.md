# Round 37 recheck: commit bbea24e (fixes for round 34)

Scope: `git diff eab6d9f bbea24e`, which touches 11 files (+177/−57). Every hunk was compared with Ruby app/server, and Sequel 4.49 behaviour was checked in scratchpad/gems/src/sequel-4.49.0. Facts confirmed for this round:
- `Model#refresh` clears `@associations`.
- `load_associated_objects` caches its result, including nil.
- **one_to_many loads set the reciprocal many_to_one.** Loading `@player.avatars` sets `avatar.associations[:player] = @player` (associations.rb:2439-2450 and 2366-2376, `set_reciprocal_to_self?` true for one_to_many).
- sqlite `literal_true` is `1` (`integer_booleans` defaults to true, shared/sqlite.rb:101).
- The sqlite boolean read conversion is `!%w'0 false f no n'+[0]).include?(s.downcase)`.
- `Dataset#limit` raises for an Integer below 1.

## 1. Hunk table

| # | Hunk | Target | Fixed like Ruby? | Reverse regression? |
|---|---|---|---|---|
| 1 | live_avatar.rs `apply_deck_reload`, `refresh_deck` | N1 | yes. Re-reads name, level, exp and status (`name_bin` reset, because the DB string is UTF-8 as after a Sequel refresh) and drops `cards`/`slots`, as `refresh` drops the deck's associations. A deleted row raises "Record not found" | none: called only right after `decks()`/`deck_at` (synced) |
| 2 | live_avatar_quest.rs `deck_has_chara` → `refresh_deck` | N1 | yes (quest_controller.rb:127 `cards` refresh; the second `cards` call there changes nothing) | none |
| 3 | quest.rs:424 `refresh_deck(pl_deck)` before the duel load | MultiDuel `deck1.cards`, `do_determine_session` `cards_id` (quest_controller.rb:169/190) | yes. Same deck object from the cached list, and nothing between `decks()` (:409) and :424 runs the engine | none |
| 4 | quest.rs:653 `refresh_deck(deck)` at the clear dialogue | quest_controller.rb:660-661 `cards.first` (the deck at `@current_deck_index`) | yes. Only the raise text differs when the deck is empty: Ruby names `charactor_id` (log line :660 runs first), Rust names `parent_id`. This was there before the commit and only reaches the log | none |
| 5 | achievement.rs `decks_snap`, `deck_ids`, `reload_deck`; `binder_id` reads the snap; `reset` clears it | N2 | yes for the main path: after `set_gems`' refresh, `land_clear` → `get_treasures_lit` (engine) → `binder_id` loads the snap, and the next `decks()` → `sync` adopts it (QUEST status) | see **R37-1** (the engine does not reuse an already-loaded LiveAvatar list) |
| 6 | `chara_card_deck_check` over the snap, `reload_deck` per deck index ≥1, break on match | achievement.rb:1663 (`cards_id` refresh) | yes: same list source, same refresh/raise, same skip of index 0, same break | R37-1 (theoretical) |
| 7 | `get_own_vanguard_card_id`: engine `refresh`, `deck_ids`, `reload_deck` | avatar.rb:2317 `duel_deck.cards` | yes: the refresh clears the snap, the list is loaded fresh and the deck refreshed, as in Ruby | none |
| 8 | live_avatar.rs `sync`: adopts the snap when `decks` is None, then applies `deck_reloads` by id | same object in Ruby | yes | none found (see §3) |
| 9 | live_avatar_quest.rs `deck_at_fresh` in `create_clear_log` | N3 | yes. `i.avatar` is a newly loaded Avatar (QuestClearLog many_to_one); its deck list and per-deck `cards_id` refreshes do not touch `@avatar`. The nil deck still raises at `cards.size` (quest_clear_log.rb:88) | none |
| 10 | `deck_at_fresh` in `allocated_treasure` | N4 | yes for every reachable case. For the theoretical reciprocal case see **R37-2** | none |
| 11 | scenario.rs: a nil `scenario` is memoized | N5 | yes (Sequel caches nil; dropped with `scenario_invs` on refresh) | none |
| 12 | achievement.rs `get_end_at` raises on a nil `set_end_type` (`split` on nil) | – | yes. Same position (inside `AchievementInventory.new`, before the save) in `check_new_achievement`/`unsaved_avatar_achievement_check`. The "", "N", "a:b:c" splits match (`splitn(2)` + `to_i`) | none |
| 13 | db/mod.rs `sequel_bool`; profound.rs `set_defeat_reward`, `found`, `defeat` | Sequel sqlite boolean read conversion | yes for attribute reads (raid_controller.rb:612/615, profound_inventory.rb:429/437, raid_data_controller.rb:184): 0 and 0.0 are false (`[0].include?(0.0)` is true), `0 false f no n` in any case are false, NULL stays nil | none |
| 14 | duel_load.rs and rule/live.rs `ec_of`: `filler` through the read conversion | – | not exactly: Ruby selects filler cards with SQL `EventCards.filter(:filler=>true)`, i.e. `filler = 1`, not the read conversion. See **R37-3** | unreachable with shipped data |
| 15 | match_log.rs and matching.rs: nil `rule`/`cpu_card_data_id` from CpuRoomData | `cpu_card_data_id` returns nil (`nil != ""`), `rule.to_s` "", `DUEL_AP[nil]` TypeError, `264 + nil` TypeError, `CpuCardData[nil]` nil | yes for create_room, room_info_str, normal_join and cpu_join (deck checks run before the nil index, as in Ruby) | **R37-4**: `cpu_quickmatch_join` raises before the deck checks (unreachable) |
| 16 | profound.rs `get_chara_ranking_no_set`: `rank_limit < 1` raises after the cache lookup | profound_log.rb:139-146 | yes (the raise is inside `unless ret`, the message matches) | none |

## 2. Status of the round-34 findings

- **N1 fixed.** `cs_quest_next_land` now reloads the quest deck's cached row, status included, after every `next_land`, whatever it returned. The two-step R31B-1 scenario (RaidData resets the status → two moves with no avatar refresh) now returns `ERROR_DECK_IS_ALREADY_QUESTED` on the second move, as in Ruby. The end-land `clear_quest_deck` sees the reloaded NONE and does not write.
- **N2 fixed.** The engine's binder, rare-card, deck-check and vanguard reads now load the owning avatar's deck list, and `sync` hands it to `LiveAvatar.decks` when that list is unloaded. The status stays as loaded (QUEST) until the next refresh. This covers chara-card and slot-card treasures (`get_chara_card`, `get_slot_card`, `*_lit`, `insert_card_inventory_opt`, `add_chara_card`), `get_own_card`, and the `chara_card_deck_check`/`get_rare_card_check` conditions.
- **N3 fixed.**
- **N4 fixed.** No reachable residual; see R37-2.
- **N5 fixed.**
- N6 (log level) was not addressed (unchanged; not in scope).

## 3. Deck-cache inventory after bbea24e

**`LiveAvatar.decks`**

Readers:
- Through `deck_at`: `quest_start` (:995), `duel_deck_cards` (refresh first), `next_land` (:1034), `deck_has_chara` (+`refresh_deck`), `clear_quest_deck` (:1183), the EVENT_CHARA_VOTE cost (:1322), quest.rs:650 dialogue (+`refresh_deck`), `send_prf_info` (Raid/RaidData/Data).
- Through `decks()`: `start_quest_duel` (quest.rs:409, +`refresh_deck`), `current_deck_row`/`duel_deck` (refresh first), `update_current_deck_index`, `update_deck_name`, `delete_deck`, `decks_num`/`create_deck`, combine.rs:1313/1316, the Lobby card and slot moves (live_avatar.rs:995-1198), `binder_cards`.
- Data's `lv.decks()` preload (Data never reads decks with deck_idx ≠ 0).

Fully dropped by:
- `apply_refresh` (every LiveAvatar refresh, including `duel_deck` and `delete_deck`);
- `sync_row` when the engine refreshed.

Updated in place by:
- `set_deck_status`;
- `refresh_deck` (new);
- `deck_reloads` applied in `sync` (new);
- the snap adopted in `sync` when unloaded (new);
- the `create_deck` push, `update_deck_name`, and card/slot moves.

**`Achievements.decks_snap` / `deck_reloads`** (new)

- Readers: `binder_id`, `chara_card_deck_check`, `get_own_vanguard_card_id`.
- Cleared by `reset` (engine `refresh`, LiveAvatar `apply_refresh`) and by `sync` (taken).
- Engines on other objects (`Achievements::new` in matching.rs:991, scripts.rs, regist.rs, live_avatar_quest.rs:1271/1523, `LiveAvatar::load` copies in player.rs:435, live_avatar_parts.rs:386/423, raid.rs:977/1152) discard their snap. In Ruby those are also separate objects (`Avatar[id]`, another player's avatar, the Auth `Player#current_avatar`).
- The only engine moved into a kept avatar is Data's login engine (data.rs:146-147). Its snap is dropped on the next `sync` (`decks` already loaded), and Data reads no deck status.

Other checks:
- Ruby `cards(false)` (avatar.rb:1410, Lobby `update_chara_card_deck`): Rust adds no refresh there.
- Raid `avatar_deck.cards_id` (raid_controller.rb:67): the deck comes from `duel_deck` (refresh first), so no extra refresh is needed. Rust already loads it fresh.
- Game, Match and Watch use `duel_deck` or fresh queries and never read `LiveAvatar.decks` without a refresh before.
- avatar.rb:3438 (EVENT_1408) is disabled (`TOTAL_EVENT_RANKING_TYPE_ACHIEVEMENT = false`).
- Stale-reload ordering hazard checked: a `deck_reloads` entry recorded before a LiveAvatar in-place change could overwrite it at the next `sync`. Every in-place change (`set_deck_status`, `refresh_deck`, `update_deck_name`, moves) comes right after a `decks()`/`deck_at` call, which syncs first, with no engine run in between (next_land: `update_quest_state` only; quest_start: `energy_use`, whose achievement checks never include cond 58 or a vanguard reload). Not reachable.

## 4. New findings

### R37-1 [low; UNREACHABLE in practice] The engine loads its own deck list even when the owning LiveAvatar already has one; Ruby shares one list

achievement.rs:1008 `deck_ids` reads the DB when `decks_snap` is None. It does not look at `LiveAvatar.decks`, and `sync` drops the snap when the avatar already has a list. In Ruby, `avatar.chara_card_decks` in achievement.rb:1665/1906 and avatar.rb:338 is the avatar's cached array.

Effect: the ids can differ only if a deck was created or deleted through another Avatar object after the list was loaded.
- `binder_id` / `get_rare_card_check` use only the first id, and the binder is never deleted, so they cannot differ.
- `get_own_vanguard_card_id` refreshes first.
- `chara_card_deck_check` (cond 58; achievement 58 is START for most avatars) runs only in unfiltered `achievement_check` calls:
  - In Quest and Raid those come only after `refresh` (avatar.rb:4434/4489), so both lists are fresh.
  - In Lobby (lobby_controller.rb:354), deck deletion happens on the same object, followed by a refresh. A deck created elsewhere (an item used in another server) starts empty and cannot satisfy the condition.
  - So the only visible difference would be Ruby's "Record not found" raise on a deck deleted elsewhere, and no path deletes decks outside the Lobby object.

No reachable scenario found. Recorded because the design differs from Ruby: one shared list in Ruby, two caches with a one-way hand-off in Rust.

### R37-2 [low; UNREACHABLE with shipped data] N4 residual: before the first `@avatar.refresh`, Ruby's `player.current_avatar` is `@avatar` itself

Quest `do_login` sets `@avatar = @player.avatars[0]`. Sequel's reciprocal then makes `@avatar.player` the same `@player`, whose `current_avatar` memo is that same array element. So until `@avatar` first refreshes, `TreasureData#get_treasure` (treasure_data.rb:96-97) reads:
- `@avatar.current_deck`: the column cached since the Quest login;
- `@avatar`'s cached deck list.

Rust `allocated_treasure` reads `current_deck` fresh (`refreshed_row`) and the list fresh (`deck_at_fresh`). That is correct after any refresh, when `self.player` is a newly loaded Player with its own `current_avatar`.

The pre-refresh window can be reached only through a no-enemy land: a won duel refreshes `@avatar` in `set_exp`/`set_gems` first. QuestLands.csv has 136 land rows with a cost-allocated treasure (allocation_type 1), all with a monster (0 with `monstar_no` 0). Unreachable unless operators add such a land. Then it would also need a Lobby `current_deck` change after the Quest login.

### R37-3 [low; UNREACHABLE with shipped data] Filler event cards: Ruby filters in SQL (`filler = 1`); Rust now applies the read conversion

event_card.rb:122 `EventCard.filter(:filler =>true).all` → `WHERE (filler = 1)`. sqlite `literal_true` is `1`, and the column has NUMERIC affinity, so text 't' stays text and does not equal 1.

duel_load.rs:113 (`sequel_bool`) and rule/live.rs:57 `ec_of` treat 2, 0.5, 't', 'true', 'yes' and similar as filler; Ruby treats them as non-filler. The filler pool then differs, and so do `get_random_filler_card` draws and the RNG stream.

EventCards.csv has only 0 (102) and 1 (3), so there is no difference with shipped data. Before this commit sqlx's bool decode agreed with `= 1` for integers, so the change is neither better nor worse for reachable data. The right model would be `filler = 1` (integer or real 1.0) as the test.

### R37-4 [low; UNREACHABLE: RADDER_CPU_POP_ENABLE = false, plus operator NULL data] `cpu_quickmatch_join` with a nil room rule raises before the deck checks

Ruby match_controller.rb:697-722 runs the penalty notice, then the `duel_deck` nil/empty check and `cards_invalid?` (each `sc_error_no(ERROR_NO_CURRENT_DECK)` and return), and only then `RADDER_DUEL_AP[@match.rule]`.

Rust matching.rs:1263-1266 raises "no implicit conversion from nil to integer" before `join_checks` → `deck_error`.

With an empty or invalid current deck, Ruby sends ERROR_NO_CURRENT_DECK and the CPU room is exited, while Rust raises. This needs a CpuRoomData row with a NULL rule, and the caller (`cpu_radder_match_update`, matching.rb:95) is disabled. normal_join and cpu_join keep Ruby's order.

## 5. Coverage and counts

- Hunks reviewed: 16 of 16 groups (all 11 files: achievement.rs ×6, duel_load.rs, live_avatar.rs ×3, live_avatar_quest.rs ×4, match_log.rs, mod.rs, profound.rs ×3, scenario.rs, rule/live.rs, matching.rs ×9, quest.rs ×2).
- Round-34 targets: N1–N5 all fixed (5/5). N4 has a theoretical residual (R37-2).
- Ruby deck call sites enumerated: `cards`/`cards_id`/`binder`/`duel_deck`/`chara_card_deck_check`/`get_rare_card_check` on Quest, Raid, RaidData, Lobby, Data, Game and Match avatars. Each maps to a Rust refresh/load at the same point, or to a fresh load where Ruby refreshes or uses another object.
- New findings: 0 high, 0 medium, 4 low (R37-1 to R37-4), all unreachable in normal play or with shipped data/constants. No reverse regression from the new loading was found.
