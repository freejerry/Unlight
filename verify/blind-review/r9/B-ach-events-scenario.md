# Round 9, area B: achievement.rs, ev_chain.rs (new), scenario.rs, social.rs, db/mod.rs (rb c0c9197 vs Ruby)

Scope: every hunk of `git diff 1990ea3 rb` in db/achievement.rs, db/ev_chain.rs (new, 282 lines), db/scenario.rs, db/social.rs and db/mod.rs. For context I also read the call sites in live_avatar.rs (`push`, `push_vals`), live_avatar_quest.rs (`qpush_raising`), services/raid_data.rs (the `existing_links` caller) and the `chain.server` assignments in the services.

Ruby sources compared:
- rule/context.rb (whole file)
- rule/event/event.rb (`BaseEvent`, the code that `regist_event` generates)
- rule/event/avatar_event.rb (all EventRules)
- model/avatar.rb: `AvatarEvent` functions (5097-5400), the `get_treasures` family (1533-1850, 2249-2375), the `lobby_chara` methods (4939-5050) and `method_missing` (3001)
- model/scenario.rb (whole file)
- model/friend_link.rb `check_already_exist?`
- every controller's `regist_avatar_event` and its handlers (lobby, quest, raid, raid_data, game/duel, match, data)
- protocol/command/command.rb (pack code)

Blindness rules followed. I ignored the parity claims in comments and did not use the `literal_tests` / `tests` modules.

Executed checks:
- Ruby 2.7.8: `Array#join` and `eval` edge cases.
- Sequel 4.49.0 and 4.0.0 with sqlite3 and the caching plugin: `Model[v]` for non-Integer values, integer typecast on assignment, and the `[:level, v]` filter. Script: `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r9b/t.rb`.

## (A) Status of earlier findings in this area

| Finding | Status | Evidence |
|---|---|---|
| r6 N1: an empty nested Array in Panel text is dropped | **FIXED** | scenario.rs:108-109 `Lit::Arr(a) if a.is_empty() => out.push(String::new())`. Ruby 2.7.8 gives `[[]]`→"", `[[],[]]`→",", `[[[]],"a"]`→",a", `[1,[[],[]],2]`→"1,,,2", `[["a",[]]]`→"a,". The Rust flatten-with-empty-piece model gives the same result for every case. |
| r6 N2: a blank `FlagSet:`/`GiveItem:` fails the whole script | **FIXED** | scenario.rs:338-341: blank or comment-only text → `Lit::Nil` (Ruby `eval("")`, `eval("  ")` and `eval("# c")` are nil). FlagSet(nil) becomes `FlagSet(0)`, which raises "given 0" only when reached, as `send(:flag_set_lobby_chara, *nil)` does. GiveItem(nil) gives 0 args, which raises ArgumentError only when reached. A trailing `# comment` after a value is accepted (`5 # five` → 5), as in Ruby. |
| r6 N2 sub-point: `0o`/`0O` and `:1a` accepted | **FIXED** | `0o`/`0O` are now rejected (`digits == 0 && skip != 1`) and `:1a` is rejected. The new `:a?`/`:a!` acceptance matches Ruby (`:a?`→:a?, `:A?`→:A?). `:a?b` and `:a?=` fail in both. No over-correction among these. |
| r6 B2.4: non-Integer GiveItem arguments are an error in Rust | **CHANGED**: now implemented through `get_treasures_lit`, with residual differences N1-N3 and N5 below | achievement.rs:2293-2514 |
| r6 B2: log line `{c:?}` differs from Ruby `Array#to_s` | STILL OPEN (cosmetic) | scenario.rs `run_lobby_chara_script` is unchanged |
| r4 04-#13: stable vs unstable scenario sort | STILL OPEN | `ret.sort_by` is unchanged |
| r6 D-10: invalid UTF-8 bytes in script strings become U+FFFD | STILL OPEN | `from_utf8_lossy` is unchanged |
| r6-C D3 sub-point: TG_OWN_CARD with a 1-field item binds `level = 0` | **FIXED** | `get_own_card` takes `&Lit`, and `Lit::Nil` becomes `level IS NULL` (achievement.rs:2061-2063). The apology path passes missing fields as `Lit::Nil` (:2676-2677). |
| r6-C D4 cosmetic: `updated_at` formatting in the unsaved-avatar UPDATE | STILL OPEN (cosmetic) | not touched |
| r6-C `created_days` floor for a future `created_at` | STILL OPEN (very low, pre-existing) | not touched |
| r6-C `mem_row` staleness residual | unchanged, not re-verified | `ach_live()` still sets `mem_row` before GiveItem |
| Friend link with a nil `player_id` in raid_data `cs_request_profound_hash` | **FIXED** | social.rs:357/363 now take `a: Option<i64>`, and raid_data.rs:235 passes `owner.player_id` / `av.row.player_id` unchanged. `IS ?` with a NULL bind is `IS NULL`, as Sequel's `{:relating_player_id=>nil}` is (friend_link.rb:213-214). The other callers pass `Some(me)`. The row order is ORDER BY id in Rust and unordered `.all` in Ruby, which is the same in practice: equal-key index entries are in rowid order. |

## (B) Changed hunks reviewed

### ev_chain.rs compared with context.rb / event.rb
Every avatar EventRule is `:instant` with no goal, guard or act and `event :finish`. So the generated method is:
```ruby
@f_context = event_start(:f) if @f_context == []
if @f_context.first == :active ; ret = func(*arg) ; end
if (@f_context[0]==:active||@f_context.first==:return)&&(@f_context.last==nil||@f_context.last.last==:f)
  @f_finish_event_handlers.each{|i| i.call(self, ret)} unless guarded
  event_finish(@f_context, :f_init) ; f_init
end
```
Results by case:
- **One chain.** A new chain is created only when no `:active`/`:return` chain exists, and `:suspend` cannot occur without goals. Rust's single `Option<(bool, Vec)>` is therefore enough.
- **"In chain" vs `@f_context != []`.** These are equivalent. `event_finish` pops only the last entry, and only when that entry is the event itself. When the chain empties, `list.clear` makes every stuck event's `@f_context == []` true again, which matches Rust's `chain = None`.
- **Event not in the chain.** It is pushed and the chain turns active. A raise leaves the entry in place; otherwise the entry is popped, and the chain is cleared when empty or set to `:return`. SAME.
- **In the chain, last, active.** The handler gets the real value. SAME.
- **In the chain, last, `:return`.** The handler is called with `nil`. I checked every listened handler for Lobby, Quest, Raid, RaidData, Game/Duel and Match:
  - All of them raise: `ret[0]` on nil, `*nil` with the wrong arity, or `[nil].pack('N'/'c')`. No listened handler sends to a `:Boolean` field (`nil.to_i` = 0, which would not raise).
  - The two exceptions are Quest `get_quest_event_handler` (`if ret ... else fatal`) and `resend_profound_inventory_finish` (no arguments). Rust special-cases both.
  - Only the error message differs (Rust always uses "undefined method `[]'", Ruby raises TypeError or ArgumentError). That is log-only, cosmetic.
- **Listener lists.** `EvServer::listens` matches each controller's `regist_avatar_event`, including Quest's `update_combine_weapon_data` and Raid vs RaidData. There is one exception: Game's `slot_card_get` is listened only after a reward starts (game_controller.rb:228), while Rust lists it unconditionally. This is unreachable, because Rust never fires `slot_card_get` with `raises = true`, so the entry cannot be stuck (see N8).
- **Chain reset.** `@avatar.init` (a new AvatarEvent) runs on every `regist_avatar_event`. Each Rust site loads a new `LiveAvatar`, so the chain is fresh. SAME.

### achievement.rs: `events.push` → `self.fire(...)`
Every push now goes through the chain with `raises = false`. That is correct where Rust's values can never be nil. One pre-existing data note: an `items` entry with fewer than 3 fields (for example `5/100`) makes Ruby's `achievement_clear_event(..., nil, ...)` raise in the handler, while Rust sends 0 (`g(2).unwrap_or(0)`). None of the 9 shipped Achievements.csv locales has such an item (checked), so this is low and data-only.

### achievement.rs: `get_treasures_lit` and the `*_lit` family, plus `get_own_card(&Lit, &Lit)`
- **SAME:**
  - `case genr` matches Integers only.
  - The TG_GEM `id == 0` swap.
  - `num.times` raises before any side effect.
  - The TG_AVATAR_PART order: dupe check, then `times`.
  - `set_gems` refreshes before the coercion error.
  - The `get_chara_card` order: insert, `achievement_check([])`, then the level-record check with the real card, then the pack error.
  - `get_item` stores `AvatarItem[x].id`.
  - `parts_dupe_check` with nil compares `avatar_part_id IS NULL`.
  - A String id is looked up by SQLite affinity ('5', ' 3' and '05' find the row).
  - `true` is 1.
  - `[x]` and `[[x]]` find x, and `[1,2]` gives "row value misused".
  - In `get_own_card`, an empty Array is `(1 = 0)` (Sequel 4.0 uses `level != level`, which gives the same rows) and nil is IS NULL.
  - The apology path is now uniform, and its results match the old special cases.
- Differences: N1, N2, N3 and N5.

### scenario.rs: `eval`, Symbol and integer parsing, `typecast_int`, `sql_literal`, GiveItem splat
GiveItem splat: `*nil` → [], a scalar → [scalar], an Array → its elements. SAME. Other differences: N4.

### social.rs, db/mod.rs
social.rs: see table A. db/mod.rs only adds `pub mod ev_chain`.

## Findings

### N1 (low, CONFIRMED by execution, operator script data): `Model[v]` for `false`, `[nil]`, `[false]`, `[]` and column-named Symbols differs from Sequel's caching lookup
- **Ruby.** Every target model has `plugin :caching`: CharaCard, WeaponCard, EquipCard, EventCard, AvatarItem and AvatarPart. Its `primary_key_lookup` first calls `cache_key(pk)`:
  ```ruby
  raise(Error, 'no primary key for this record') unless pk.is_a?(Array) ? pk.all? : pk
  ```
  (sequel-4.49.0 plugins/caching.rb; 4.0.0 is identical.)
- **Ruby results** (Sequel 4.49 and 4.0):
  - `Card[false]`, `Card[[nil]]` and `Card[[false]]` raise `Sequel::Error: no primary key for this record`.
  - `Card[[]]` returns nil.
  - `Card[:id]` returns row 1 (`id = \`id\``). `Card[:level]` returns the first row whose id equals its level.
- **Rust** `lit_pk` (achievement.rs:2298-2328):
  ```rust
  0 => anyhow::bail!("SQLite3::SQLException: near \")\": syntax error"),
  1 => v = &a[0],
  ...
  Lit::Nil => return Ok(None),
  Lit::Bool(b) => *b as i64,
  Lit::Sym(s) => anyhow::bail!("SQLite3::SQLException: no such column: {s}"),
  ```
  So `false` → id 0 → not found → `Ok(())`. `[nil]` → `Ok(None)`. `[]` → error. Every Symbol → error.
- **Scenarios:**
  - `GiveItem:[3, false]` or `GiveItem:[1, [nil]]`: Ruby raises, so the dialogue command aborts. Rust grants nothing and plays the next line.
  - `GiveItem:[1, []]`: Ruby grants nothing and goes on. Rust raises.
  - `GiveItem:[3, :id]`: Ruby inserts AvatarItem 1 (`i.avatar_item_id = AvatarItem[:id].id`), then raises at the `sc_get_item` pack. Rust raises at the lookup and inserts nothing.

### N2 (low, CONFIRMED by execution, operator script data): an Array card or part id is stored as the text "[5]" instead of the integer 5
- **Ruby.** Model `raise_on_typecast_failure` defaults to false (sequel/model.rb:81), so `Integer([5])` fails and the raw `[5]` is kept. Its SQL literal is `(5)`, so the INSERT stores integer 5. Executed: `Inv card_id=[2] stored 2 typeof integer`.
- **Rust** scenario.rs:94 `other => IntBind::Text(other.to_s())` binds `"[5]"`. `get_chara_card_lit`, `get_slot_card_lit` and `get_part_lit` use it.
- **Scenario.** `GiveItem:[1, [5]]`: both raise at the event pack after the insert. Ruby leaves a real chara card 5 in the binder. Rust leaves a `card_inventories` row with `chara_card_id = '[5]'`, which no card matches. The same happens for slot cards and parts.

### N3 (low, CONFIRMED by reading): the pack errors of the `*_lit` grants do not enter the avatar event chain
- **Ruby.** `@event.chara_card_get_event(inv.id, "5")`, and the same for `item_get`, `part_get` and `slot_card_get`, raises inside the Lobby handler. The entry stays in the AvatarEvent context as `[:active, chara_card_get_event]`.
- **Rust.** achievement.rs:2358/2392/2418/2465 `Err(Self::pack_error(id))` returns without `self.chain.fire(name, true)`, so the chain stays idle.
- **Scenario.** A script `GiveItem:[1, "5"]` errors in both. In Ruby, the session's next unrelated event (for example `use_energy_event`) turns the chain to `:return`. From then on, every `chara_card_get_event` in that Lobby session runs the handler with nil and raises: the card is inserted, `sc_get_chara_card` is never sent, and the command aborts. Rust sends normally. Fix direction: fire the event name with `raises = true` before returning the pack error.

### N4 (very low, CONFIRMED by execution): Ruby whitespace and comment forms that the literal parser still rejects
- `Parser::ws` uses `is_ascii_whitespace`, which excludes `\x0b`. The new blank check in `eval` includes `\x0b`, but the parser does not.
- Ruby accepts `"\v5"`, `"5\v"` and `"[\v1]"` (giving 5, 5 and [1]). Rust fails all three.
- Ruby also accepts `;` (nil), `5;`, `__END__` (nil), `:a=` and `:a!=1` (true). Rust fails all of them.
- These belong to the old "literal subset" class (r6 D), now reachable through the new blank and comment handling. Operator data only.

### N5 (very low, CONFIRMED by execution): a nested Array as the TG_OWN_CARD level
- Ruby `CharaCard.filter([[:level, [[2]]], ...])` gives `level IN ((2))`, a valid SQLite expression list, and finds the level-2 card.
- Rust achievement.rs:2066-2068 bails "row value misused" for any `Lit::Arr` element.
- Only `GiveItem:[6, [[2]]]` triggers it.

### N6 (low, LIKELY, unobservable so far): in the chain but not last while active, Ruby still runs the event function
- In Ruby, `if @f_context.first == :active ; ret = func(*arg)` runs the AvatarEvent function even when the event is not last. Examples: `use_energy` does `@avatar.refresh`, `update_remain_time` refreshes, and `get_deck_exp` does `@avatar.duel_deck.exp`, which raises on a nil deck. Only the handler is skipped.
- Rust `fire` returns `Ok(false)` and models none of these side effects.
- Two stuck events are needed (`[:active, A, B]`, then A fires). I found no observable consequence: the refresh only re-reads the row, and a nil duel deck is not normally reachable.

### N7 (UNREACHABLE): `update_quest_point_event` is not modeled in the chain
- Ruby `set_quest_point` (avatar.rb:1547) fires it with no listener. In a stuck chain, that flips `:active` to `:return`.
- Rust has no `AchEvent` for it (live_avatar_quest.rs:1310-1325).
- Its only caller, `quest_all_clear`, first fires `quest_deck_state_update_event` (`set_damage_set`) and `quest_deleted_event`, which already flip the chain. So no difference can be observed.

### N8 (UNREACHABLE): Game `listens("slot_card_get_event")` is unconditionally true
- In Ruby, Game listens only after the first reward (game_controller.rb:228). game.rs already counts `slot_listeners` for sending.
- `listens` is only consulted in the `:return` path, and slot_card_get is never fired with `raises = true`, so the event cannot be stuck.

Cosmetic, not counted: the exception messages of the `:return` path and of the `*_lit` errors (TypeError vs NoMethodError texts).

FrozenError (Ruby 2.7): none found in these hunks.

## Coverage table (condensed)

| Ruby | Rust | Status |
|---|---|---|
| context.rb `event_start` / `event_finish` / `check_list_update` | ev_chain.rs:189-251 | same |
| context.rb `event_suspend` / `event_resume` / `interrupt_event` / `share_context` / `context_check` | — | dead for avatar events (no goal, guard or resume) |
| event.rb `regist_event`-generated `f(*arg)`, `f_init`, `add/remove_*_listener`, `f_action_increment`, `remove_all_event_listener` / `remove_all_hook` | ev_chain.rs `fire`; `EvServer::listens` | same, except N6 (and N8 unreachable) |
| avatar.rb AvatarEvent functions (51 `regist_event`) | ev_chain.rs `ev_name` / `quest_ev_name` | 50 mapped. `update_quest_point` is missing (N7). `update_rank` and `resend_profound_inventory` are never fired. |
| controllers' `regist_avatar_event` (7) and their handlers (about 75) | `EvServer` lists; nil-ret behavior | same (N8 unreachable) |
| avatar.rb `get_treasures`, `get_chara_card`, `get_slot_card`, `get_item`, `get_part`, `parts_dupe_check`, `set_gems`, `get_own_card` (non-Integer arguments) | achievement.rs:2293-2514, 2036-2104 | DIFF: N1, N2, N3, N5 |
| avatar.rb `give_item_lobby_chara`; lobby_controller `give_item_lobby_chara` / `flag_set_lobby_chara` dispatch | scenario.rs:569-584; lobby.rs:208-220 | same |
| scenario.rb `eval_script` (eval), `panel_to_proc` (join), `stop_to_proc`, `flag_set_to_proc`, `give_item_proc` | scenario.rs:336-455 | same, except N4 |
| scenario.rb `get_script_set`, `get_scenarios`, `dialogue_to_proc`, `finish_to_proc`, `flag_check_to_proc`, `jump_to_proc` | unchanged | as in r6 |
| friend_link.rb `check_already_exist?` | social.rs:357-370 | same (FIXED) |
| `get_apology_items` item loop | achievement.rs:2671-2683 | same |

## Coverage stats
- Changed hunks: 5 of 5 files, all hunks read (achievement.rs 350 lines changed, ev_chain.rs 282 new lines, scenario.rs 120 lines changed, social.rs 10 lines changed, mod.rs 1 line).
- Ruby defs in scope, counted as listed above: about 40 directly compared (context and event generator 12, `get_treasures` family 9, scenario 8, lobby_chara dispatch 4, friend_link 1, regist lists 7), plus 51 AvatarEvent functions mapped by name and about 75 handlers checked for nil-ret behavior.
  - Not found: 1 (`update_quest_point_event`, unreachable).
  - Dead: 5 (suspend, resume, interrupt, share, context_check).
- Earlier findings re-checked: 12. FIXED 5 (N1, N2, N2 sub-point, D3 sub-point, friend-link NULL). CHANGED 1 (B2.4). STILL OPEN 5 (all cosmetic or very low). 1 left unverified (`mem_row`).
- New findings:
  - high 0, medium 0
  - low 3 (N1, N2, N3)
  - very low 2 (N4, N5)
  - LIKELY or unobservable 1 (N6)
  - unreachable 2 (N7, N8)
