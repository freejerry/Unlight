# Round 12 / B: passives.rs, feats.rs, feat.rs, override_feats.rs, traps.rs, feat_table.rs: whole-file re-read

Repo /home/user/Unlight, HEAD = c0c9197 (rb). Ruby: app/server/src/model/chara_card.rb (CharaCardEvent), model/feat.rb, rule/entrant.rb helpers, rule/multi_duel.rb#init_chara_card.
Blindness: no tests/, fixtures, tools/compare, tools/legacy, READMEs, .md files under server-rs, commit messages or memory, and I did not read gen_feat_table.py. I checked feat_table.rs directly against Ruby with my own scripts (scratch: `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r12b/`). I disregarded the parity claims in Rust comments. feat.rs has an inline `#[cfg(test)] mod tests` at the end of the file; I did not use it as evidence.

## (A) Coverage: every function in the six files and its Ruby counterpart

### passives.rs (1350 lines, read top to bottom)

| Rust | Ruby | Status |
|---|---|---|
| consts TURTLES_ID, ROCK_SPIRITS_ID, NOICHROME_ID, WIT_PASSIVE_RATES, MOVE_EVENT_CARDS 95..99, LONSBROUGH [3,20,27,48], EVENT_LEADERS201606/09, CC_KIND_*, DUEL_MSGDLG_* | chara_card.rb 571-575, 1790, constants.rb:250-258, common_constants.rb:1671, locale_constants.rb_sb:408/411 | same |
| transform_of_fire :42 | transform_of_fire 26232 + Entrant#change_current_chara_card 397 + MultiDuel#init_chara_card 149 | same (ghost-card model; `unimplemented!` branch is unreachable, as in R2 of round 3) |
| now_min :97 | `Time.now.min` | same (w.now is refreshed to wall-clock micros before each tick and command) |
| unlight_charactor_id :106 | CharaCard#unlight_charactor_id 204 | same |
| target_charactor_id :116 (`pow/10`) | gen_target_charactor_id (`pow.to_s.chop.to_i`) | same for every integer, negatives included |
| on/off_passive_event, check_passive, check_and_on_passive, force_on/off_passive :120-146 | 26142-26165 | same |
| finish_passive helper :149 | the common `if pe; off_passive_event; pe=false; end` finish | same (used only where Ruby has that exact shape) |
| set_resist / set_all_resist :156/:162 | set_all_resist / crear_all_resist 2087-2101 | same |
| buff_self_always / stigmata_add :174/:179 | set_state + on_buff_event (unconditional) / guardian_of_life 3057-3089 | same |
| keep_table_cards / return_kept_card :193/:206 | use_cooly_* / use_burning_embers_* 2511-2610 | same (table cleared first; shuffle; deck/hand checks; grave_dealed_event; force_off) |
| discard_foe_cards :224 | moon_shine / disaster_flame `foe.cards.shuffle` + `pow.times` | same |
| passives_fn arms 1-65 (additional_draw … guardian_of_life) | 858-3099, every `def *_passive*` | same: all 154 passive defs compared branch by branch (conditions, order of events, rand() calls, integer/float arithmetic) |
| debuff_curse_care :1343 | debuff_curse_care_passive 1895 | same (buff_foe = set_state + on_buff_event(false, …) if buffed) |

Points I re-verified because they are easy to get wrong:
- `rand(99)` in liberation; `rand(100)` in jump, which is consumed even when the card is not in use; `rand(11-@awcs_stack)`; `rand(3)` for td; mistake's `rand(100)`.
- harden `(tmp_damage/4).to_i` uses Num floor division.
- carapace_break / rock_crusher / damage_multiplier: `*1.5` then `to_i`.
- lonsbrough `(d*1.5).ceil`.
- moon_shine damages `duel.second_entrant`, a Ruby quirk the port keeps.
- disaster_flame / high_protection send `off_passive_event` unconditionally.
- ev201606/09/12 and servo_skull call `force_off_passive` even when the card is not in use.
- puppet_master: `return` from the second loop is the same as `break`.
- awcs `@awcs_stack.nil?`: `V::I(0)` counts as truthy, as it does in Ruby.
- jump restore compares against `@cc.status`; the snapshot is taken from `owner.current_chara_card.status`.

### feats.rs (780 lines)

| Rust | Ruby | Status |
|---|---|---|
| fe / set_fe / feat_id / feat_pow / use_feat_event / on/off_feat_event | `@feats_enable[]`, `@feats[]`, `Feat.pow`, events | same (Hash insertion order kept) |
| get_feats_list_as_for :71 | 19744 (feat_no comes from the live row; caption is the boot `@@condition_str_set`) | same |
| get_enable_feats :84 | 26109 | same |
| move_feat_forbidden :94 / skip_check_feat :118 | 25954 / 25963 | same (all 11 cases; Charactor.attribute is split on "," and compared exactly) |
| table_card_types :103 | Entrant#get_table_card_types 1475 | same |
| set_pe / pe | `@passives_enable` | same |
| ent_type_point_table_count :170 | Entrant#get_type_point_table_count 1512 | same |
| chara_check_feat_bg :186 | check_feat_bg 26121 | same (uses Feat.check_feat and ignores easing) |
| check_feat_core :210 | check_feat_core 26104 + singleton from create_easing_check_feat | same (an empty eased code gives `instance_eval("")` = nil, which is false) |
| easing_card_condition :219 | 26273 + get_feat_inventories_index | same |
| chara_check_feat :244 | check_feat 26031 | same |
| get_feats_range :282 | 26067 | same |
| feat_func shapes + generic events :304 | use_passive / change_chara_card / on_rage_against / on_passive / off_passive / change_feat / update_feat_condition / on/off_lost_in_the_fog / in_the_fog | same |
| chara_use_feat :389 | use_feat 25777 + origin_feat? | same except N1 (nil id) |
| set_state / set_special_state / on_buff_event / buff_self | set_state 26168 | same (rand(100)+1, then the `state[2] > r` reject, then caps at 9) |
| damaged_event(_nh), healed_event, use_feat_id_event | — | glue |
| attribute_party_damage :507 | 778 | same (SINGLE/RANDOM/ALL/HP_MIN; HP_MIN sort-stability assumption as in SUMMARY) |
| damage_to_index :557 | 821 (attribute_damage is applied to self's `foe`, not to `target`; loyalty redirect) | same |
| instant_kill_guard :580 | instant_kill_guard? 995 + set_instant_kill_base_damage | same |
| passive_pow :594 | PassiveSkill.pow(@passives[no]) | same |
| attribute_damage(_num) :605 | attribute_damage 637 (sharpen edge reads `@cc` for the finish test; volition deflect inlined with rand(100)<33; all 11 attributes; tmp_focus; hurt/cause magnification; damage multiplier, carapace and rock crusher multipliers) | same; see note N2 (ZAKURO calls instant_kill_guard twice, no observable effect) |

### feat.rs (638 lines)

| Rust | Ruby (model/feat.rb unless noted) | Status |
|---|---|---|
| FeatRow / Feat::new / pow / caption / dice_attribute | initialize_condition_method, Feat::pow, caption, Feat::dice_attribute | same (NULL handling = round-1 F4, known) |
| COND_DIST / COND_CARD / PHASES tables | COND_DIST / COND_CARD / COND_PHASE | same (round-1 data verification over 1728 rows; tables unchanged) |
| card_matches / finish / gen_check / gen_ai_dist / gen_ai_card / gen_ai_phase / parse_ai_dist / ruby_to_i | condition_check_gen, ai_dist_cond_gen, ai_card_cond_gen, ai_phase_cond_gen | same |
| Cond::parse / check_cond | the `condisin_fN` eval and `&&` short-circuit | same (empty gives false, round-1 F3 is now fixed in check_cond :465) |
| ruby_split / easing_condition_all_type | chara_card.rb easing_condition_all_type 26318 | same: nil-split raise, REDUCTION_TYPE_PRIORITY delete-first, `-`-op sign flip, clamp 1..9, `W*n` expansion + chop |
| sign_to_string | Feat.sign_to_string 429 | same (including the nil cases for ":" and "A:") |
| World::check_feat | Feat.check_feat 556 | same |
| greater_check / below_check / search_check / search_check_wld_card / get_max_value_type | entrant.rb 1712 / 1729 / 1626 / 1692 / 1797 (+ greater_check_type_set 1774, table_count 1852) | same (rakshasa singleton = flag) |

### override_feats.rs (184 lines)

| Rust | Ruby | Status |
|---|---|---|
| ov_get / feats_delete / feats_set | `@override_feats[i]`, `@feats.delete`, `@feats[k]=` | same (order: delete, then set, which appends) |
| get_feat_ids / get_feat_nos | 21799 / 21807 | same |
| delete_feat_hook / regist_feat_hook | 21909 / 21919 | same |
| get_other_feats | 21870 | same (later-wins on duplicate feat_no) |
| reset_override_feats | 3941 | same (nil owner_index raises a TypeError in Ruby and panics in Rust) |
| override_my_feats | 21817 | same (actor branch: `@override_feats[3]` nil raises NoMethodError in Ruby and panics in Rust; non-actor: N resets while iterating; recompute get_feat_nos after the resets; f_no_src live; special-state rand) |
| reset_override_my_feats | 21883 | same |
| change_feat_event | change_feat 25832 | same |

### traps.rs (373 lines)

| Rust | Ruby | Status |
|---|---|---|
| TRAP_KEEP_TURN, STABLE/INSTANT kinds, CHARACTOR_ID_RAUL | 25578-25592, 23167 | same |
| trap_get / trap_mut / trap_update_event / set_trap / check_trap_state / update_trap_all | 25672 / 25682 / 25698 | same (a hash key that already exists keeps its position) |
| open_trap_check (guard in chara.rs:808) | 25595 | same |
| progress_trap (guard chara.rs:802) | 25640 | same |
| open_trap | 25706 + close_trap 25751 | same (MOV/DEF set_state on the trapped card itself, on_buff from the foe card; DEF shuffle + discard; CLAYMORE `[-1,1].shuffle.pop` = l[1], chain on the foe's post-move card; close uses the copied visibility) |
| raul_chain | use_trap_chase_feat_chain 23168 / use_panic_feat_chain 23240 | same except known round-3 B1 (unreachable) |
| reset_on_list_by_type_set | Entrant 1781 | same |
| batafly_distance / batafly_min_val | batafly_feat_type_to_distance 25756 / `@easing_feat_list.key?(@feats[ATK])` | same |
| traps_feat: check_batafly_{mov,atk,def,sld}, determine_distance_batafly_mov, finish_batafly_mov, use_batafly_{atk,def,sld}, finish_batafly_{atk,def,sld}, use_road_of_underground(_finish_move), finish_road_of_underground, finish_claymore | 17204-17380, 17832-17865, 23130 | same (reset_feat_on_cards = clear_feat_battle_table_on_list; SLD checks `@feats[DEF]` while DEF checks `@feats_enable[SLD]`) |

### feat_table.rs (1357 lines, generated): checked against Ruby directly, without the generator

- **Constants.** I evaluated chara_card.rb 425-560 (the multiple-assignment `= (1..N).to_a` blocks) with Ruby 2.7.8 (`r12b/ev.rb`) and diffed the result with all `pub const FEAT_*/PASSIVE_*` lines: 447 FEAT plus 65 PASSIVE = 512 names, **0 differences**.
- **Shape table.** I wrote my own Python extractor (`r12b/shapes2.py`). It cuts each CharaCardEvent def body, strips comments and whitespace, folds `@cc.owner.` into `owner.`, and matches the body against a template for its shape, then resolves the constant to a number. Of 821 entries, 773 match exactly. The other 48 are all benign:
  - 42 `Nop` entries have a body of `if @feats_enable[X]; end`, an empty `if` with no effect.
  - 6 `CheckBattle` entries are the known mis-indented-`end` bodies; my extractor picked up one extra `end`.
  - 5 `OffUseMove1` entries write `@cc.foe.move_action(1)`, which is the same as `foe.move_action(1)`.
  - No feat number is mismatched and no def is missing.

## (B) New findings

No high or medium findings. Fixes from earlier rounds still hold:
- F3: check_cond returns false on an empty term list.
- r2 N1: the caption now comes from `boot_caption`.
- r3: the live feat_no is used in override and use_feat.

I found no interaction where one fix undoes another, and no Ruby method in these files that is ported twice with only one copy fixed. The one partly duplicated path is that `attribute_damage` holds the multiplier logic for both passives and feats. Its carapace, rock crusher and damage-multiplier factors use the same pow mapping as the passives.rs `use_*` arms: `1` maps to 1.5, otherwise the digit or pow.

### N1 (low, UNREACHABLE with consistent state): `use_feat_event(nil)` returns nil in Ruby and panics in Rust
- Ruby chara_card.rb:25777-25792:
  ```ruby
  def use_feat(id)
    unless @used_feats[id]
      @cc.owner.duel_bonus_event(...) if @cc&&@cc.owner&&origin_feat?(id)   # false for nil
      @used_feats[id] = true
    end
    if @cc.charactor_id == GREGOR ... Feat[id].feat_no   # only Gregor reaches this
    id
  ```
  With a nil `id` on a non-Gregor card, Ruby records `@used_feats[nil]` and returns nil, and the listeners get nil.
- Rust feats.rs:350-353 `"use_feat" => { let id = a(0).i(); ... }`: `V::Nil.i()` panics with "not an integer". `use_feat_event` (feats.rs:57) passes `V::Nil` when `@feats[no]` is missing.
- Trigger: a feat function gated by `@feats_enable[X]` whose `@feats[X]` entry is gone. override_my_feats and reset delete `@feats[fno]` for borrowed `other_feats` without deleting `@feats_enable[fno]` (chara_card.rb:21843-21845 and 21895). However, the hooks of those other feats are never registered on the borrower: `regist_feat_hook` runs only for `f_no_src`. So their check/use/finish functions never run there, and every use_feat_event call site in Ruby is gated by `@feats_enable`. I found no path that reaches this. Recorded as a code difference only. Confidence: CONFIRMED code difference, UNREACHABLE.

### N2 (note, no observable effect): ATTRIBUTE_ZAKURO evaluates `instant_kill_guard?` twice
- Ruby chara_card.rb:704-709 evaluates `instant_kill_guard?(target)` once in each branch.
- Rust feats.rs:691-703 computes `let g = self.instant_kill_guard(target)` up front and calls it again in the `d != 99` branch.
- The only side effect is `target.instant_kill_damage = pow`, which is idempotent. There is no RNG, no event and no DB write, so the outcome is identical. Not counted.

### N3 (note, unreachable with shipped data): negative PassiveSkill pow in the damage multiplier
- Ruby `gen_multipler_num(pow)` uses the last character of `pow.to_s`, so -15 gives 5. Rust uses `pow % 10` (passives.rs:1125, feats.rs:729), so -15 gives -5. `gen_target_charactor_id` agrees for negatives.
- PassiveSkills.csv (ja) has no negative pow (minimum 0; passive 49 rows are 30121-30123). Not counted.

### N4 (note, unreachable): fertility finish without its pre-hook
- Ruby chara_card.rb:2268 raises a NoMethodError on `@fertility_reserved_cards.include?` only when a newly drawn ARW card is in hand: `nil.include?` is reached through `&&`.
- Rust passives.rs:1052 calls `.cards()` on the Nil var and panics whenever `pe` is true.
- `pe` is set at the `start_turn_phase` before hook, and the pre-hook runs at the after hook of the same phase. The finish runs at `refill_event_card_phase`. A card cannot reach the finish with `pe` true without the pre-hook having run. Not counted.

## (C) Residual gaps
- I did not re-check the `CHARA_*_EVENT_NO` lists or the `duel_events.json` routing (round 3 checked all 2843 rules and 1781 names). The dispatcher order in `feat_func_manual` (feats_1 → 2 → 3 → traps → passives) relies on that round's result that no name is shadowed.
- The ghost-card transform in RULE_1VS1 is still R2 of round 3 (unreachable).
- The sort-stability assumption (HP_MIN target, raul_chain `sort_by`) is the project-wide glibc `qsort_r` note.
- feats1.rs helpers used here (special_deal, steal_deal, buff_foe, off_buff_self, get_hps, sort_by_rand) were read only for the call sites in these files; they belong to another reviewer's file.

## Coverage stats
- Ruby defs in scope:
  - chara_card.rb 630-3116: 193 (attribute_damage, party damage, the 154 passive defs, helpers)
  - chara_card.rb 25575-26386: 59 (traps, generic feat events, check_feat family, easing, set_state …)
  - override/hook block 21797-21930: 7, plus reset_override_feats
  - batafly/road/claymore/raul: 17 (17200-17420, 17832-17865, 23130-23290)
  - feat.rb generators and checks: 12 live (the rest are dead, per round 1)
  - entrant.rb helpers: 9
  - Total about 298.
- Reviewed: all of them. Two of these are ported outside my files and were not compared here: set_state_raid (chara.rs:270, called from raid.rs) and get_battle_table_range (feats3.rs:391). Not found in Rust: set_trap_status, get_trap_status, claymore_exploded, damage_multiplier (an empty def), finish_state_proc, get_active_status. These have no callers in the 13 servers, which makes them dead code.
- feat_table.rs: 512/512 constants and 821/821 shape entries verified independently.
- New findings: 0 high, 0 medium, 1 low (N1, unreachable), plus 3 notes not counted.
