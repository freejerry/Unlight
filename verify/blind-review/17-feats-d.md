# 17 — Feats D: chara_card.rb 19623–end (kirigakure … anger_back, traps, generic feat/passive helpers)

Ruby: `app/server/src/model/chara_card.rb` lines 19623–26386 (485 `def`s).
Rust: `server-rs/crates/unlight-server/src/rule/` mainly `feats3.rs`, `feat_table.rs` (generated shapes), `feats.rs`, `feats1.rs`, `feats2.rs`, `traps.rs`, `override_feats.rs`, `chara.rs`, `passives.rs`, `feat.rs`.

## Method notes

- `feat_table.rs` comes from `tools/gen_feat_table.py`. It sorts a def into a "shape" only when its comment-stripped body exactly equals one of 9 templates. For every one of the 199 shape-dispatched defs in my range, I checked independently that the Ruby body (from the def up to the next `def`/`regist_event`) has exactly the template length. So no truncated body was misclassified. The Rust shape executor (`feats.rs:303-349`) matches the templates. In this file, `def` names are unique (the only duplicate is `finalize_event`, outside my range), so the generator's "first wins" rule never differs from Ruby's "last wins".
- I read the 286 hand-ported defs side by side with Ruby.
- The port assumes `sort_by`/`sort!{}` is stable (Ruby 2.7 on glibc `qsort_r`, a merge sort; see the comment at `feats.rs:545`). The ties this matters for are in collection, gaze, probe, the Raul chains and damage_transfer. I did not count this as a difference, but it is a platform assumption.

## Coverage table (condensed)

Status: `same` = reviewed, no behavioural difference; `shape` = generated common body, verified; `DIFF` = see Findings; `dead` = not called anywhere in Ruby.

| Ruby def(s) (line) | Rust | Status |
|---|---|---|
| 199 shape defs (check_*_feat CheckBattle/CheckMove, use_* UsePow/Use, finish_* Use/OffUse/UseOff/Off/OffUseMove1, empty Nop) | feat_table.rs + feats.rs:307-348 | shape |
| check_kirigakure_feat_foe 19636, use_kirigakure_feat_calc 19653, use_kirigakure_feat 19667, _det_change 19684, _phase_init 19700, _defense_done 19718, finish_kirigakure_feat_owner_damaged/do_damage/finish_turn 19756-19776 | feats3.rs:1969-2058 | same |
| check_feat_range_free= / ? 19709/19713, hiding? 19793 | struct fields `check_feat_range_free`, `hiding` (chara.rs:243) | same |
| recheck_battle_point 19730 | feats3.rs:53 | same |
| get_feats_list_as_for 19744 | feats.rs:73 | same |
| finish_kirigakure_effect 19784 | feats3.rs:418 | same |
| use_mikagami_feat 19813, same_card? 19844, finish_mikagami_feat 19852 | feats3.rs:2061, 234, 2086 | same |
| use_mutual_love_feat_damage / _const_damage 19898/19915 | feats3.rs:2098/2108 | same |
| use/finish_mere_shadow_feat, _dice_attr 19950-19975 | feats3.rs:2131-2155 | same |
| finish_scapulimancy_feat 20000 | feats3.rs:2157 | same |
| use_soil_guard_feat(_damage) 20037/20046 | feats3.rs:2176/2182 (keeps Ruby's @cc-status quirk) | same |
| finish_carapace_spin_feat 20079, use_vendetta_feat 20105 | feats3.rs:2195/2204 | same |
| finish_avengers_feat 20147 | feats3.rs:2210 | DIFF (F3, likely unreachable) |
| check/use_sharpen_edge_feat 20174/20187, finish_sharpen_edge_feat 20200 | feats3.rs:2232/2239; finish body inlined at feats3.rs:2272-2283 and feats.rs:623-626 | same |
| finish_hacknine_feat 20229, finish_black_mageia_feat 20263, use_corps_drain_feat_damage 20306, finish_invert_feat 20346 | feats3.rs:2285-2340 | same |
| night_hawk ×5 20376-20445 | feats3.rs:2342-2387 | same (F6 cosmetic) |
| finish_phantom_barrett 20477, use/finish_one_act 20527/20537, finish_final_barrett 20603 | feats3.rs:2388-2478 | same |
| grimmdead calc/move_before/move_after 20640-20664 | feats3.rs:2480-2498 | same |
| use_wunderkammer_feat_damage 20715, use_constraint_feat_damage 20767 | feats3.rs:2500/2517 | same |
| finish/use_renovate_atrandom_feat(_damage) 20824/20854 | feats3.rs:2599/2543 | same |
| use_backbeard_feat_damage 20953, shadow_stitch ×2 20982/21001 | feats3.rs:2606-2631 | same |
| use_mextli_feat 21030, finish_mextli_feat 21040 | feats3.rs:2633; finish inlined at feats3.rs:2660-2663 | same |
| rivet_and_surge ×3 21063-21082, finish_phantomas_feat 21105 | feats3.rs:2666-2690 (+ phantomas() 431) | same |
| finish_danger_drug 21224, three_thunder/prime_heal/four_comet ×6 21253-21381 | feats3.rs:2693-2751 | same |
| club/knife jugg deal + finish 21424-21495 | feats3.rs:2753-2791 | same |
| finish_blowing_fire 21527, balance_ball ×2 21571/21597 | feats3.rs:2792-2845 | same |
| bad_milk ×6 21622-21674 | feats3.rs:2846-2883 | same |
| mira_hp ×2 21706/21719, skill_drain ×3 21754-21773 | feats3.rs:2884-2944 | same |
| get_feat_ids/get_feat_nos/override_my_feats/get_other_feats/reset_override_my_feats/delete_feat_hook/regist_feat_hook 21799-21922 | override_feats.rs:41-169 | same |
| use/finish_coffin 21946/21955, dark_eyes ×3, use_crows_claw 22047 | feats3.rs:2956-3027 | same |
| finish_crows_claw_feat 22067 | feats3.rs:3028 (chara_feat_nos 117) | **DIFF (F1)** |
| use_mole_feat_damage 22119, sunset ×2, vine ×3, grape_vine ×2, thunder_struck ×2, weave_world ×2 | feats3.rs:3042-3142 | same |
| collection ×5 + init_collection 22398-22461 | feats3.rs:3143-3186 (init inlined) | same |
| restriction ×2, finish_dabs, use_vibration, use_tot_feat_damage, finish_duck_apple, use_rampage_feat_damage | feats3.rs:3188-3289 | same (F7 data edge) |
| check/use/finish/_damage scratch_fire, check/finish blue_ruin | feats3.rs:3291-3358 | same (F7) |
| use_third_step_feat_damage 22879 | feats3.rs:3360 | DIFF (F4, crash path only) |
| finish_third_step, metal_shield ×2, magnetic_field ×2, afterglow, keeper ×2, healing_schock | feats3.rs:3376-3454 | same |
| finish_claymore_feat 23130 | traps.rs:361 | same |
| claymore_exploded 23145 | — | dead (never called) |
| use_trap_chase_feat_chain 23168, use_panic_feat_chain 23240 | traps.rs:179 raul_chain | **DIFF (F2)** |
| use_trap_chase_feat_damage, use_panic_feat_damage, finish_bullet_counter, use_bean_storm, finish_joker, familiar ×2, crown_crown dmg, riddle_box dmg | feats3.rs:3456-3547 | same |
| flutter_sword_dance, ritual_of_bravery ×2, hunting_cheetah ×2, use_probe_feat | feats3.rs:3549-3613 | same |
| tailoring/cut/sewing/cancellation 23749-23874 | feats3.rs:3615-3685, 3469 | same |
| seiho/dokko/nyoi 23936/23990/24042, kongo ×2, carp_quake, carp_lightning ×2 | feats3.rs:3687-3799 | same |
| field_lock, arrest ×2, quick_draw, gaze ×2, monitoring ×2, time_lag_draw/buff, damage_transfer, cigarette, three_card ×2, card_search, all_in_one ×2, fire_bird, brambles ×2, franken ×4, moving_one_r ×5, arrogant, eating, harf_dead ×2, machine_cell, heat_seeker ×2, directional_beam, delta, sigma ×3, stamp, acceleration ×2, foab, white_moon ×5, anger_back ×2 | feats3.rs:3801-4335 | same |
| open_trap_check 25595, progress_trap 25640 | chara.rs:801-811 guards + traps.rs:68/99 | same |
| set_trap, check_trap_state, update_trap_all, open_trap 25673-25706 | traps.rs:44/58/63/125 | same |
| set_trap_status 25689, get_trap_status 25693 | — | dead (no callers) |
| close_trap 25751, batafly_feat_type_to_distance 25756 | inlined at traps.rs:173 / traps.rs:221 | same |
| use_feat 25777, origin_feat? 25797 | feats.rs:392 (origin inlined) | same |
| use_passive, change_chara_card, on_feat, off_feat, change_feat, update_feat_condition, on/off_lost_in_the_fog, in_the_fog | feats.rs:355-385, chara.rs:351 | same |
| off_feat_all 25838 | chara.rs:283 (returns an array, not the hash; the only caller, `Entrant#sealed`, has its return value ignored by the controller) | same |
| on/off_transform_sequence, on/off_transform, off_transform_status_reset | feats1.rs:137/144 (reset inlined), chara.rs:370/375 | same |
| off_field_effect 25888 | feats2.rs:30 | same |
| owner/foe/duel/deck | World accessors | same |
| move_feat_forbidden?, skip_check_feat, check_feat, get_feats_range, check_feat_core, get_enable_feats, check_feat_bg | feats.rs:94/117/243/282/209/84/187 | same |
| get_battle_table_range 26083 | feats3.rs:395 | same |
| check_passive, check_and_on_passive, force_on/off_passive | passives.rs:122-140 | same |
| set_state 26168, set_state_raid 26181 | feats.rs:443/456, chara.rs:268 | same |
| finish_state_proc 26191, get_active_status 26214 | — | dead (no callers) |
| get_hps, use_end?, steal_deal, discard, regist_dice_attribute | feats1.rs:121, chara.rs:321, feats1.rs:47, chara.rs:307, chara.rs:293 | same |
| transform_of_fire 26226 | passives.rs:45 | DIFF (F5, unreachable with shipped data) |
| easing_card_condition, create_easing_check_feat, singleton check_feat_core, get_feat_inventories_index, easing_condition_all_type | feats.rs:218 (create/index inlined), feats.rs:209, feat.rs:363 | same |

## Findings

### F1 (medium, LIKELY): `finish_crows_claw_feat` reads the inventory's feat_nos and ignores skill-drain overrides
- Ruby chara_card.rb:22067-22080:
  ```ruby
  feat_nos = get_feat_nos          # override-aware (21808: @override_feats[i][:feat_no])
  if feat_nos.include?(FEAT_DARK_EYES) && @feat_crows_clow_level > 1
    @feats_enable[FEAT_DARK_EYES] = true
  ...
  if feat_nos.include?(FEAT_DARK_EYES) && feat_nos.include?(FEAT_SUNSET) && @feat_crows_clow_level > 2
    @feats_enable[FEAT_SUNSET] = true
  ```
- Rust feats3.rs:3030 calls `self.chara_feat_nos(s, i)`. The function at feats3.rs:117-119 is documented as "get_feat_nos (no override feats)":
  ```rust
  self.charas[s][i].row.feats.iter().map(|(_, id)| self.m.feat(*id).row.feat_no).collect()
  ```
  It should use `get_feat_nos(s, i)` (override_feats.rs:47).
- **Trigger:** Gregor (charactor 64) uses Skill Drain at pow 4 or 5 on the crows-claw character. This calls `override_my_feats(target_index, COFFIN_*)`, which replaces a random slot. If the replaced slot is DARK_EYES (or SUNSET), and within the override's 3 turns the victim lands Crows Claw at level ≥2 (or ≥3):
  - Ruby leaves `@feats_enable[FEAT_DARK_EYES]` alone.
  - Rust sets it to true even though `@feats` no longer has DARK_EYES, and its hooks were removed by `delete_feat_hook`, so nothing ever clears the flag.
- **Effect:** later `get_enable_feats` users call `feat_id(key).expect(...)` and panic. `chara_regist_dice_attribute` (chara.rs:297) is called through Entrant at every dice roll; `get_feats_range` is another caller. The result is a crashed duel where Ruby keeps going normally. Even without the crash, Rust shows a different set of enabled feats.

### F2 (low-medium, LIKELY): Claymore's Raul chain checks "has Trap Chase" on the inventory, not on `get_feat_nos`
- Ruby chara_card.rb:23168 and 23240 (both chains use the same guard):
  ```ruby
  if @cc.charactor_id == CHARACTOR_ID_RAUL && get_feat_nos.include?(FEAT_TRAP_CHASE)
    return if (owner.cards.size == 0 || @feats[FEAT_PANIC].nil?)   # panic chain
  ```
- Rust traps.rs:182:
  ```rust
  let has_chase = self.charas[s][i].row.feats.iter().any(|(_, id)| self.m.feat(*id).row.feat_no == FEAT_TRAP_CHASE);
  ...
  if self.feat_id(s, i, no).is_none() { return; }
  ```
- **Trigger:** Gregor's Skill Drain overrides Raul's TRAP_CHASE slot with a coffin feat, and Raul keeps PANIC. The foe then triggers Raul's Claymore with arrow cards ≥ sword cards, so d = 1 and the panic chain runs.
  - Ruby: `get_feat_nos` lacks TRAP_CHASE, so it returns and nothing happens.
  - Rust: `has_chase` is true and `@feats[PANIC]` exists, so it runs `use_feat_event`, 3 constant damage to the foe, ATK_DOWN via `set_state` (one `rand` call), and discards one of Raul's cards.
- **Effect:** different damage, status and hand, and the RNG stream shifts.
- The trap-chase branch behaves the same on both sides, because Rust's `feat_id(TRAP_CHASE)` returns None.

### F3 (low, UNREACHABLE-likely): `finish_avengers_feat` truncates the buff to an Integer
- Ruby chara_card.rb:20152: `buff_pow = foe.tmp_power / div`. This is Float division if `tmp_power` is a Float, and then `status[STATE_ATK_UP][0]` becomes a Float (for example 2.3) and is sent in `on_buff_event`.
- Rust feats3.rs:2216: `let buff = (self.ents[foe].tmp_power / div).to_i();`
- These differ only if `foe.tmp_power` is a Float at the finish phase. The port's comment argues that a Float would already have crashed Ruby (`@bp.times`). I found no path that makes `tmp_power` a Float after the battle point is computed, so this is probably unreachable.

### F4 (low, crash path only): `use_third_step_feat_damage` with an empty sample range
- Ruby chara_card.rb:22881: `(Feat.pow(..)..table_point_check(DEF)).to_a.sample` returns nil when DEF < pow. Without CONTROL, Ruby still sends `special_message_event(:THIRD_STEP, "")` and only then raises a TypeError at `tmp_damage -= nil`. With CONTROL it raises earlier, at `nil + 3`.
- Rust feats3.rs:3365: `.expect(...)` panics before sending anything.
- Both crash. Only the packet sent before the crash differs.

### F5 (UNREACHABLE with shipped data): `transform_of_fire` only works for the second entrant's first card
- Ruby chara_card.rb:26226 runs for any owner and index (with odd `init_chara_card` aliasing).
- Rust passives.rs:83-85: `unimplemented!("transform_of_fire away from the second entrant's first card")`.
- The port says only CPU deck 10061 carries the creator passive. Changing the data would turn Ruby's odd behaviour into a Rust panic.

### F6 (low, cosmetic): `finish_night_hawk_feat_change`
- Ruby 20447 sets `foe.chara_change_force = nil`; Rust feats3.rs:2386 sets `false`. Truthiness is the same, and I found no serialization of this field.

### F7 (low, data edge): rampage and scratch_fire with pow outside 0..2
- Ruby `RAMPAGE_DAMAGE_SET[pow].sample` / `SCRATCH_FIRE_DAMAGE_SET[pow].sample`: pow ≥ 3 raises NoMethodError on nil; a negative pow indexes from the end.
- Rust feats3.rs:3275 / 3310 use the `1..=8` / `1..=4` set for any other pow.
- Only matters if the feat data has such a pow.

### Checked, no difference (notable quirks the port reproduces)
- soil_guard and open_trap BATAFLY_MOV/DEF set the status on the caller's own `@cc` and send the buff from the foe's card.
- three_card sets the status on `owner.current_chara_card` but reports `@cc.status`.
- damage_transfer heals the *owner's* party at the second entrant's indices.
- avengers iterates `second_entrant.hit_points` but buffs `owner.chara_cards[i]`.
- collection_deal clears the table without checking `@feats_enable`.
- probe crashes on both sides when the sorted list runs out (AC lock with a small hand).
- `use_feat` handles the Gregor coffin redirect and the duel bonus count.
- easing (W expansion, REDUCTION_TYPE_PRIORITY, clamp to 1..9, empty condition is falsy).
- `skip_check_feat`: `Charactor.attribute` returns an Array, so the exact-element match is correct.
- Integer floor division: the Rust Num `/` floors; raw-i64 divisions in this range all have non-negative operands.
- RNG order: shuffles, `sample` and `rand` calls match in order and count in every feat I read.

## Coverage stats
- Defs in scope: 485
- Reviewed: 485 (199 generated shapes verified mechanically; 286 read by hand, including helpers)
- Not found in Rust: 5, all dead in Ruby: `claymore_exploded`, `set_trap_status`, `get_trap_status`, `finish_state_proc`, `get_active_status`. About 15 more are inlined or renamed (listed in the table).
- Coverage: 100%
- Findings: high 0, medium 1 (F1), low-medium 1 (F2), low/unreachable 5 (F3–F7).
