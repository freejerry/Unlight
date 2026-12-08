# Round 2: feats (round-1 reports 14, 15, 16, 17), chara_card.rb 600-end

Commit reviewed: rb = 38c8a2a. Baseline: c2403c8.
Files changed in this area (`git diff --stat c2403c8 rb`): rule/feats.rs, feats1.rs, feats2.rs, feats3.rs, passives.rs, traps.rs, override_feats.rs.
Not changed: rule/feat_table.rs and tools/gen_feat_table.py, so the round-1 generator check still holds.

## (A) Round-1 finding status

| Round-1 finding | Status | Notes (rb line numbers) |
|---|---|---|
| 14-F1 precision_fire reads the const before the distance check | FIXED | feats2.rs:1615. The constant is now read only inside `distance == 3 && ...`. |
| 14-F2 finish_fertility_passive panics on a nil list when the hand is empty | STILL OPEN (unreachable) | passives.rs:1053 is unchanged. Still unreachable, as in round 1. |
| 14-F3 Harden/Absorp minute is UTC, not local `Time.now.min` | FIXED | passives.rs:98-104 now converts to `chrono::Local`. Residual: it still reads the per-command `self.now` snapshot, not the live clock. This matters only if a minute boundary falls inside one command. Negligible. |
| 14-F4 get_card_points_set wraps bp >= 10 | FIXED | feats2.rs:1707-1727 now grows the array with nil and panics for idx < -9, exactly like Ruby `ret[bp-1] = true`. The damage loop stops at nil (`truthy`). bp=0 still maps to index 8. |
| 14-F5 ogre_arm keeps a Float tmp_damage | FIXED | passives.rs:1303 is now `Num::I((tmp_damage * pow).to_i())`. The round-1 "same pattern" at feats1.rs:1946 (destruct_gear/kill_shot) is not a difference: Ruby has no `.to_i` there either (chara_card.rb:10907, 11005). |
| 14-F6 / 17-F5 transform_of_fire only for second entrant slot 0 | STILL OPEN (unreachable with shipped data) | passives.rs:81 `unimplemented!` is kept. The card row is now read through `live::chara_card(20011)` (Ruby `CharaCard[20011]`), with the master as fallback. |
| 15-F1 Acupuncture tests the raw direction (HIGH) | FIXED | feats1.rs:1691 is now `get_direction() == Some(0)`, which covers PEND, STAY and CHARA_CHANGE. |
| 15-F2 Tannhauser Gate ignores skill-drain overrides | FIXED | feats1.rs:1648 now uses `get_feat_nos`. |
| 15-F4 solvent_rain with fewer than 2 candidates | STILL OPEN (unreachable) | feats1.rs:1191 `take(2)` is unchanged. |
| 15-F5 mov_drain clears the flag before use_feat_event | STILL OPEN (unobservable) | feats1.rs:1286-1291 is unchanged. |
| 16-F1 Infallible Deed compares the wrong move_point (HIGH) | FIXED | feats2.rs:1421 and 1430 now compare `tmp_power`. Ruby `Entrant#move_point` is `self.tmp_power` (entrant.rb:1320-1322). |
| 16-F2 cards_max changed directly, so no cards_max_update_event (4 sites in range plus 2 outside) | FIXED | All 6 sites now call `set_cards_max`: feats1.rs:1699, feats2.rs:263, 1283, 1441, 1551 and feats3.rs:1844. In rule/, no direct `cards_max =`, `+=` or `-=` writes remain outside entrant.rs:597. jump (passives.rs:548) and dealing_restriction (chara.rs:672/675) already went through `set_cards_max`. |
| 16-F3 Burning Tail's extra `reset_feat_on_cards` | WITHDRAWN (round-1 false positive) | Ruby chara_card.rb:16348-16350 does call `foe.reset_feat_on_cards(f)` before `check_feat_bg(f)` inside the loop. Rust feats3.rs:277-279 is the same. Round 1 quoted the Ruby loop without that line. |
| 16-F4 Goes to Dark does not crash on a NULL chara_attribute | FIXED | duel_load.rs:73-78 now keeps NULL as `None`. `Master::chara_attribute_includes` (mod.rs:304) panics on None, like Ruby `nil.include?`, and returns false for "" (like `"".split(",")` = []). The panic comes at the same point: after revive and the CONTROL buff, before SEAL (feats3.rs:1852). The same helper now serves skip_check_feat SMILE/COLD_EYES (feats.rs:131). |
| 16-F5 Weasel list stores card indexes instead of clones | STILL OPEN (low, unclear effect) | feats3.rs:165-200 is unchanged. |
| 16-F6 use_weasel_feat_damage with a nil list | STILL OPEN (unreachable) | feats3.rs:904 `unwrap_or_default` is unchanged. |
| 17-F1 crows_claw uses the inventory feat_nos (MEDIUM) | FIXED | feats3.rs:3030 now uses `get_feat_nos`. The `chara_feat_nos` helper is deleted. |
| 17-F2 Raul chain checks Trap Chase on the inventory | FIXED | traps.rs:182 now uses `get_feat_nos(s,i).contains(&FEAT_TRAP_CHASE)`. |
| 17-F3 avengers truncates the buff to an Integer | STILL OPEN (likely unreachable) | feats3.rs:2212 is unchanged. |
| 17-F4 third_step with an empty sample range | FIXED | feats3.rs:3364-3372. Under CONTROL it panics before any packet (Ruby `nil + 3`). Otherwise it first sends `special_message_event(:THIRD_STEP, "")` (Ruby `nil.to_s` = "") and then panics (Ruby `tmp_damage -= nil`). Same packet order. |
| 17-F6 night_hawk sets chara_change_force to false, not nil | STILL OPEN (cosmetic) | feats3.rs:2382. Same pattern at feats2.rs:1425 (infallible deed `finish_chara_change`, Ruby 14510 `= nil`). Truthiness is the same and the field is not serialised. |
| 17-F7 rampage / scratch_fire with pow outside 0..2 | FIXED | feats3.rs:3271-3276 and 3308-3313 now map -3..-1 to the same set as 0..2 (Ruby negative indexing) and panic otherwise (Ruby `nil.sample`). |

Summary: 13 fixed, 1 withdrawn (round-1 error), 8 still open. All 8 open items are low-severity: unreachable, cosmetic, or of unclear effect.

## (B) New findings

### N1 (low, CONFIRMED code difference; triggers only on live data edits): feat caption is read from the live row, not Ruby's startup `@@condition_str_set`
- Ruby: `get_feats_list_as_for` (chara_card.rb:19747-19750) and `finish_burning_tail_feat` (16341-16344) do:
  ```ruby
  f = Unlight::Feat[fid]
  feats << f.feat_no if f.caption.include?(phase_key_str)
  ```
  `Feat#caption` is overridden (model/feat.rb:561-565) to return `@@condition_str_set[self.id]`. That table is built once in `initialize_condition_method` from `orig_caption`, with `__CONDITION__` and `__POW__` substituted.
- Rust: feats.rs:79-81 and feats3.rs:266-267:
  ```rust
  let f = super::live::feat(&self.m, fid, "caption");
  f.caption().contains(&key)
  ```
  `live::feat` (live.rs:150-171) replaces the row with the model-cache row read now, so `caption()` returns the raw current DB `caption` column.
- With unchanged data the result is the same. The `__CONDITION__`/`__POW__` substitutions (COND_DIST/COND_CARD replacement strings, feat.rb:11-51) never produce a `[<phase>:` marker, so substitution cannot change whether the marker is present.
- When it differs: a feats row is edited or added while the server runs (an admin edit, or the data-version refresh), and the cache returns the new row.
  - Edited row: Ruby keeps using the caption from startup; Rust uses the new caption. The set of feats listed for a phase (in-the-fog / kirigakure range and burning-tail simulation) changes.
  - New feat id: Ruby raises (`nil.include?`, since `@@condition_str_set[id]` is nil); Rust does not raise.
- Severity low. Normal play with static master data is not affected.

### Checked in the changed code, no difference
- **`CurNo` (entrant.rs:53-80).** `current_chara_card_no` is now a pair: `idx` (the card a negative Ruby index points to) and `raw` (the Ruby value). I went through every changed site in the 7 files:
  - Array accesses (`charas[..][x]`, `status`, `special_status`, `weapon_cards`, `wb`, `override_my_feats` index, `steal_deal`, `set_state`, `get_enable_feats`, `chara_check_feat*`, `reset_override_feats`) use `idx()`. That matches Ruby `chara_cards[n]` / `current_chara_card`.
  - Index comparisons (`k != cur`, `== i`, hate / night_fog / awcs / lonsbrough / brambles `@cc.index == current_chara_card_no`-style guards, get_hps, party heal, reppu, avengers turn, renovate_atrandom others) use `is()` or `raw()`. That matches Ruby's integer `==`/`!=`, which is false for a negative number.
  - Packet arguments (on_buff_event / off_buff_event / update_buff_event index, chara_change_index, the night-hawk `V::I(current_chara_card_no)`) use `raw()`.
  - renovate_atrandom `proc_order` (feats3.rs:2547-2564): Ruby pushes the raw `current_chara_card_no`, then the shuffled others. The Rust order now uses CurNo for each element, so the `off_buff_event(true, i, ...)` index is the raw value. Same RNG use (one shuffle).
  - `damage_to_index` (feats.rs:558-576): the index becomes `tc.raw()` under loyalty, then `index == tc.raw()` sends `damaged_event`. Same as Ruby.
  - override_feats.rs:103 `actor_index = idx()`. It is only used later as a `chara_cards[...]` index (`reset_override_my_feats(owner, oi)`), and a negative Ruby index selects the same card. Equivalent.
- **`get_direction` now returns `Option`** (entrant.rs:181-188; nil for an unknown direction, like Ruby's case without else).
  - quake_walk (feats3.rs:654): equivalent.
  - desperate_sonata (feats2.rs:1162 `== Some(STAY)`): equivalent.
  - balance_ball (feats3.rs:2817-2827): Ruby's `when PEND, STAY, CHARA_CHANGE` can only match the value 0 (get_direction returns -1, 0, 1 or nil), which is the Rust `Some(_)` arm. A nil owner direction falls through to `@feats_enable = false`, which is the Rust `None => false` arm. A nil foe direction compares unequal to -1 and 1 on both sides.
- **`MultiDuel#set_turn`** (feats2.rs:72-79) now also sets the `three_to_three_duel` counter, as Ruby multi_duel.rb:696-706 does (`@three_to_three_duel_counter = v`, capped at BATTLE_TIMEOUT_TURN). Equivalent.
- **`Feat.pow`** sites (feats.rs:50, feats1.rs:425/437 counter_guard, feats3.rs schneepart) now go through `Feat::pow()`, which panics on a NULL pow. Ruby `@@pow_set[id]` is the startup value, and nil fails in the arithmetic. Static on both sides. Equivalent.
- **`Feat[id].feat_no` / `.condition` live reads:**
  - Gregor coffin redirect in `use_feat` (feats.rs:403, Ruby 25785 `Feat[id].feat_no`).
  - `override_my_feats` `f_no_src` (override_feats.rs:132, Ruby `Feat[f_id_src].feat_no`).
  - easing (feats.rs:228, Ruby 26284 `Feat[f_id].condition`).
  
  Ruby reads the cached model row in all three, so a live read is correct. A nil row panics with the matching NoMethodError text.
- **skip_check_feat SMILE / COLD_EYES** (feats.rs:127-132): Ruby `Charactor.attribute(..)` (an exact-element `include?`, nil raises) maps to `chara_attribute_includes` (exact element after a split on ",", None panics). Equivalent.

## (C) Changed code covered

- `git diff c2403c8 rb` of feats.rs (61 lines), feats1.rs (73), feats2.rs (107), feats3.rs (278), override_feats.rs (5), passives.rs (70), traps.rs (6): every hunk read. Most hunks are the mechanical `CurNo` `idx()`/`raw()`/`is()` migration, each checked for the right choice as described above. The non-mechanical hunks were compared with Ruby line by line: precision_fire, sword_dance, acupuncture, tannhauser, infallible deed x2, the cards_max sites, set_turn, crows_claw, raul_chain, rampage, scratch_fire, third_step, balance_ball, quake_walk, desperate_sonata, goes_to_dark, renovate_atrandom, burning_tail caption, get_feats_list_as_for, now_min, ogre_arm, transform_of_fire live row, override_my_feats live feat_no, use_feat live feat_no, skip_check_feat attribute.
- New supporting code read where it affects this area: rule/live.rs `feat()` and `chara_card()`, entrant.rs `CurNo`, `get_direction`, `set_cards_max`, mod.rs `chara_attribute_includes`, feat.rs `Feat::pow` / `caption`, duel_load.rs charactor loading.
- feat_table.rs and gen_feat_table.py are unchanged since c2403c8, so the round-1 shape verification still applies.
- Unchanged code was not re-read, except where the round-1 status needed checking (fertility, solvent_rain, mov_drain, weasel, avengers, night_hawk).

Counts: new findings 0 high, 0 medium, 1 low (N1).
