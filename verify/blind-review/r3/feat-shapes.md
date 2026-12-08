# Round 3: semantic check of the feat "shapes" (gen_feat_table.py -> feat_table.rs -> feats.rs)

Ruby: app/server/src/model/chara_card.rb (CharaCardEvent), rule/entrant.rb, rule/event/{event.rb,chara_card_event.rb,entrant_event.rb}, model/feat.rb.
Rust: server-rs/tools/gen_feat_table.py, crates/unlight-server/src/rule/{feat_table.rs, feats.rs:29-70 / 244-279 / 304-349, entrant.rs:311-338 / 557-577, num.rs, feat.rs:62-65, chara.rs:342-867, event.rs:440ff}, protocol/duel_events.json.
Branch checked: `rb` (working tree is on rb).

## (A) What was covered

### A.1 Generator and table, checked independently with Ruby's own parser (not with the generator's regexes)

| Check | Method | Result |
|---|---|---|
| Table is the generator's current output | re-ran `gen_feat_table.py` on chara_card.rb, `cmp` with feat_table.rs | byte-identical, 821 rows |
| Each of the 821 names is defined exactly once in CharaCardEvent, and nowhere else in the file | `RubyVM::AbstractSyntaxTree` (Ruby 2.7.8), DEFN nodes under `class CharaCardEvent` | 821/821 have exactly 1 def, 0 redefinitions (so "first def wins" in the generator = Ruby's "last def wins") |
| Body really equals the shape template (body cut at the AST's `last_lineno`, not at the generator's `^ {4,5}end` regex) | same AST script, normalised the same way, with F replaced by the constant whose number is in the row | 0 mismatches; the 48 `(Nop, 0)` rows have an AST body of `nil` (truly empty) |
| Every empty-bodied zero-arg `*feat*` def is in the table | AST listing of empty DEFNs | 48/48 present. The 5 empty non-feat defs (`check_regene_state`, `finish_stigmata_state`, `finish_state_down_state`, `finish_stick_state`, `damage_multiplier`) are not in scope; the first 4 are `=> V::Nil` at chara.rs:416-418 |
| FEAT_*/PASSIVE_* values | `module_eval` of the real MASGN nodes from the CharaCardEvent AST, compared with all 512 `pub const` | 0 differences (FEAT 1..447, PASSIVE 1..65). Only other Rust copy is `PASSIVE_CREATOR = 7` in duel_ctrl.rs:42 (correct) |
| How each function is invoked in Ruby | all `class ... < EventRule` in chara_card_event.rb whose `func` is one of the 821 | 1675 rules, all `:type=>:after` (1659) or `:before` (16). No proxy, no instant. None of the 821 names is called directly or via `send` anywhere in app/server (scan of all .rb files) |
| The same rules on the Rust side | compared all 1675 rules with protocol/duel_events.json: func, type, hook obj, hook name, priority, goal; and checked guards/contexts/acts/start/finish are empty | 0 differences. Every one of the 821 functions has ≥1 rule |
| Return value | Ruby `send_all_hook` (event.rb:208-223) calls `li[i][0].call` and discards the result | Rust always returning `Some(V::Nil)` from a shape cannot be seen (no shape function is a proxy, and none is called for its value) |
| Name collisions | searched for the 821 names as string arms in chara.rs, feats*.rs, passives.rs, traps.rs, override_feats.rs, duel.rs, entrant.rs, event.rs | none. So the table arm is the only implementation, and chara.rs:864 `_ => feat_func` reaches it (no earlier `chara_func` arm intercepts) |

Shape counts: CheckBattle 331, CheckMove 95, UsePow 125, Use 126, OffUse 28, UseOff 8, Off 19, OffUseMove1 5, Nop 84 (36 `if @feats_enable[F]; end` + 48 empty bodies).

**Parameter space.** The only parameter slot in any shape is `F`, a FEAT_* Integer constant from 1 to 447. No template contains a Float literal, a negative number, a `rand` call or any other free value. The entrants used are fixed per shape (`@cc.owner`, and `@cc.foe` in OffUseMove1), and so are the event names. So "every parameter combination" reduces to: every F (checked above), plus the data each F reads at run time, which is `Feat.pow` for UsePow (see A.3).

### A.2 Line-by-line comparison of each primitive used in the templates

| Ruby primitive | Ruby semantics | Rust | Same? |
|---|---|---|---|
| `@cc.owner` | CharaCard `@owner`, set only in `init_card(ctxt, entrant, foe, ...)` (chara_card.rb:243; callers multi_duel.rb:87/89/151). There is no other `.owner =` anywhere | `charas[s][i].owner`, set only by `chara_init_card(s,i,owner)` with owner = s (duel.rs:163, passives.rs:84) | yes |
| `@cc.foe` | `@foe` from `init_card` = the other entrant. There is no `.foe =` anywhere | `1 - owner` | yes |
| `@feats_enable[F]` (truthiness) | Hash. Only `true`/`false` are ever stored (no other assignment exists, and the attr_reader is never used from outside). nil when absent | `fe()`: `any(no==F && v)` (feats.rs:29) | yes |
| `@feats_enable[F] = false` | updates the value in place (the key already exists, because the guard was true) | `set_fe` updates in place; it pushes only if absent (insertion order kept) | yes |
| `@feats[F]` | Hash lookup, nil if absent | `feat_id()` -> Option. `use_feat_event` passes `V::Nil` when absent (feats.rs:58-61) | yes |
| `Feat.pow(id)` | `@@pow_set[id]` = the DB `pow` column (integer), loaded once at start-up | `m.feat(id).pow()`: `row.pow` i64, and panics on nil like Ruby's `TypeError` on `+= nil` | yes |
| `owner.tmp_power += x` | plain getter/setter (entrant.rb:1259-1265, not overridden anywhere). Integer or Float | `Num += i64` (num.rs:243, `bin` keeps Float if already Float, Integer+Integer stays Integer) | yes |
| `owner.reset_feat_on_cards(F)` | `@feat_battle_table_on_list[F] = 0` (insert or update) | entrant.rs:333 (update or push) | yes |
| `check_feat(F)` | chara_card.rb:26031-26063 | `chara_check_feat` feats.rs:244-279. Same order: `@cc.using`, then `skip_check_feat` -> `off_feat_event`, set false, return; then `check_feat_core && SEAL<=0 && CAT<=0` -> set true + `on_feat_event` only if not already on; else reset + set false + `off_feat_event` only if it was on; not using -> reset; then the `@check_feat_range_free` block (reads the ivar after the hooks ran, same as Ruby; `owner.initiative`; `get_feats_range(owner, phase)` -> uniq, sort; `in_the_fog_event(true, range)` only if non-empty) | yes |
| `owner.point_check(Entrant::POINT_CHECK_BATTLE / _MOVE)` | entrant.rb:1216: `@table_on_list=0`; BATTLE -> the `bp_calc_resolve`/`dp_calc_resolve` **event** (hooks run), MOVE -> plain `mp_calc` (**not** the `mp_calc_resolve` event, so its 17 hooks do not run: a Ruby quirk); `point_update_event` if on-cards or point changed; update `@before_*` | entrant.rs:557-577: same branches, `ev("bp_calc_resolve"/"dp_calc_resolve")` and `ent_func("mp_calc")` (plain), same compare (`Option` None ≙ initial nil; Num eq compares Integer vs Float by value, like Ruby `5 != 5.0` is false), same update_skip handling. Constants BATTLE=0, MOVE=1 on both sides | yes (quirk kept) |
| `use_feat_event(id)` | UseFeatEvent -> `use_feat(id)`: duel bonus if not yet used and an origin feat (`size+1` taken before insert), mark used; Gregor redirect to COFFIN via plain recursive call | `ev(chara, "use_feat_event")` -> feats.rs:304 `"use_feat"` -> `chara_use_feat` (feats.rs:385-401), same order and logic | yes |
| `owner.move_action(1)` / `foe.move_action(1)` | the MoveAction **event** (func `:move`, entrant_event.rb:200), owner first, then foe | `ev(Ent(owner),"move_action",[1])`, then `ev(Ent(foe),...)` | yes |

### A.3 Shape by shape

* **CheckBattle / CheckMove**: `reset_feat_on_cards(F)` -> `check_feat(F)` -> `point_check(T)`. Rust feats.rs:310-314 runs the same three steps in the same order, with T chosen by the shape. Same.
* **UsePow**: `if fe { owner.tmp_power += Feat.pow(@feats[F]) }`. Rust feats.rs:316-319 is the same. Data: all 125 UsePow feat_nos were looked up in app/server/data/csv/ja/Feats.csv. No pow is negative, Float or blank. Feat_no 380 (`check/use_collection_feat`) has no row at all, so no card can own it, and its hooks are never registered: unreachable.
* **Use**: `if fe { use_feat_event(@feats[F]) }`. Same.
* **OffUse / OffUseMove1**: set false, then `use_feat_event`, then (Move1 only) owner then foe `move_action(1)`. Rust feats.rs:326-334 does the same in the same order.
* **UseOff**: `use_feat_event`, then set false. Rust feats.rs:336-340 keeps this order. The order matters if a `use_feat` hook reads `@feats_enable`, and Rust keeps it.
* **Off**: set false. Same.
* **Nop**: does nothing. Ruby reads one Hash entry or has an empty body; neither has a side effect. Same.

### A.4 End-to-end samples (Ruby def -> table row -> event rule -> Rust execution), 30 feats

All rows below were read in full (output in r3/samples.txt). Each Ruby body matches the template, the row's feat number equals the Ruby constant, and the rules in duel_events.json equal the Ruby rules.

| Shape | Feat (chara_card.rb line) -> row | Ruby hook |
|---|---|---|
| CheckBattle | check_smash_feat (4212) -> (CheckBattle, 1) | after owner attack_card_add/remove/rotate_action |
| CheckBattle | check_deffence_shooting_feat (6322) -> 47 | after owner deffence_card_add/remove/rotate_action |
| CheckBattle | check_anger_back_feat (25519) -> 447 | after owner attack_card_* |
| CheckMove | check_power_stock_feat (4931) -> 12 | after owner move_card_* |
| CheckMove | check_hachiyou_feat (12132) -> 169 | after owner move_card_* |
| CheckMove | check_acceleration_feat (25374) -> 444 | after owner move_card_* |
| UsePow | use_smash_feat() (4225, `tmp_power+=` with no spaces) -> 1 | after owner bp_calc_resolve |
| UsePow | use_demonic_feat (10762) -> 138 | after owner bp_calc_resolve |
| UsePow | use_stamp_feat (25353) -> 443 | after owner bp_calc_resolve |
| Use | finish_bloody_howl_feat (4267) -> 235 | after duel determine_battle_point_phase |
| Use | finish_calm_back_feat (10231) -> 127 | same |
| Use | finish_anger_back_feat (25550) -> 447 | same |
| OffUse | finish_smash_feat (4233) -> 1 | same |
| OffUse | finish_aiming_feat (4311) -> 2 | same |
| OffUse | finish_quick_draw_feat (24340) -> 420 | same |
| UseOff | use_deffence_shooting_feat_damage (6345) -> 47 | after duel determine_battle_point_phase |
| UseOff | finish_wit_feat (7125) -> 65 | after duel determine_move_phase |
| UseOff | finish_franken_tackle_feat (24880) -> 432 | after duel determine_battle_point_phase |
| Off | finish_karmic_ring_feat (5279) -> 18 | after duel determine_battle_point_phase |
| Off | disable_atom_heart_feat (12958) -> 186 | **before** duel change_initiative_phase, and **before** finish_turn_phase |
| Off | finish_brambles_feat (24838) -> 431 | after duel finish_move_phase |
| OffUseMove1 | finish_eating_one_feat (8063) -> 79 | after duel determine_battle_point_phase |
| OffUseMove1 | finish_roar_feat (8792) -> 94 | same |
| OffUseMove1 | finish_dark_profound_feat (17128) -> 274 | same, priority 30 (JSON `["duel","determine_battle_point_phase",30]`) |
| Nop(F) | use_shadow_shot_feat (5047) -> (Nop, 13) | after owner bp_calc_resolve |
| Nop(F) | finish_puppet_master_feat (9408) -> 108 | after **foe** battle_phase_init_event |
| Nop(F) | use_directional_beam_feat (25140) -> 440 | after owner bp_calc_resolve |
| Nop(0) | use_misfit_feat (6475, empty) -> (Nop, 0) | after owner dp_calc_resolve |
| Nop(0) | finish_death_control_feat (7044, empty) -> (Nop, 0) | after duel determine_battle_point_phase |
| Nop(0) | use_foab_feat (25425, empty) -> (Nop, 0) | after owner bp_calc_resolve |

Example trace (finish_eating_one_feat). Ruby: the determine_battle_point_phase after-hook runs. If `@feats_enable[79]` is true, Ruby sets it false, fires UseFeatEvent(@feats[79]) (duel bonus on first use, Gregor redirect), then owner.move_action(1) runs `move(1)` with its hooks and finish handlers, then foe.move_action(1). Rust: `ev` runs the after-hook `Hook::Func(Chara(s,i),"finish_eating_one_feat")`, then chara_func -> feat_func -> table `(OffUseMove1,79)`, then fe/set_fe/use_feat_event/ev(move_action owner)/ev(move_action foe) in the same order.

## (B) New findings

**None.** For every shape and every table row, the Rust generic implementation does what the Ruby body does: same statements, same order, same objects, same events, same constants, and the same Integer/Float behaviour for `tmp_power`. The Ruby quirks inside the shapes are reproduced:
- `point_check(MOVE)` calls plain `mp_calc` and skips the `mp_calc_resolve` hooks.
- `check_feat` reads `@check_feat_range_free` after the on/off hooks.
- UseOff fires the event before it disables the feat.

Notes, all unreachable or not observable:
1. feat_no 380 (FEAT_COLLECTION) is in the table (check = CheckBattle, use = UsePow) but has no row in Feats.csv. If a DB ever had such a row with a NULL pow, both sides would raise or panic on `+=`. Unreachable with the shipped data.
2. Rust `feat_pow` and `chara_check_feat` panic with "feat N not on the card" where Ruby would raise TypeError/NoMethodError on `@feats[F] == nil`. Both are a failure, and the state needed (a feat enabled or checked without an `@feats` entry) cannot happen, because `check_feat_core(@feats[F])` raises before the enable flag can be set, and override_feats deletes from both hashes.
3. Shape functions return `nil` in Rust even when Ruby would return a value (e.g. the new `tmp_power`). This is never observable: all 1675 wirings are before/after hooks, `send_all_hook` discards the result, and no Ruby code calls these methods directly.

## (C) Residual gaps (not re-verified here; covered by other rounds or out of scope)
- The generic event engine itself (`World::ev`, hook insertion and sort, `Hook::Remove` goals, `send_all_hook` re-scan when the list changes): I trusted it and checked only the rule data.
- `CHARA_FEAT_EVENT_NO` (feat_no -> rules registered at card init and on override_skill): generated by dump_duel_events.rb from Ruby. I did not diff it again in this round.
- Inside `check_feat`: `skip_check_feat` per-feat cases, `check_feat_core` with the easing singleton (`instance_eval` of the eased condition), and `Feat.check_feat` conditions. Round 1 file 13 covered these; I did not re-verify them line by line.
- Whether a Rust panic maps to the same connection/duel outcome as a Ruby exception in a hook: this is global error handling, outside this scope.

Scripts used (scratch only): r3/shape_ev.py, r3/direct.py, r3/ast_check.rb, r3/empty.rb, r3/consts.rb, r3/samples.py (output r3/samples.txt).
