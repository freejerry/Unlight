# Round 11, area A: achievement.rs, ev_chain.rs and scenario.rs, re-read in full (rb c0c9197)

## What I compared

Files read top to bottom:
- server-rs/crates/unlight-server/src/db/achievement.rs (2,768 lines)
- server-rs/crates/unlight-server/src/db/ev_chain.rs (282 lines)
- server-rs/crates/unlight-server/src/db/scenario.rs (671 lines)

The `#[cfg(test)]` modules were skipped, as BRIEF.md requires.

Ruby sources compared:
- model/achievement.rb (all of it)
- model/achievement_inventory.rb
- model/clear_code.rb `get_code`
- model/avatar.rb, achievement and reward methods:
  - achievement_check, check_new/exclusion/set_loop, add/stop_loop
  - week/day records
  - get_achievement_info_set, cleared_achievement_progress_update, get_card_level_record_check
  - get_treasures, get_own_card, get_own_vanguard_card_id
  - get_item / get_slot_card / get_chara_card / get_part / set_gems / parts_dupe_check
  - item_count family, get_some_weapon_list, duel_foe_avatar_*, get_quest_flag
  - write_notice, can_sale_start, get_apology_items
  - the lobby_chara methods
- model/avatar_apology.rb, avatar_notice.rb `write_notice`, player.rb `confirmed_friend_num`, friend_link.rb `get_link`, match_log.rb `other_avatar_id`, event_quest_flag_inventory.rb
- model/scenario.rb (all of it)
- rule/context.rb and rule/event/event.rb (the generated event method)
- controller/lobby_controller.rb: the lobby_chara handlers, `cs_achievement_special_clear_check` and `regist_avatar_event`
- quest_controller.rb `regist_avatar_event`
- protocol/ulserver.rb `do_command`

Executed checks:
- Ruby 2.7.8: how `eval` failures are classified (`r11a_eval.rb` in the scratchpad).
- A script diff of the Lobby and Quest listener lists against `regist_avatar_event`: both identical.

Rules followed: blindness rules applied, and comments that claim parity were ignored.

## (A) Coverage

### achievement.rs (by Rust fn → Ruby counterpart → status)

| Rust (line) | Ruby | Status |
|---|---|---|
| CONDITIONS / condition / is_chara_card_check / is_any_time_check (96-129) | CONDITION_SET, `is_chara_card_check`, `is_any_time_check` | same (F5: unknown id gives false, still open, unreachable) |
| card_check_achievement_ids (132) | `get_card_check_achievement_ids` | same |
| ruby_to_i / ruby_split (165-208) | `String#to_i` / `split` | same (F17 residuals still open: `0d` prefix, Bignum) |
| end_at_str (211) | `strftime("%a %b %d %H:%M:%S %Z %Y")` | same (`Sequel.default_timezone = :utc` gives "UTC") |
| Achievement::get_items / get_selectable_items / get_selectable_array / get_exclusion_list / get_set_loop_list (259-289) | same names | same (a NULL `items` gives "" where Ruby raises: unreachable, column default "") |
| get_end_at (292) | `get_end_at` | same (`split(":")` vs `splitn(2)` give the same `to_i`) |
| check_expiration (308) | `check_expiration` | same |
| get_inheriting_progress (322) | `get_inheriting_progress` | same (F5 unreachable) |
| get_progress (339) | `get_progress` / `get_chara_card_progress` / `get_item_set_calc_check` | same |
| InvRow::progress, InfoLists::push/strings (386-508) | the info-list blocks repeated in avatar.rb | same |
| apology_time (523) | `Time.new(y,m,d)` in `AvatarApology#get_body` | same |
| get_new_list (611) | `Achievement::get_new_list` | same |
| unsaved_avatar_achievement_check (640) | `achievement_check` on an unsaved `Avatar.new` | same |
| fire (700) | `@event.*_event` | same (see the week_record_check note in C) |
| ach / ach_lookup(_opt) (708-731) | `ai.achievement`, `Achievement[id]` | same |
| selectable_array_of (734) | `get_selectable_array` (cached) | same |
| refresh / reset / inventories / avatar (747-794) | `Avatar#refresh`, the association cache | same (mem_row residual from r6 not re-traced) |
| save_inv / set_progress / set_progress_opt / add_progress / set_state (799-876) | `save_changes` change tracking | same |
| cache_check_inv (838) | `CACHE.set("achi_check_inv:..")` | same |
| reload_inv (879) | `ai.refresh` | same (r2 N6: a deleted row is skipped; unreachable, still open) |
| inv_restart / inv_finish / inv_failed / inv_detach (893-952) | `restart` / `finish` / `failed` / `finish_delete` / the time-over branch | same (F10: restart log lines still missing) |
| check_time_over (955) | `check_time_over?`, `is_end` | same |
| progress_inheriting (975) | `progress_inheriting` | same |
| create_inv (1005) | `AchievementInventory.new{..}.save_changes` | same |
| clear_code (1038) | `ClearCode::get_code` | same |
| achievement_check (1072) | `achievement_check` | same |
| clear (1121) | the success branch of `achievement_check` | same (data-only residual: see C) |
| check_new_achievement (1196) | `check_new_achievement` | same |
| check_exclusion_achievement (1234) | same name | same |
| check_set_loop_achievement (1258) | same name | same |
| achievement_check_integer (1286) | `achievement_check(Integer)` from `cs_achievement_special_clear_check` | DIFF, unreachable (**A3**) |
| inv_is_end (1297) | `is_end` | same |
| check_set_end_at_records (1306) | same name | same |
| all_week_record_check / week_record_check (1330-1390) | same names | same (the third call has empty ids, and `CONDITIONS_DAILY_ACHIEVEMENT_FLAG` is false) |
| info_set (1393) | `get_achievement_info_set` | same |
| cleared_achievement_progress_update (1406) | the same name plus `progress_update` | same |
| cond_check (1443) | `cond_check` | same |
| run_check (1479), every condition arm | the 40 `*_check` methods (achievement.rb:1512-2257) | same, except **A4** (quest_clear_check through event_flag). Known open: F7 (halloween and deck checks read the DB, not the cached association) and F10 (missing raid_all_damage and duel_foe logs). |
| chara_card_check (1787) | `chara_card_check` | same |
| item_count / item_count_no_refresh / full_item_count / item_count_later (1820-1868) | `item_count(r)` / `full_item_count` / `(set_)item_count_later` | same (F15: a nil `since` gives 0, still open, unreachable) |
| get_quest_flag (1871) | `get_quest_flag` + `get_event_quest_flag_inventory` | DIFF (**A4**) |
| confirmed_friend_num (1887) | `player.confirmed_friend_num` / `FriendLink::get_link` | same (`unless` takes the assignment as its condition, so there is no cache) |
| can_sale_start (1908) | `can_sale_start` | same |
| write_notice (1918) | `write_notice` / `AvatarNotice::write_notice` | same |
| exists / binder_id (1958-1975) | `Model[id]` / `binder.id` | same |
| get_own_vanguard_card_id (1981) | `get_own_vanguard_card_id` / `duel_deck` | DIFF (**A2**) |
| get_own_card (2036) | `get_own_card` | same (r9 N5 still open) |
| get_treasures (2107) | `get_treasures` | same |
| parts_dupe_check / set_gems / get_part / get_item / get_slot_card / get_chara_card (2153-2291) | same names | same |
| lit_pk / pack_error / *_lit family / get_treasures_lit (2297-2514) | `get_treasures` with eval'd values | r9 N1, N2, N3 and N5 still open; nothing new |
| selectable_array (2517) | `Achievement[id].get_selectable_array` | same |
| failed_achievement (2525) | `failed_achievement` | same |
| insert_card_inventory(_opt) / add_chara_card (2545-2585) | `CardInventory.new`, the body of `get_chara_card` | same |
| get_card_level_record_check (2588) | the same name plus `Achievement::get_card_level_record` | same |
| get_apology_items (2642) | `get_apology_items` / `get_body` / `all_clear_body` | same |

Ruby methods with no Rust port, all dead:
- `get_set_end_at_record`: no caller.
- `get_cond_info_str`, `get_data_csv_str` and `get_record_*`: used only by the client build script.
- `get_achievementB`, and `achievement_inventories_*_list_str` (4 methods): no server caller.

### ev_chain.rs

| Rust | Ruby | Status |
|---|---|---|
| EvServer::listens, LOBBY / QUEST / ACH tables | `regist_avatar_event` in each controller | same. Lobby and Quest were checked by a script diff, and the rest by reading. r9 N8 (Game `slot_card_get`) is still unreachable. |
| ev_name / quest_ev_name | the 51 AvatarEvent `regist_event` functions | same (r9 N7: `update_quest_point` is not modeled; unreachable) |
| EvChain::idle / finish / fire | context.rb `event_start` / `event_finish` and event.rb `instant_main_gen` / `goal_check_gen` / `init_gen` | same. The cases I re-derived: one chain only (no `:suspend` without goals); "in chain" equals `@f_context != []`; `:return` plus last gives a nil `ret`; the clear-on-empty path. r9 N6 (the function runs while active but not last) is still open and has no observable effect. |
| — | `event_suspend` / `event_resume` / `interrupt_event` / `share_context` / `context_check` | dead for avatar events |

### scenario.rs

| Rust | Ruby | Status |
|---|---|---|
| Lit::to_s / inspect / index / type_name / inspect_class / typecast_int / sql_literal / join_into | Ruby value semantics used by `panel_to_proc` / `stop_to_proc` / Sequel | same (r9 N2 typecast still open) |
| Parser / eval (137-354) | `Kernel#eval` | literal subset (old r6 class; r9 N4 still open). The new **A1**: the kind of failure is not modeled. |
| Cmd, tagged, dialogue | the regexes in the `eval_script` `case` | same |
| get_script_set (399) | `Scenario#get_script_set` (`@@script_str_set ==` typo) | same (a nil id would raise TypeError in Ruby; unreachable because ids are primary keys) |
| eval_script (412) | `Scenario#eval_script` with `dialogue/panel/stop/finish/flag_check/flag_set/jump/give_item_*_proc` | same, except **A1** |
| get_lobby_chara_scenario (467) | the same name plus `Scenario::get_scenarios` | same (r4 stable-sort note still open) |
| start / run / finish_lobby_chara_script, jump_lobby_chara (532-568) | the same names | same (the log text is `{c:?}` where Ruby uses `Array#to_s`; still open, cosmetic) |
| give_item_lobby_chara (571) | controller `give_item_lobby_chara(*item)` → avatar `(genr,id,num=1,sct=0)` → `get_treasures(genr,id,sct,num)` | same |

## (B) New findings

### A1 (medium, CONFIRMED by execution): a scenario script line with a Ruby syntax error stops the whole Ruby Lobby process; Rust logs the error and carries on

**Ruby.** scenario.rb:69-114 `eval_script` runs `eval("["+$1+"]")` for Panel and FlagCheck lines, and `eval($1)` for FlagSet and GiveItem lines. It runs on every `cs_lobby_chara_dialogue_start` (lobby_controller.rb:441 → avatar.rb:4961 → scenario.rb:60). The `@@script_str_set ==` typo means the script is evaluated again on every call.

A malformed literal raises `SyntaxError`. SyntaxError is a `ScriptError`, not a `StandardError`. Executed with Ruby 2.7.8:
- These raise SyntaxError: `[1, 5`, `"abc`, `5 6`, `[1 2]`, `09`, `1__0`, `1_`, `0x`, `0o`, `:1a`, `"\xZZ"`, `nil nil`.
- `abc` raises NameError, which is a StandardError.

The rescue in ulserver.rb:90-95 catches only StandardError:
```ruby
begin
  @func_list[cmd[0]].call(cmd[1])
rescue =>e
  SERVER_LOG.fatal("#{@@class_name}: [docommand:] fatal error #{e}:#{e.backtrace}")
end
```
No `EM.error_handler` is set (grep over app/server). The SyntaxError therefore leaves `EM.run`. The Lobby process ends, and every connection is unbound and logged out (the teardown r5 E-2 describes).

**Rust.** scenario.rs:149-151 `Parser::fail` returns an ordinary `anyhow` error for every rejected literal:
```rust
fn fail<T>(&self) -> anyhow::Result<T> {
    anyhow::bail!("scenario script: unsupported Ruby expression {:?}", String::from_utf8_lossy(self.s))
}
```
lobby.rs:1172 `av.start_lobby_chara_script().await?` passes it on. net.rs:653-661 logs `[docommand:] fatal error`, and the server keeps running.

net.rs already has the mechanism for this case: `Uncaught`, which calls `reactor_crash` with the note "A ScriptError (not a StandardError) passes do_command's rescue". But nothing in the crate constructs `Uncaught` (grep), so the scenario path never reaches it. This is a stale path: the crash support was built, but the one Ruby `eval` site that needs it was not wired to it.

**Scenario.** An operator stores a scenario whose script has a line `GiveItem:[1, 5` (missing `]`) or `Panel:["a","Yes"` for some favourite chara. The first player with that favourite chara who opens the lobby dialogue does the following:
- In Ruby, the Lobby server process exits, and all connected players are dropped. This happens again each time anyone opens the dialogue after restart.
- In Rust, only that request fails, and the server stays up.

**Fix direction.** Return `Uncaught` from `eval` for the inputs Ruby rejects at parse time. Keep the ordinary error for inputs Ruby accepts or rejects with a StandardError (identifiers, `#{}`). Those are already the old "literal subset" class.

Severity: medium. It is operator data only, but the effect in Ruby is the whole server process.

### A2 (low, CONFIRMED by reading; NULL column): `get_own_vanguard_card_id` reads a NULL `current_deck` as the binder; Ruby raises TypeError

This is the only copy of `duel_deck` that was not given the nil guard.

**Ruby.** avatar.rb:2313-2327:
```ruby
def get_own_vanguard_card_id
  van_id = 0
  duel_deck.cards.each do |c| ...
```
`duel_deck` (avatar.rb:432-435) is `refresh; self.chara_card_decks[current_deck]`. With `current_deck` nil, `Array#[](nil)` raises `TypeError: no implicit conversion from nil to integer`.

**Rust.** achievement.rs:1988-1990:
```rust
let cur: Option<(Option<i64>,)> = sqlx::query_as("SELECT current_deck FROM avatars WHERE id = ?")...;
let cur = cur.and_then(|c| c.0).unwrap_or(0);
```
A NULL `current_deck` picks deck 0 (the binder). The other port, `LiveAvatar::current_deck_row` / `duel_deck` (live_avatar.rs:373-382), does raise on nil: `let Some(cd) = self.row.current_deck else { bail!("no implicit conversion from nil to integer") }`.

**Scenario.** An avatar has `avatars.current_deck` NULL and receives a TG_OWN_CARD reward. That can come from an achievement item `6/lv/num/..`, an apology entry, or a scenario `GiveItem:[6, lv]`.
- Ruby raises before any card is given. In achievement_check this aborts the clear before `ai.finish`.
- Rust uses the binder's first chara. It may grant cards and send `get_quest_treasure` events, and it finishes the record.

r10 reported the same NULL-`current_deck` class for Match, Game and Quest; this copy in achievement.rs was not listed.

### A3 (very low, UNREACHABLE in practice): `achievement_check_integer` raises on a started inventory whose achievement row is missing; Ruby skips it

**Ruby.** avatar.rb:4255:
```ruby
if ai.state == ACHIEVEMENT_STATE_START&&(no==false|| (no&&ai.achievement&&no.include?(ai.achievement.id)))
```
With `no` an Integer, `Integer#include?` is reached only when `ai.achievement` is non-nil. A started inventory with a dangling `achievement_id` is skipped. The raise happens at the first started inventory whose achievement exists. If there is none, the loop finishes and sends the empty update.

**Rust.** achievement.rs:1288-1292:
```rust
for ai in self.inventories().await? {
    if ai.lock().unwrap().state == ACHIEVEMENT_STATE_START {
        anyhow::bail!("undefined method `include?' for Integer");
```
This raises at any started inventory and does not check `ach`.

**Trigger.** `cs_achievement_special_clear_check` from a player whose only started inventories point at deleted `achievements` rows:
- Ruby sends `sc_update_achievement_info` with empty lists.
- Rust raises and sends nothing.

It needs `achievements` rows to be deleted while inventories still point at them.

### A4 (low, CONFIRMED by reading; NULL column): `quest_clear_check` on an event map reads a NULL `quest_flag` as 0; Ruby saves NULL progress and raises

**Ruby.**
- achievement.rb:1528-1533:
  ```ruby
  check_flag  = avatar.get_quest_flag(v)
  inv.progress = check_flag
  inv.save_changes
  check_flag >= v
  ```
- avatar.rb:2763-2775: for `v >= 2008`, `ret = eqf_inv.quest_flag`, the raw column.

A NULL column therefore writes `progress = NULL`, then `nil >= v` raises NoMethodError.

**Rust.** achievement.rs:1883 returns `Some(AvatarState::event_flag(..).0)`. avatar.rs:861 `return Ok((r.1.unwrap_or(0), r.2.unwrap_or(0)))` turns NULL into 0. `set_progress_opt` then stores 0 and compares `0 >= v`, which is false, and goes on. The map < 2008 branch passes `av.quest_flag` as an `Option`, so it does raise like Ruby. Only the event-inventory branch differs.

**Scenario.** A running quest_clear record whose map id is 2008 or more (tutorial, event or chara-vote map). The avatar's `event_quest_flag_inventories.quest_flag` for that event is NULL.
- Ruby writes NULL progress and aborts the achievement check, for example in the Quest server after a map clear.
- Rust writes 0 and completes the check: it sends the update info and runs the later records in the loop.

## (C) Residual gaps and notes

### Interactions checked, no new difference

**week_record_check bypasses the chain.** achievement.rs:1372 pushes the `Drop` events with `self.events.extend(..)` instead of `self.fire`, which every other site uses. In Ruby each `drop_achievement_event` goes through the context chain. With a stuck chain, each Drop turns the chain from `:active` to `:return` and sends its packet. The bypass leaves the chain as it was, but the `AddNew` that always follows a reset (line 1373 → 1379) is fired through `fire`, and it makes the same `:active` → `:return` change. A Drop can never be the stuck entry, because no Drop is fired with `raises = true`. The final chain state and the packets are therefore identical. No difference, but this is fragile if the flow changes.

**`refresh()` inside the check helpers and the `invs`/`ach` caches.** The helpers are item_count, full_item_count, item_count_later, weapon_multi_num_check, parts_dupe_check, set_gems and write_notice. Every outer loop keeps the array it started with (Ruby `.each` on the old association array). Nested calls reload new `Arc`s. Objects of stale arrays keep their own state. `new_ai` of `check_new_achievement` / `week_record_check` is never merged into a cached list. All of this matches Ruby.

**Grant paths.** The Int and `_lit` grant paths, `add_chara_card`, `get_chara_card` and the apology path give the same orders in every path:
- insert, then `achievement_check(card ids, is_update)`, then the level-record check, then the event;
- the weapon-record flag handling.

### Still-open earlier items in these files (status unchanged, not re-counted)

- r9: N1, N2, N3, N4, N5, N6 (all low or very low). N7 and N8 are unreachable.
- r6: the log line format `{c:?}`, invalid UTF-8 becoming U+FFFD, the created_days floor for a future `created_at`, and the `updated_at` format in the unsaved path.
- r4: unstable vs stable scenario sort.
- Round 1 / r2:
  - F5, F9 and F15 (item_count_later part): unreachable.
  - F7: cached associations.
  - F10: logs.
  - F17: `ruby_to_i` residuals.
  - r2 N6: `reload_inv` on a deleted row.

### Data-only refinement of the r9 note on 2-field achievement items

The r9 note said the raise happens in the clear-event handler. For genres 1-4 it happens earlier: `clear` passes `g(2).unwrap_or(0)` as `num` (achievement.rs:1132), while Ruby's `get_treasures(i[0], i[1], i[3], nil, false)` raises `nil.times` (genres 1-4) or `set_gems(nil)` (TG_GEM with id 0) before granting anything. Either way Ruby aborts and Rust finishes the record.

The `NIL_NUM` sentinel (achievement.rs:13, 2145) is now never passed by any caller, so it is dead. The apology path uses `Lit::Nil`. Still data-only: no shipped Achievements.csv item has fewer than 3 fields (r9).

### Not re-verified

- `mem_row` staleness against Ruby's avatar object (r6 residual).
- Whether every `no_event` caller discards `events` (lobby.rs, matching.rs, regist.rs and others are outside these files).

FrozenError (Ruby 2.7): none found.

## Coverage stats

| Area | Ruby defs | Reviewed | Not ported |
|---|---|---|---|
| achievement.rb | 67 | 67 | 7 (dead) |
| achievement_inventory.rb | 7 | 7 | — |
| avatar.rb (achievement, reward and lobby_chara methods plus helpers) | 56 | 56 | 6 (dead: `get_achievementB`, 4 list_str, `get_set_end_at_record` counted above) |
| scenario.rb | 13 | 13 | — |
| context.rb + event.rb generator | 12 | 12 | 5 (dead for avatar events) |
| AvatarEvent functions (mapped by name) | 51 | 51 | 1 (`update_quest_point`, unreachable) |

Other helpers compared: ClearCode `get_code`, AvatarNotice `write_notice`, AvatarApology `get_body` / `all_clear_body`, Player `confirmed_friend_num`, FriendLink `get_link`, MatchLog `other_avatar_id`, EventQuestFlagInventory `get_avatar_event` / `create_inv`.

Totals:
- About 155 Ruby defs and generated functions in scope, all reviewed (100%).
- None not found other than the dead or unreachable ones listed.
- New findings: 4.
  - medium: 1 (A1)
  - low: 2 (A2, A4)
  - very low / unreachable: 1 (A3)
