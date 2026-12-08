# Round 34 recheck: commit 9566c25 (fixes for round 31)

Scope: `git diff 4bc915a 9566c25` (11 files, 165 lines) compared with Ruby app/server, focusing on the new Sequel-style caches. Sequel 4.49 behaviour was checked in gems/src/sequel-4.49.0:
- `Model#refresh` → `_refresh_set_values` clears `@associations`.
- `[]=` marks a column changed only when the typecast value differs.
- `load_associated_objects` caches the result, including a nil many_to_one.

## 1. Hunk table

| # | Hunk | Round-31 finding | Fixed like Ruby? | New staleness? |
|---|---|---|---|---|
| 1 | live_avatar.rs: `DeckRow.status` loaded by `decks()`; live_avatar_items.rs:656 pushes `status` read back from DB on `create_deck` | – | same: Sequel `save` re-reads the new row, and `decks_num` already loaded the list before `<<` | none |
| 2 | live_avatar_quest.rs `deck_at` → cached `decks()` | R31B-1, R31B-2, R31B-3 | partly: see **N1** and **N2** | **N1**, **N3**, **N4** (new callers now read the cache) |
| 3 | `set_deck_status` updates the cached DeckRow | (Ruby `deck.status = X; save_changes` on the cached object) | same: change check is `was == status` like `[]=`; the cache is set before the write, as in Ruby where the value stays on the object even if `save_changes` raises | none |
| 4 | `duel_deck_cards` refreshes first | – | same as `duel_deck` (avatar.rb:433 `refresh`) | none |
| 5 | `deck_has_chara`: raises "Record not found" when the cached deck row is gone | R31B-1 (deleted deck) | same raise as `CharaCardDeck#cards` → `refresh` | **N1**: Ruby's `cards` also reloads the deck's `status`; Rust does not |
| 6 | `clear_quest_deck` from the cache | R31B-1 | same object as Ruby | **N1** (end-land variant) |
| 7 | `send_quest`: Xmas part check from `ach.part_inventories()` after `sync` | C31-1 | fixed. `equiped?` (avatar_id≠0 and `used & 1 == 1`, `nil & 1` false) is reproduced; avatar_id is always self on the cached rows | none. The cache is dropped by `Achievements::reset` (engine refresh, `LiveAvatar::apply_refresh`). It is loaded only by `parts_dupe_check` (refresh then load, as in Ruby) and `send_quest`. `get_part` inserts without touching it, like Ruby's `PartInventory.new`. No Quest path changes part rows on the same avatar |
| 8 | achievement.rs `parts_dupe_check` over the cached list | – | same | none |
| 9 | scenario.rs: `scenario_invs` cache plus per-inventory `scenario` memo, `sync` first | C31-2 | fixed for the inventory list and for non-nil scenarios | **N5** (a nil `scenario` is cached in Ruby, looked up again in Rust) |
| 10 | live_avatar.rs: `scenario_invs` dropped in `apply_refresh` and in `sync` | – | matches association clearing on refresh. No server writer of scenario_inventories exists | none |
| 11 | social.rs `friend_list`: re-reads each link by id; a missing one gives 0 and logs | C31-3 | fixed (log level only: **N6**) | none (per call, no cache) |
| 12 | data.rs: `conn.live` kept from `do_login`; `refresh` on the apology path; `decks()` and `ach` moved in at the end; reset on logout; reloaded on `cs_create_avatar_success` | R31A-1 | fixed. `ach` keeps the inventories `get_achievement_info_set` loaded, and its `refreshed`/`pending_row` from `info_set()` gives the post-login row at the first `sync`, like Ruby's refresh in `get_achievement_info_set`. The `lv.decks()` preload is a no-op: Ruby's later refresh drops decks, and Rust's next `decks()` → `sync` drops them too. Data never reads decks (new inventory `deck_idx` defaults to 0) | none found (see §3) |
| 13 | live_avatar_duel.rs `set_exp_r`, `set_gems_fr`; raid.rs passes `false` | R31A-2 / R31B-4 | fixed; nothing else changed in set_exp/set_gems | none |
| 14 | quest.rs `start_quest_duel` uses the cached list | R31B-1 (`:171`) | same as `@avatar.chara_card_decks[deck_index]` | none |
| 15 | matching.rs: `bp: Option<i64>`; mixed nil/Integer list raises before sorting; `-` on nil raises with Ruby's messages | nil ladder bp note | fixed. A correct comparison sort must compare two adjacent output elements, so a mixed list always meets a nil/Integer pair, and `<=>` returning nil raises "comparison of Array with Array failed". All-nil lists sort by check_val; `nil - nil` / `Int - nil` messages match; the raise comes before any mutation, as in Ruby. `cpu_radder_matching_check` has the same sort but is disabled (`RADDER_CPU_POP_ENABLE = false`) | none |

## 2. Status of the round-31 findings

- **R31B-1**: partly fixed. The Quest deck list and status now come from the avatar's cached list. Two gaps remain:
  - **N2**: Ruby loads the list in places where Rust's achievement engine reads it fresh without filling `LiveAvatar.decks`. This covers round 31's own example when the land has a card treasure.
  - **N1**: Ruby re-reads the cached deck's status through `cards`; Rust does not.
- **R31B-2**: fixed for RaidData/Raid `send_prf_info(…, false)`. The list is loaded lazily at the same `send_prf_info`. Every Ruby refresh in the resend/reward/notice paths has a Rust `refresh` or engine refresh followed by `sync`, which `decks()` runs first. Ruby's other RaidData loads (binder in `get_profound_tresure`) are followed by `write_notice` (refresh) in `get_reward`.
- **R31B-3**: fixed (`send_prf_info` now fills the list that `update_current_deck_index` uses). Residual edge: same class as N2 (achievement rewards in Raid that load `binder` with no refresh after).
- **R31A-1**: fixed.
- **R31A-2 / R31B-4**: fixed.
- **C31-1**: fixed.
- **C31-2**: fixed (except N5).
- **C31-3**: fixed (log level, N6).
- **nil ladder bp**: fixed.

## 3. New findings

### N1 [medium; CONFIRMED code difference; regression from this commit; same trigger as R31B-1] `cs_quest_next_land` refreshes the cached deck object in Ruby (`cards`), so its `status` is re-read; Rust's cached `DeckRow.status` stays stale

Ruby quest_controller.rb:126-127, run after every `next_land` (whatever it returned):
```ruby
ret = @avatar.next_land(current_inv, deck_index, @current_no, next_no)
ret =ERROR_NOT_EXIST_CHARA  if @avatar.chara_card_decks[deck_index].cards.size <1||...
```
chara_card_deck.rb:64-66 `def cards(r = true) ... refresh if r`. This is a Sequel `refresh` of the deck object that sits in `@avatar.chara_card_decks`, so that object's `status` becomes the DB value. The next `next_land` / `clear_quest_deck` on the same cached list reads that fresh status.

Rust live_avatar_quest.rs:1044-1056 `deck_has_chara` only checks that the row exists (`SELECT id ... WHERE id = ?`). `self.decks[..].status` keeps the value loaded earlier.

Before 9566c25, `deck_at` read the DB every time, so Rust agreed with Ruby here. Now it does not.

Scenario (the R31B-1 setup: RaidData `send_prf_info` resets the quest deck to CDS_NONE in the DB while both caches still hold CDS_QUEST):
1. `cs_quest_next_land` to a land with no enemy (QuestLands.csv: 319 of 2203 lands have `monstar_no` 0), no refreshing treasure, and not an end position.
   - Ruby: `next_land` passes (cached QUEST). `status = QUEST` is unchanged, so nothing is written. `cards` reloads the status as NONE.
   - Rust: passes. The cache still says QUEST.
2. `cs_quest_next_land` to the next land.
   - Ruby: `ERROR_DECK_IS_ALREADY_QUESTED` (`sc_error_no`).
   - Rust: `sc_next_success`, and the land or duel goes on.
3. End-land variant: `quest_all_clear` → `clear_quest_deck`.
   - Ruby: the cached NONE returns early with no write.
   - Rust: the cached QUEST makes it write `status = 0` with a new `updated_at` on a row that is already 0.

The same holds after a `next_land` that failed (bad road, wrong state) and is retried.

Fix direction: when `deck_has_chara` runs (and any other site that maps to a Ruby `cards`/`cards_id(true)` on a deck from the cached list), reload that DeckRow's `status`, name, level and exp into `self.decks`.

### N2 [medium; CONFIRMED code difference; R31B-1 still present on its main path] The Quest avatar's deck list is loaded by Ruby treasure/achievement code; Rust's engine reads decks with fresh queries and leaves `LiveAvatar.decks` empty

Ruby: these all touch `self.chara_card_decks` on the Quest `@avatar` and leave the list cached until the next avatar refresh:
- avatar.rb:338 `binder = chara_card_decks[0]`, used by `get_chara_card` (:1830 `binder.id`) and `get_slot_card` (:1810);
- `get_own_card` → `get_own_vanguard_card_id` → `duel_deck` (refresh, then load);
- achievement.rb:1665 `chara_card_deck_check` and :1906 `get_rare_card_check` (`avatar.binder`).

Rust: achievement.rs:2216 `binder_id` runs `SELECT id FROM chara_card_decks ... LIMIT 1`, and the other paths also query fresh. Nothing fills `LiveAvatar.decks`.

After a won land duel, the last avatar refresh in Ruby's `duel_finish_handler` is `set_gems` (default `r = true`). After that:
- `land_clear` → `get_treasures` → `get_chara_card` loads the list, with deck status QUEST. TreasureDatas.csv has 811 of 1091 rows with treasure_type 1 (chara card), and 71 slot-card rows.
- `achievement_check` usually does not refresh: it refreshes only when `check_new_achievement` creates a record.

Rust drops `decks` at the same refresh, but the engine's treasure path does not reload it.

Round 31's R31B-1 example (RaidData resets deck 1 to NONE, then `cs_quest_next_land`) therefore still diverges when the land had a card treasure:
- Ruby uses the cached QUEST, so the move is accepted.
- Rust loads NONE fresh and returns `ERROR_DECK_IS_ALREADY_QUESTED`.

Without such a load (no treasure, an item, or gems), Ruby's list is not loaded after the duel either, and both now agree. That case is what this commit fixed.

Fix direction: have the engine's `binder_id`, `get_own_vanguard_card_id` and `chara_card_deck_check` read and fill the owning `LiveAvatar.decks` (or hand the list back through `sync`).

### N3 [low; CONFIRMED code difference; regression] `QuestClearLog::create_log` reads a fresh avatar in Ruby; Rust now uses the Quest avatar's cached list

Ruby quest_clear_log.rb:65-84 uses `i.avatar.chara_card_decks[d_i]`. `i.avatar` is the new QuestClearLog's many_to_one, so it is a newly loaded Avatar with a fresh deck list.

Rust live_avatar_quest.rs:1328 `create_clear_log` → `self.deck_at(di)` now indexes `self.decks` (it was a fresh query before this commit).

The two differ when the cached list is older than the clear. That happens on the no-duel paths: a no-enemy end land, or `cs_quest_abort` / `cs_quest_delete` after the list was loaded earlier in the session. If a deck was deleted in the Lobby meanwhile (index shift), the following change:
- `chara_card_id_0..2` in `quest_clear_logs`;
- `quest_point` (`VALUE[num]` with num = card count) for WIN/DEAD_END, and therefore `set_quest_point`.

On the duel-finish path, `clear_quest_deck` reloads the list right after `set_gems`' refresh, so the two agree.

### N4 [low; CONFIRMED code difference; regression] Cost-allocated treasure (`TreasureData#get_treasure`) uses `player.current_avatar`'s own deck list in Ruby, the Quest avatar's cached list in Rust

Ruby treasure_data.rb:96-97 reads `avatar = player.current_avatar; avatar.chara_card_decks[avatar.current_deck].current_cost`. That is a different Avatar object (Player#current_avatar memo on the `@avatar.player` association), and its list is loaded at the first lookup.

Rust live_avatar_quest.rs:1128 `allocated_treasure` reads a fresh row (good), then `self.deck_at(cur)`, which is now the Quest avatar's cached list (fresh before this commit). Two effects:
- The chosen deck can differ (different cost, so a different treasure) if the cached list predates a Lobby deck deletion.
- It loads `self.decks` at treasure time where Ruby's `@avatar` does not load. This is mostly masked, because the allocated treasure is then usually a card, which loads `binder` in Ruby (N2).

58 of 1091 TreasureDatas rows use allocation_type 1.

### N5 [low; operator data only; CONFIRMED code difference] A nil `ScenarioInventory#scenario` is cached by Sequel; Rust looks it up again

Sequel associations.rb:2439-2460 stores the nil result in `associations[:scenario]`. Ruby avatar.rb:4945 then raises `undefined method 'chara_id' for nil` on every later call, as long as the Lobby avatar is not refreshed.

Rust scenario.rs:540 ("A nil `scenario` is looked up again next time") memoizes only rows that exist. If an operator adds the missing `scenarios` row while the association is cached, Rust plays the script and Ruby keeps raising.

### N6 [low; log only] Deleted friend link: Ruby `SERVER_LOG.fatal`, Rust `tracing::error!` (social.rs:152)

## 4. Invalidation and reader inventory (checked)

**Deck list and status (`LiveAvatar.decks`).**
- Readers:
  - `deck_at`: `quest_start` (after `check_energy` refresh), `next_land`, `duel_deck_cards` (after refresh), `deck_has_chara`, `clear_quest_deck`, quest.rs:648 dialogue (after `set_quest_point` refresh; same as Ruby :660), the EVENT_CHARA_VOTE cost (:1313; Ruby uses `@avatar`, so it agrees), `create_clear_log` (N3), `allocated_treasure` (N4), `send_prf_info` (Raid, RaidData, Data).
  - `decks()`: `update_current_deck_index`, `current_deck_row`/`duel_deck`, `start_quest_duel`, plus the Lobby deck commands and combine (unchanged).
- Invalidation: `apply_refresh`, `sync` (engine refresh), Lobby `delete_deck` (refresh).
- In-place updates: `set_deck_status`, `create_deck` push, `update_deck_name`, card and slot moves.
- Engine SQL writes to deck exp/level (`set_duel_deck_exp`) are always followed by `duel_deck` (refresh), as in Ruby.
- Data's `quest_all_out` writes through `AvatarState` before `conn.live` has decks, and its `ach` refresh drops them anyway.
- Missing invalidations or loads: deck-object refresh (N1); engine loads (N2).

**Kept Data login avatar.**
- Readers: only `cs_get_profound` (`server_type` and `player_id`, which never change; the achievement engine through `pending_row`/`sync`).
- Ruby refreshes on this object after login: `write_notice` and `check_new_achievement` inside `achievement_check`. Rust runs the same engine refreshes, and `sync` picks them up.
- Not changed by this commit: after `cs_create_avatar_success`, Ruby's `@avatar` has no `@event`, so achievement clears would become notices, while Rust still sends events. For a new avatar `get_prf_inv_num` has no inventories, so this is unreachable in practice.

**`ach.parts`**: see row 7.

**`scenario_invs`**: dropped on refresh and sync; no writers.

**FriendLink**: no cache.

## 5. Coverage
- 11 files; 18 hunks reviewed (table §1): 18 of 18.
- Round-31 items rechecked: 9. Fixed exactly: 8 (R31B-2, R31B-3, R31A-1, R31A-2/R31B-4, C31-1, C31-2, C31-3, nil bp), the last three with the small N5/N6 caveats. Partly fixed: 1 (R31B-1, through N1/N2).
- New findings: medium 2 (N1 regression, N2 residual of R31B-1), low 4 (N3 and N4 regressions, N5, N6).
