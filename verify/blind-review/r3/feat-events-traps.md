# Round 3: feat/passive event wiring, traps.rs, get_exist_* and feat helpers

Repo `/home/user/Unlight`, branch `rb` (checked: `git rev-parse --abbrev-ref HEAD` = `rb`; working tree read directly).
Blindness rules followed: I read no tests, fixtures, tools/compare or tools/legacy, no README or .md under server-rs, and no commit messages. I ignored parity comments in the Rust code.
Scratch scripts: `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r3fe/` (arms.py, consts.py, parse.py, lists.rb, rb.py).

## (A) What I covered

### Part 1: how Rust uses the CharaCardEvent rules

**Runtime model.** In Rust, a rule's hook target (obj and method), its type (before/after/proxy), its priority, its guards and goals, its duration and its start/finish flags are not hand-coded. `defs.rs` reads all of them from `protocol/duel_events.json`, and `World::ev` (event.rs:440) uses them generically. The function name is the only per-rule link to hand-written code: `call_func` → `chara_func` (chara.rs:342) → `feat_func` (feats.rs:303, generated shape table first) → `feats_1` / `feats_2` / `feats_3` / `traps_feat` / `passives_fn`. Each of these returns `None` when it has no match, and `chara_func` panics on a name nobody handles. So the check splits into four parts:

1. **Is the JSON a faithful copy of `chara_card_event.rb`?** I did not reuse the round-1 dumper check. I wrote my own parser (parse.py) and compared every one of the 2843 `class X < EventRule` bodies with the JSON: func, type, hook obj, hook method, priority, goals, guards, `event :start/:finish`. Result: **0 differences**. The one apparent mismatch is `UseKirigakureFeatDefenseDoneOwnerEvent`. Its class is reopened, so Ruby accumulates two goal groups, and the JSON has both. My parser kept only the last. The JSON is the correct one.
   - Observed facts. No CharaCardEvent rule has a duration, context, act or guard. 2468 rules carry `goal ["self", :use_end?]`, all on hook types. Every rule in the `CHARA_*_EVENT_NO` lists is `before` or `after`: 2193 after, 260 before, no proxy.
2. **Are the `CHARA_*_EVENT_NO` lists right?** lists.rb evaluates the five Ruby constant arrays with Ruby 2.7.8 (comments stripped, bracket-balanced). The result is identical to `duel_events.json["lists"]` for all five: 29, 17, 5, 448 and 66 entries. No other file reassigns them.
3. **Does Rust handle every func name?** arms.py collects every match-arm string of the seven dispatchers plus the 821-entry shape table, giving 1781 names.
   - Every one of the 1781 distinct `func` names of the 2839 CharaCardEvent registrations has exactly one Rust arm. **No name falls through to a panic.**
   - No name appears in two dispatchers, so no arm shadows another.
   - Every Rust arm name is a Ruby `def` in CharaCardEvent and a JSON func; there are no orphan or misspelled arms.
   - Every `.ev(Obj::Chara…, "x_event")` call in Rust names an event that CharaCardEvent registers.
   - The only guard/goal predicate used is `self.use_end?`. `chara_pred` implements it as `!using`, which matches Ruby (`!@cc.using if @cc`).
   - `dist_get` resolves only owner, foe, duel and self for a chara, which are all the receivers the JSON uses (55 distinct hook targets).
4. **Does each name route to the Rust code for the same Ruby method?** consts.py compares, for each Rust arm (grouped arms take the union of their Ruby bodies), the set of `FEAT_*` / `PASSIVE_*` constants it uses against those used in the Ruby def bodies. Only 5 of about 1000 arms differ, and each difference is explained:
   - `on_buff`: Ruby `state_adjust` holds the CURSE_SIGN check and Rust inlines it.
   - `open_trap_check`: delegates to traps.rs.
   - `use_blindness_feat2`: Rust inlines the `THIRTEEN_EYES` constant (chara_card.rb:549).
   - `check_red_moon_feat`: uses the `red_moon_no` helper.
   - `finish_sharpen_edge_state`: inlines `finish_sharpen_edge_feat`.

   For the 821 shape-table entries, the shape's feat number equals the single `FEAT_*` in the Ruby body. The only exceptions are `Nop` bodies (no constant) and two bodies with a mis-indented `end`, where my extractor ran past the end; the generator handles those.

   I also read the 48 grouped arms (`"a" | "b" => …`) against their Ruby bodies, spot-checking the risky ones: familiar/crown_crown, seiho/dokko/nyoi, the active-armor trio, blindness2. All branch on `f` correctly.

**Dynamic registration (`regist_feat_hook` / `delete_feat_hook`)**, chara_card.rb:21909-21926 vs override_feats.rs:53-66 and event.rs:351 `delete_func_hook`:
- Ruby rebuilds the class name from the event name (`split('_').capitalize.join`). Across the CHARA_FEAT_EVENT_NO lists this always gives the JSON rule class (0 mismatches), so `eval(cap)` never resolves to a different rule.
- `hook_func_name` is `obj.hook_type_hook_func`, and the `delete_if` removes only `[method(func),pri]` entries. The `[remove_*,-1]` entries stay. This matches Rust's `retain(|e| e.0 != Hook::Func(obj, func))`.
- No feat event is instant or proxy, so the Ruby `nil + "."` crash and Rust's panic arm are both unreachable.
- `CHARA_FEAT_EVENT_NO[f_no]` is nil only for f_no 0. Feats.csv uses feat_no 1–447, so Ruby's `.each` on nil and Rust's empty `list_events` never diverge.
- No code in chara_card.rb registers a hook-type rule by name outside these lists. The Rust `occur_*` names are ActionCard events.

**override_my_feats / reset_override_my_feats / reset_override_feats / get_feat_ids / get_feat_nos / get_other_feats** (chara_card.rb:3941, 21799-21903 vs override_feats.rs): read line by line. Checked:
- the precedence of `a && (b) ? x : nil`;
- the actor branch, including nil `@override_feats[3]` → NoMethodError vs panic;
- the non-actor loop that calls `reset` once per entry while iterating the old hash;
- the order of delete / set / enable-delete / delete_hook / regist_hook / change_feat_event;
- `set_state` consuming `rand(100)` in both;
- `owner_index` nil → TypeError vs panic.

All the same.

**Init / remove / finalize order:**

| Ruby | Rust | Status |
|---|---|---|
| MultiDuel#initialize: Entrant α, β → Deck → `@cards1.each init_card` → `@cards1[0].init_event` → `@cards2.each init_card` → `@cards2[0].init_event` → EventDeck → finish listener → AI (multi_duel.rb:81-130) | duel.rs:159-188 (`for s in 0..2 { init_card all; init_event(s,0) }`) | same order, so the hook lists and the stable priority sort get the same insertion order |
| CharaCard#init_card (chara_card.rb:243): `CharaCardEvent.new` (@feats from feat_inventories with later-wins/first-position, @passives with weapon passives only if the key is absent), status arrays, then STATE → SPECIAL_STATE → OTHER event lists | chara.rs:109-170 | same |
| CharaCard#init_event (281): `using=true`; feats by `get_feat_nos` (override-aware); up to 4 passives from `passive_skill_inventories` and then `weapon_passive`, counting only the passives that have a list entry (an empty list `[]` counts) | chara.rs:173-210 (row.passives = inventories ORDER BY id) | same |
| CharaCard#remove_event (354): `using=false`, enable hashes replaced. Hooks are **not** removed; the `use_end?` goals remove them lazily | chara.rs:213 | same |
| Entrant#chara_change (entrant.rb:622): remove_event → set index → init_event → `change_done` (plain method, not the event) | entrant.rs:904-935 | same |
| CharaCard#finalize_event / CharaCardEvent#finalize_event (364/632) | none; the World is dropped at exit_game | dead for behaviour (only exit_game and the transform case below call it) |
| MultiDuel#init_chara_card (147) via transform_of_fire (26226) | passives.rs:42-95 (ghost card + rekey_obj) | same for the only reachable case. Creator passive no 7 exists only on cards 20020/20011. 20020 appears only in CPU deck 10061, which is used only as a quest/QuestLand monster (beta, RULE_3VS3, so `@cards2` is the same array as `beta.@chara_cards` and the new card is the one finalized). No CpuRoomData or ProfoundData uses 10061. Rust's `unimplemented!` for other owners and indexes is unreachable with shipped data. See residual gap R2 for the 1VS1 variant |
| CharaCard#cure_status (321) calling `check_unseal_active_armor_feat` | chara.rs:253 + feats1.rs:1330 | same (`if @status` with `[]` after finalize vs Rust's early return: only after exit_game) |
| reset_feats / off_feat_all / sealed | chara.rs:278/285, entrant.rs:1084 | same (return value hash vs array; the sealed finish handler ignores `ret`) |

### Part 2: traps.rs line by line (373 lines) against chara_card.rb

| Ruby | Rust | Status |
|---|---|---|
| TRAP_* constants, STABLE/INSTANT_TRAP_KINDS, TRAP_KEEP_TURN=3, CHARACTOR_ID_RAUL=70 (25578-25591, 23167) | traps.rs:12-16 | same |
| open_trap_check 25595 (guard `@cc.using && @cc.index == owner.current_chara_card_no`, SLD invincible toggle, the INSTANT loop re-reads distance, re-notify of READY traps in hash order) | chara.rs:808 guard + traps.rs:68-97 | same |
| progress_trap 25640 (`@trap_updated=false` inside the guard, early return before `invincible=false`, decrement, WAIT→READY, update event per trap before deletion) | chara.rs:802 + traps.rs:100-118 | same (no hook listens on trap_update_event, so iterating while the event fires is safe on both sides) |
| set_trap 25672 (WAIT + existing + turn>0 → update(…,0,…), then assignment keeps the hash position) | traps.rs:43-55 | same |
| check_trap_state 25682 | traps.rs:58 | same |
| update_trap_all 25698 (on_/off_transform_sequence) | traps.rs:63, feats1.rs:140/150 | same |
| open_trap 25706: MOV/DEF `foe.current_chara_card.set_state(@cc.status[…])` (sets the trapped card's own status, rand(100) consumed) + on_buff_event on the foe card with `owner.current_chara_card_no`; DEF shuffle then `pow.times discard`; ATK damage; SLD invincible; CLAYMORE damage, both-faces hand counts, `[-1,1].shuffle.pop`, owner then foe move_action, then the chain on the foe's (post-move) current card; `close_trap unless visibility` evaluated on the old status | traps.rs:121-170 | same |
| close_trap 25751, batafly_feat_type_to_distance 25756 | inlined (traps.rs:167), traps.rs:221 | same |
| set_trap_status / get_trap_status 25689/25693, OpenTrapEvent / UpdateTrapEvent | none | dead (no callers, and no class registers these rules) |
| use_trap_chase_feat_chain 23168 / use_panic_feat_chain 23240 | traps.rs:174-206 `raul_chain` | same, except finding B1 (unreachable) |
| check_batafly_{mov,atk,def,sld}_feat 17204/17254/17311/17361 (lock rules, the `@feats` vs `@feats_enable` asymmetry for SLD/DEF, easing min_val 2/3, `reset_on_list_by_type_set`, point_update_event, point_check type) | traps.rs:244-283 | same |
| determine_distance_batafly_mov_feat 17226 (READY, turn 2, no update event) | traps.rs:284 | same |
| finish_batafly_mov / use_batafly_atk (min 16) / use_batafly_def / use_batafly_sld | traps.rs:293-314 | same |
| finish_batafly_{atk,def,sld}_feat (WAIT, turn 3, SLD visible on owner + `invincible=false`) | traps.rs:315-339 | same |
| use_road_of_underground_feat (Entrant#set_direction(PEND) method, not the event), `_finish_move` (WAIT, turn 1, no fe check), finish_road_of_underground_feat | traps.rs:340-359 | same |
| finish_claymore_feat 23130 (distance 2, turn 1, READY) | traps.rs:361 | same |
| claymore_exploded 23145 | none | dead |
| Entrant#reset_on_list_by_type_set / get_max_value_type / on_card_by_type / table_point_check (entrant.rb:1782-1875) | traps.rs:209, feat.rs:564, entrant.rs:1238/1250 | same |

### Part 3: get_exist_* and other helpers that feats call

| Ruby | Rust | Status |
|---|---|---|
| ActionCard#get_exist_value?(type, value) (action_card.rb:170; the u side wins even when its value mismatches, giving nil without trying the b side) | ai.rs:306 `exist` closure (Search/Greater/Below), feats3.rs:3240 (duck_apple) | same |
| ActionCard#get_exist_wld_card_value? (188) | ai.rs:325 SearchWld | same |
| ActionCard#check_exist_wld_card_value? (204) | feat.rs:545 search_check_wld_card (`up ? u_value : b_value`) | same |
| Feat.search_card / search_wld_card / greater_card / below_card / greater_card_set (feat.rb:298-412) | ai.rs:318-380 | same (deletes keyed by the card; no duplicate ActionCard in STAGE_DECK) |
| Entrant#search_check / search_check_wld_card / greater_check / below_check (or then xor) (entrant.rb:1626-1755) | feat.rs:487-560 | same. `@feat_battle_table_on_list[no] \|= bits` with a missing key would turn into `true` in Ruby (NilClass#\|). A script over chara_card.rb shows every path that reaches these resets the key first; the only exception, `check_feat_handled_slash_rakushasa_edition`, has no caller. So Rust's default of 0 never diverges |
| Rakshasa singleton `owner.greater_check` / `owner.get_battle_table_point` (7680-7735) | `ents[].rakshasa` flag, feat.rs:488 / entrant.rs:455 | same (non-SWD returns false/0 with no bits, and the singleton survives chara changes) |
| check_feat / check_feat_core / easing singleton (`instance_eval` of the eased code with `owner` = the card's owner and the local `range_free`, `__FEAT__` = the EX-mapped f_no) / check_feat_bg (uses `Feat.check_feat`, not the core, so easing is ignored, and no CAT check) / skip_check_feat / move_feat_forbidden? / get_feats_list_as_for / get_enable_feats / get_feats_range (`@feats` of self, target's enable list) | feats.rs:28-280, feat.rs:456-485 | same |
| get_type_table_count, get_type_table_count_both_faces, get_type_cards_count_both_faces, get_type_point_cards_both_faces, get_type_point_table_count (BLNK=0 path), get_same_number_both_sides_table_count, get_table_max_value, convert_to_arrow (88-93 ids), greater_check_of_type, table_count, get_table_card_types | inlined or helpers: passives.rs:282/496/504, feats3.rs:210/329/623/1151/1457/1709/1976/3119/3941, entrant.rs:500, feats.rs:105/171 | same at every call site (drain_soul, moondog, jump, precision_fire, sword_dance, claiomh_solais, burning_tail, pilum, fox_*, kengi, piano, kirigakure_calc, one_act, crows_claw, weave_world, restriction, three_card, skip_check_feat THREE_CARD, claymore) |
| get_card_points_set (≥10 values) | feats2.rs | known round-1 12-F7, not re-reported |
| get_type_point_below_table_count, get_equal_type_point_table_count, get_table_max_value_same_arrow_sword | none | dead (no callers in chara_card.rb or elsewhere) |

## (B) New findings

**B1 (low, UNREACHABLE with shipped data). Raul's trap-chase chain adds a nil check that Ruby does not have.**
- Ruby chara_card.rb:23168-23175:
  ```ruby
  if @cc.charactor_id == CHARACTOR_ID_RAUL && get_feat_nos.include?(FEAT_TRAP_CHASE)
    return if owner.cards.size == 0
    use_feat_event(@feats[FEAT_TRAP_CHASE])
    ...
    buffed = set_state(..., Feat.pow(@feats[FEAT_TRAP_CHASE]), 2);
  ```
- Rust traps.rs:183-190:
  ```rust
  let (no, dmg, st, ty) = if chase { (FEAT_TRAP_CHASE, 2, ...) } else { (FEAT_PANIC, 3, ...) };
  if self.feat_id(s, i, no).is_none() { return; }
  ```
- Ruby guards only the panic branch with `@feats[FEAT_PANIC].nil?`. For trap chase, a `get_feat_nos` containing TRAP_CHASE while `@feats` lacks it would send `use_feat_event(nil)`, deal the damage, and then raise in `Feat.pow(nil)`. Rust returns before doing anything.
- Trigger: this needs a Raul card whose inventory holds TRAP_CHASE in two slots, one of which Gregor's skill drain overrides (that deletes `@feats[TRAP_CHASE]`). FeatInventories.csv has no card with a duplicate feat_no, so this cannot happen with the shipped data. Confidence: CONFIRMED as a code difference, UNREACHABLE.

No other differences were found in this scope. The rounds 1-2 items touching it (12-F7 get_card_points_set, M2's raul_chain, which round 2 marked FIXED and I confirmed at traps.rs:182) are unchanged.

## (C) Residual gaps

- **R1.** I did not re-read the behaviour of the ~1000 hand-written feat and passive arm bodies beyond the routing checks above (name ↔ def, constant sets, the grouped arms). Rounds 14-17 and r2/14 compared those bodies line by line.
- **R2.** transform_of_fire in RULE_1VS1. Ruby's `@cards2 = [deck2.cards[0]]` is a separate array from the entrant's, so `@cards2[0].finalize_event` would finalize the **old** card: its listeners and hooks are removed and its `@event` becomes nil. Rust keeps the ghost's hooks. This is unreachable: only quest/QuestLand monster deck 10061 has the creator passive, and quests always use RULE_3VS3.
- **R3.** Sequel caching plugin identity. I assumed each `CharaCard[id]` read from memcached returns a fresh object, so a deck holding the same card twice does not share one `@event`. That is the infrastructure area's call.
- **R4.** Ruby `sort_by` stability in `raul_chain`'s lowest-value card pick: same assumption as the project-wide note in SUMMARY.md.

## Coverage stats

- Event wiring: 2843/2843 rule classes and 5/5 event lists compared independently with the JSON (0 differences). 1781/1781 func names routed (0 unhandled, 0 shadowed, 0 orphan). About 1000 arms constant-checked (5 explained differences). 821/821 shape entries' feat numbers checked.
- Lifecycle defs: init_card, init_event, remove_event, finalize_event ×2, cure_status, reset_feats, off_feat_all, chara_change, MultiDuel#initialize order, init_chara_card, transform_of_fire, override_my_feats, reset_override_my_feats, reset_override_feats, get_feat_ids, get_feat_nos, get_other_feats, delete_feat_hook, regist_feat_hook: 20/20 reviewed.
- Traps: 30 Ruby defs (trap core 10, batafly/road/claymore feats 18, raul chains 2): 30 reviewed, 4 dead (set_trap_status, get_trap_status, claymore_exploded, OpenTrap/UpdateTrap rules).
- Helpers: 3 get_exist_* + 5 Feat.search/greater/below + 17 Entrant table helpers + 9 CharaCardEvent check helpers = 34 reviewed, 3 dead.
- Findings: 0 high, 0 medium, 1 low (UNREACHABLE).
