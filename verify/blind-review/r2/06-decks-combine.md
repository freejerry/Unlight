# 06 – Decks, slot inventories, combine, card masters — Round 2 (rb 38c8a2a vs Ruby)

Changed Rust files reviewed: `db/combine.rs` (+454/-), `db/duel_load.rs`, `rule/deck.rs`, `db/card_cache.rs` (new), the slot/deck parts of `db/live_avatar.rs` (`update_slot_card_deck`, `slot_check`, `slot_cards`, `DeckRow.slots`), `db/live_avatar_duel.rs` (`set_duel_deck_exp`), the deck-cost parts of `db/avatar.rs`, `db/model.rs` (`cached_data_version`, `CharaCardStory::find`), and `rule/live.rs` (`ac`, `ec`, `ac_rescued`, `ac_refresh`, `ec_of`, `chara_attribute_includes` in `rule/mod.rs`).

Ruby re-read: `chara_card_slot_inventory.rb`, `chara_card_deck.rb`, `combine_case.rb`, `weapon_card.rb`, `equip_card.rb`, `event_card.rb`, `action_card.rb`, `charactor.rb`, `chara_card_story.rb`, `cpu_card_data.rb`, `player.rb` (`get_cpu_player`, `current_avatar`), `avatar.rb` (`combine`, `update_slot_card_deck`, `slot_inventories_list`, `set_deck_exp`, `combine_weapon_passive_cnt_update`, `get_avatar_info_set`), `rule/deck.rb`, `rule/event_deck.rb`, and `rule/multi_duel.rb#initialize`.

## (A) Round-1 finding status

| # | Round-1 finding | Status | Notes |
|---|---|---|---|
| 1 | Negative `deck_position` dropped by the duel loader | **FIXED** | `duel_load.rs:load_deck` now maps positions with `ruby_index(3, dp)`, which matches Ruby `ret[-1]`. |
| 2 | Binder `chara_card_slot_inventories` association cache not emulated | **FIXED (mostly)** | `DeckRow.slots` holds the cache: it is lazy-loaded in `combine` (combine.rs:1295-1303), dropped by `refresh` (`decks=None`), and filled by `update_slot_card_deck` (live_avatar.rs:1019-1025). `refresh_inventory(base)` is emulated, and materials are mutated in place (combine.rs:1385-1411). The `a.chara_card_deck=` reciprocal push is emulated (live_avatar.rs:1061-1069). Scenario A (re-using a consumed material) now behaves as in Ruby. For the residual, see N1. |
| 3 | Test/QA env hooks in product code | **STILL OPEN (expanded)** | `UNLIGHT_WEAPON_SYNTHESIS_PLAYER` / `…DEDICATED_CRAFT…` are still present, including the hard bail "Unsupported original dedicated-weapon fixture EXP". New: `UNLIGHT_COMBINE_SRAND` (combine.rs:1358) reseeds the process Kernel RNG on every combine. No effect unless the variables are set. |
| 4 | CPU player = lowest id instead of `ai[rand(ai.size)]` + memcache | **FIXED** | `cpu_player_id` (duel_load.rs:372) now uses cache key `cpu_player` (no TTL) and on a miss takes `ai[kernel_below(len)]`. `rand(1)` consumes nothing in both. See N2 for the remaining call-site difference. |
| 5 | CombineCase caches (memcache cond / `@@condition_*_proc` / `@@combine_param`) | **PARTLY FIXED** | Emulated now: memcache `combine_case:cond:#{id}` with no TTL (combine.rs:873-905) and the per-process `COND_PROCS` (base/add procs, including the reset-on-miss). **Still open:** `@@combine_param[id]` (`get_mod_args` is memoised per process). Rust re-reads `mod_args` from the DB on every combine, so an operator edit of `mod_args` applies at once in Rust but only after a restart in Ruby. Operator-only. |
| 6 | `Slot::save` wrote every column and always touched `updated_at`; the crafted "B,B" request clobbered the base | **FIXED** | `save` now tracks `orig` plus a `modified` flag and writes only the changed columns plus `updated_at`, with no write when unchanged. In "B,B" the material copy is resynced with the refreshed row (`c.row = c.orig = fresh`), as Ruby's `refresh_inventory` refreshes the same cached object. A residual corner is in N5. |
| 7 | `initialize_CPU_deck` with NULL `chara_card_id`: failure order | **FIXED** | `chara_cards_id` is now evaluated lazily: Ruby's check raises before any delete, and creation inserts the deck row before raising. |
| 8 | `deck_card_ids` did not drop inventories whose CharaCard is missing | **FIXED** | `deck_cards` goes through `deck_cards_of` (`ret << c if c`, NULL id skipped, rescue + retry). |
| 9 | `split("|")` dropped empty interior fields | **FIXED** | `card_cache::weapon_passive_id`, `weapon_restriction_charas` and `mod_args` use `ruby_split` (only trailing empties dropped). |
| 10 | Equip/Event `card` lacked `restriction` | **FIXED** | `Slot::card` returns the full model-cache row for all three kinds. |
| 11 | `get_cpu_deck` ignores `@@CPU_DECK` (stale deck object + its loaded associations) | **STILL OPEN** | `cpu_deck_id` still queries the DB every time. N2 is a new side effect of this. |
| 12 | Combine RNG (`thread_rng` vs Kernel#rand) | **FIXED** | `kernel_rand` → `rule::rng::kernel_below`, a process-global MT seeded at random, shared like Kernel. `over_check`, `choose_one`, `add_point_rnd` and `shift_point_rnd` all use it. |
| 13 | `slot_check` with a single nil `position` | STILL OPEN / UNREACHABLE | Unchanged; the column is NOT NULL DEFAULT 0. |
| 14 | CombineCase parsing edges | **PARTLY FIXED** | (a) empty `mod_args` fields: FIXED. (e) an Integer element in `:add`: FIXED (both raise). Still open, all data-only: (b) `mod_type < 0` (Ruby no-op, Rust bails "undefined mod type"); (c) `add_point_rnd` with max ≤ 0 (Ruby `rand(0)` gives a Float and `rand(-n)` uses abs; Rust bails); (d) wrong argument types or counts; (e) an empty Range in `:add` (Ruby `c.size==0` adds an accept-all proc; Rust's Range judge never matches); a Hash as `:base`/`:add` element (Ruby iterates [k,v] pairs, which never match; Rust uses the values); (f) NULL `limited`/`priority`. No shipped CombineCase uses these forms. |
| 15 | `CharaCardStory.data_version` memcache | **FIXED** | `model::cached_data_version` uses key `CharaCardStoryVersion`, no TTL. `CharaCardStory[id]` now goes through the model cache (TTL 1200, as in Ruby's plugin). |
| 16 | `Charactor.attribute` with NULL/missing | **FIXED** | `chara_attribute_includes` panics on nil, as `nil.include?` raises. `charactors` keeps `Option` for the attribute. |

## (B) New findings

**N1 [low] The binder slot-association cache is populated on fewer paths than in Ruby.** LIKELY, narrow.
- Ruby loads `chara_card_decks[*].chara_card_slot_inventories` on the lobby `@avatar` whenever any of these runs without a following `refresh`: `get_avatar_info_set` (`slots_num`, `slot_inventories_list_str(false)` …; called in `cs_create_avatar`, lobby_controller.rb:95), `slots_num`, or the `slot_*_list_str(false)` helpers. The cache then stays stale until the next `refresh`.
- Rust fills `DeckRow.slots` only in `combine` (first use) and in `update_slot_card_deck`. `cs_create_avatar` builds its info from a separate `AvatarState` (lobby.rs:811), so the lobby `LiveAvatar`'s binder cache is not loaded there.
- Scenario: avatar created in this lobby session, then a slot card enters the binder by a path that does not refresh `@avatar` (another process, or a non-refreshing grant), then `cs_request_combine` uses it as a material.
  - Ruby: not found in the stale binder (`[false,0,0]`).
  - Rust: found and combined.
- I did not enumerate every Ruby `refresh` vs Rust `refresh()/sync()` pairing on the lobby avatar. The equivalence of the cache's lifetime rests on that pairing.

**N2 [low] `cpu_deck_id` always calls `Player.get_cpu_player`; Ruby skips it when `@@CPU_DECK[ccd_id]` is warm.**
- Ruby chara_card_deck.rb:247-250: `get_cpu_player` (memcache get; on a miss, `rand(ai.size)` and a `Player.create` when none exist) runs only in the `else` branch.
- Rust duel_load.rs:423 calls `cpu_avatar_id → cpu_player_id` on every CPU-deck lookup.
- Observable only if memcache key `cpu_player` was evicted or flushed while the server runs and there is more than one CPU player. Rust then consumes one Kernel RNG draw (shifting the duel/combine RNG stream) and re-caches a possibly different CPU player. Ruby does neither until a cold `@@CPU_DECK` entry.
- Part of #11. Operator/infra only.

**N3 [low, data/infra-only] `get_condition_add_proc` with an empty `:add` list on a condition-cache miss.**
- Ruby combine_case.rb:243-262: `@@condition_add_proc[id] = []`. Then `condition` misses and sets it to `nil`. `condition[:add].each` iterates nothing, so the method returns `nil`, and `check?` raises `nil.each` when the base matched.
- Rust combine.rs `procs`: the `cleared` bail only fires inside the loop. With zero elements it stores `Some([])` and `check?` succeeds.
- Requires a requirement with `:add=>[]` and the memcache entry vanishing while the base proc is memoised. UNREACHABLE with shipped data.

**N4 [low/cosmetic] `save_changes` change tracking: a column set to another value and then back.**
- Sequel keeps the column in `changed_columns`, so `save_changes` still writes it plus `updated_at`.
- Rust `Slot::save` compares only the final `row` with `orig`, so if no memo setter changed anything it writes nothing.
- Example: a CombineCase sets `new_weapon_id` to a restriction-less weapon, and then `normal_combine_id_check` maps `card_id` back to the original 900x id, with zero exp gained and no stat change.
  - Ruby: UPDATE `card_id` (same value) and `updated_at`.
  - Rust: no UPDATE.
- Only `updated_at` differs. CONFIRMED in principle; rare.

**N5 [low, uncertain] Ordering of slot cards with equal `card_position` inside one `deck_position`.**
- Ruby sorts `chara_card_slot_inventories.sort{ |a,b| a.card_position <=> b.card_position }` with MRI's `ruby_qsort`, which is not guaranteed stable.
- Rust (`load_deck`, `slot_cards`) uses a stable `sort_by_key` on rows ordered by id.
- With duplicate `card_position` values inside one character's slots (crafted client via `update_slot_card_deck`), the order of event cards fed into `EventDeck` (and so the shuffled event deck) could differ. CPU decks are unaffected (positions are distinct per character).
- I could not confirm that MRI actually reorders for these small sizes. Pre-existing; not listed in Round 1.

Checked and found equivalent in the changed code (not findings):
- `Slot::card`, `restriction` and `restriction_add_param` with a nil `restriction` (nil != "", so the dedicated path is taken, as in Ruby).
- `have_exp`: the double `card.material_exp` read and the nil-comparison raise.
- `write_log` reads, pre and post; the post log runs even when the combine is unsuccessful.
- Gating on `success` (Ruby `updated`, always true after `combine_update`).
- The order of `refresh_inventory`, the `aft_weapon_restriction` card read, `change_restriction_act` and `delete_from_deck`; weapon_data argument order.
- Combine procs precomputed before `combine_cases` (`check?` consumes no RNG, so the reorder is invisible).
- Memcache `combine_case:cond` miss semantics, including the reset of both procs; Range/Array handling in `:base`.
- `kernel_below(1)` consuming nothing.
- `cpu_player_id` on an empty CPU set (`Player.create`, then `Avatar.regist` raises on `CharaCard[nil]` before any avatar row).
- `current_avatar` → first avatar or id nil.
- `initialize_CPU_deck`: no CPU data means no `get_cpu_player` call; the check order is cards, equip, weapon, event; the creation order is chara cards, weapon, equip, event.
- `load_deck`:
  - the nil `card_position` mixed-sort raise;
  - `X[id] if X[id]` double reads;
  - combined weapons pushed as slots, with the quest/raid combine passives;
  - the nil `exp` raise;
  - equip reads;
  - `cc_row` reading feats/passives through the model cache, raising on a missing Feat/PassiveSkill.
- `card_cache` restriction/passive memcache keys (including the `restricrt` typo); `[]` cached values are truthy; EquipCard nil `restriction.split` raises while EventCard gives `[]`; Equip/Event `check_using_chara` with an Integer is always false when the list is non-empty.
- `slot_check`: equip always raises; event colour check never fails, but `event_cards[pos]` is still evaluated.
- `set_duel_deck_exp` now keeps levelling the awarded deck by its own exp (Ruby `d.check_deck_level_up` on the same object) and reads the event values from `duel_deck`.
- `rule/deck.rs`:
  - `ActionCard[...]` nil handling in `deck_with_context` (rescue), `event_deck_with_context` (nil skipped) and `get_joker_card`/`replace_event_cards` (raise);
  - `refresh_values` re-reading the DB row (`self.refresh`; "Record not found");
  - the nil drawn after `append_joker_card` with no joker left, where `@deck_cards.delete(nil)` drops all nils.
- `CharaCardStory.data_version` miss path (stores 0 for an empty table).
- Deck cost now uses `chara_card_opt` (NULL id means nil).

## (C) Changed code covered

- `db/combine.rs`: whole diff (Slot change tracking, `card`/`restriction`/`card_passive_id`/`write_log`, `have_exp`, `save`, `procs`/`condition`/`COND_PROCS`, `mod_args`, `kernel_rand`, the `combine` flow with the binder cache, fixtures, `combine_weapon_passive_cnt_update`).
- `db/duel_load.rs`: whole diff (`load_master` charactor/feat/reward changes as far as they touch my area; `cc_row`, `deck_cards`, `load_deck`, `cpu_player_id`/`cpu_avatar_id`, `cpu_deck_id`, `initialize_cpu_decks`).
- `db/card_cache.rs`: whole new file.
- `rule/deck.rs`: whole diff. `rule/live.rs`: the card/row helpers used by it. `rule/mod.rs`: `chara_attribute_includes`.
- `db/live_avatar.rs`: `DeckRow.slots`, `update_slot_card_deck`, `slot_check`, `slot_cards`.
- `db/live_avatar_duel.rs`: `set_duel_deck_exp` and the reward nil-id changes (only as they touch my area).
- `db/live_avatar_items.rs`: `exchange_requirements` (CharaCard via the model cache; lookup order of `cc`/`cc2`). The other hunks belong to other areas.
- `db/avatar.rs`: `deck_cost`, `slot_cost`, `deck_chara_cost`, `deck_cards_of`, `parent`.
- `db/model.rs`: `cached_data_version`, `CharaCardStory::find`.

Not re-read (unchanged since Round 1, or another reviewer's area): the `get_exist_*` feat helpers, `avatar.rs` outside the deck/cost functions, and `model_cache.rs` internals (assumed to implement `Model[pk]` with the plugin TTLs listed there: WeaponCard/EquipCard/EventCard/ActionCard/CharaCard/Feat/PassiveSkill/CpuCardData 3600 and CharaCardStory 1200, which match the Ruby plugin options).

Counts: Round-1 findings: 16. FIXED 11 (#1, 2, 4, 6, 7, 8, 9, 10, 12, 15, 16). Partly fixed 2 (#5, #14). Still open 3 (#3 expanded, #11, #13 unreachable). New findings: 5, all low (N1-N5; N3 unreachable, N5 uncertain).
