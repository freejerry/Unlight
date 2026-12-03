# 16 - Feats C: chara_card.rb lines 13302-19623 (Ruby) vs server-rs rule/*

## How the Rust side is organised (affects how coverage was found)
- Dispatch is by Ruby method-name string: `World::feat_func` (feats.rs:302) first looks the name up in the generated `feat_table::shape()` table (tools/gen_feat_table.py), then falls back to the hand-written ports in `feats_1/feats_2/feats_3/traps_feat/passives_fn`. `check_harbour` is in chara.rs.
- gen_feat_table.py was read as product code. It turns a Ruby body into a shape only when the body, with whitespace normalised, is exactly one of 9 templates (CheckBattle, CheckMove, UsePow, Use, OffUse, UseOff, Off, OffUseMove1, Nop). The match is exact and conservative. No duplicate `def` exists inside CharaCardEvent (only `finalize_event` is defined twice, once in the CharaCard model and once in the event class), so the generator's "first definition wins" rule cannot pick a definition Ruby overrides. I found no defect in the generator for this range.
- There are no passives in this line range (passives start later in the file).

## Findings

### F1 (HIGH, CONFIRMED): Infallible Deed compares the wrong "move_point"
- Ruby chara_card.rb:14492 and :14518
  ```ruby
  if owner.move_point > foe.move_point
  ```
  In Ruby, `Entrant#move_point` is a *method* that returns `self.tmp_power`, i.e. the movement points of this move phase (rule/entrant.rb:1321-1323). The `@move_point` ivar, which holds the distance delta, is only read through `move_point_abs`.
- Rust feats2.rs:1419 and :1428
  ```rust
  if fe(self, FEAT_INFALLIBLE_DEED) && self.ents[owner].move_point > self.ents[foe].move_point {
  ```
  `ents[e].move_point` is the port of the `@move_point` ivar. entrant.rs:826 sets it as `old - distance` in move_action, and both entrants receive the same delta.
- Scenario: finish_infallible_deed_feat runs after `mp_evaluation_event` (chara_card_event.rb:16463). The owner has, say, 5 MP and the foe has 2.
  - Ruby: the foe is forced to DIRECTION_CHARA_CHANGE, and finish_change_infallible_deed_feat then picks the foe's lowest-HP card as `chara_change_index` with force=true.
  - Rust: it compares the previous turn's distance deltas, which are normally equal, so the condition is false. The feat's forced character change essentially never happens, and when it does it is unrelated to MP.
- Effect: wrong game state, plus different direction and chara-change packets.

### F2 (MEDIUM-HIGH, CONFIRMED): `cards_max` is changed directly, so `cards_max_update_event` is never sent
In Ruby, `Entrant#cards_max=` (rule/entrant.rb:1283-1286) fires `cards_max_update_event`, which the controllers send to the client as `sc_entrant_cards_max_update_event` (duel_controller.rb:320/1115, watch_controller). Rust has `World::set_cards_max` (entrant.rs:559), which does fire the event, but these four in-scope sites bypass it:

| Ruby | Rust |
|---|---|
| 14067 `owner.cards_max = owner.cards_max + 1 if @feats_enable[FEAT_DELICIOUS_MILK]` (finish_secret_medicine_feat) | feats2.rs:1282 `self.ents[owner].cards_max += 1;` |
| 14581 `foe.cards_max = foe.cards_max - 1` (use_idle_fate_feat_damage) | feats2.rs:1439 `self.ents[foe].cards_max -= 1;` |
| 14954 `owner.cards_max = owner.cards_max - 1 if owner.cards_max > 1` (finish_fortunate_reason_feat) | feats2.rs:1548-1549 `self.ents[owner].cards_max -= 1;` |
| 19584 `owner.cards_max = owner.cards_max - 1` (finish_goes_to_dark_feat) | feats3.rs:1848 `self.ents[owner].cards_max -= 1;` |

- Scenario: Idle Fate deals lethal damage, or Fortunate Reason / Goes to Dark resolves. The Ruby client gets a cards-max update packet; under Rust it never arrives. The value inside the server is still correct.
- Outside my scope, same pattern: Ruby 10117 vs Rust feats1.rs:1698 (use_dissection_feat_damage), and Ruby 11467 vs Rust feats2.rs:262 (use_night_ghost_feat_damage).

### F3 (LOW-MEDIUM, LIKELY): Burning Tail adds an extra `reset_feat_on_cards` in its simulation loop
- Ruby chara_card.rb:16352-16355
  ```ruby
  attack_phase_feats.each do |f|
    foe.current_chara_card.check_feat_bg(f)
  end
  foe.point_check_silence(Entrant::POINT_CHECK_BATTLE)
  ```
  Ruby's `check_feat_bg` (26121) resets the feat's `@feat_battle_table_on_list` bits only when the check fails. When it succeeds, bits ORed in by earlier simulated rotations are kept.
- Rust feats3.rs:280-284
  ```rust
  for &f in &attack_phase_feats {
      self.ents[foe].reset_feat_on_cards(f);
      self.chara_check_feat_bg(foe, fc, f);
  }
  self.point_check_silence(foe, POINT_CHECK_BATTLE);
  ```
- Effect: `point_check_silence` stores `@before_on_cards = current_on_card_value`, which ORs every feat's bits. Ruby accumulates stale bits across the per-card rotations, and those bits are still present for other feats when the real `event_card_rotate_action` fires the Check*Rotate handlers. Rust's value contains only the last simulated rotation's bits. So whether `point_update_event` is emitted in the following point_checks can differ, which is a packet-count difference.
- Not affected: which card is chosen and which feats end up enabled are the same on both sides.

### F4 (MEDIUM, LIKELY, data-dependent): Goes to Dark does not crash on a NULL chara_attribute
- Ruby 19603: `unless Charactor.attribute(owner.chara_cards[i].charactor_id).include?("revisers")`. `Charactor.attribute` returns nil when `chara_attribute` is NULL (charactor.rb:44,49), so this raises NoMethodError.
- Rust feats3.rs (`revisers` line inside finish_goes_to_dark_feat):
  ```rust
  self.m.charactors.get(&cid).is_some_and(|c| c.1.split(',').any(|a| a == "revisers"))
  ```
  duel_load.rs:82 also stores a NULL attribute as "".
- Effect: Rust carries on, applies the SEAL roll (one RNG draw plus an on_buff_event), and finishes the feat. Ruby aborts the event chain at that point, after revive_event and the CONTROL buff, before SEAL and before `@feats_enable = false`.
- Only reachable if a dead party card's Charactor row has a NULL chara_attribute. The same nil-vs-"" mapping affects `skip_check_feat` for FEAT_SMILE / FEAT_COLD_EYES (feats.rs:131-136, outside my range).

### F5 (LOW, LIKELY): Weasel card list holds clones in Ruby but the same card index in Rust
- Ruby 17073: `keep_list << aca[i].clone`. use_weasel_feat_deal (17007) later calls `grave_dealed_event(deal_list)` with those *clones*. The original card object stays in the graveyard, and a separate copy enters the owner's hand.
- Rust weasel_list/set_weasel_list (feats3.rs:171-205) store card indexes, so the original card object is dealt.
- Effect: rotation state and later grave recycling can differ, because in Ruby the hand copy and the grave original are independent objects, while in Rust they are one object. The Rust comment says it relies on `==` equality, but object identity is not reproduced. Observable effect is unclear, so low confidence.

### F6 (LOW, UNREACHABLE in practice): use_weasel_feat_damage when the list is nil
- Ruby 17066: `@feat_weasel_deff_card_list["#{duel.turn}"]` raises NoMethodError if the list was never initialised.
- Rust feats3.rs:903-917 uses `unwrap_or_default` and creates the list.
- Why unreachable: use_weasel_feat_deal (on `refill_event_card_phase`, every turn) and the check_table_weasel handlers always run `init_weasel` first.

### Checked and found equivalent (selection of the tricky points)
- Integer and floor arithmetic, Ruby vs Rust:
  - gladiator `((turn-1)/6).to_i` ↔ `div_euclid`
  - rampancy `((dmg+pow)/2).to_i`
  - liberating_sword_r `(dmg*1.5).to_i` ↔ `(n*3)/2` (n ≥ 0)
  - sheep_song `(tmp_power*2/3).to_i` and `/div` (Num floor division)
  - balance_life with Float `tmp_damage % n` (Num `%` and `-=` keep Float semantics)
  - sword_avoid `((d+1)/2).to_i`
  - pumpkin_drop; big_bragg_r `(pow/5).to_i`
  - schneepart uses `Feat.pow(FEAT_SCHNEEPART)` with the feat *number* as an id; Rust reproduces this quirk.
- `rand(0)` (contamination_sorrow on an empty hand) is reproduced as a float draw (mod.rs:341).
- `sort_by{rand}` (rumination, stampede) is reproduced as one float draw per element. `shuffle` follows Ruby's algorithm. RNG call order matches in the cases checked: red_pomegranate (rand(13), then the effect's own rand or shuffle), break_gate, chr_num (rand(3) before use_feat_event), name_of_charity (rand(2) before set_state's rand(100)), black_arts (rand(100) always drawn), grace_cocktail (4 draws then set_state), fadensonnen, lichtzwang (per attack: rand(100), then rand(hps)), kengi (always shuffles, since `if fumble_cnt` is truthy for 0), stampede (rand(2) before sort_by).
- Ruby quirks that Rust reproduces:
  - final_waltz / death_control2 call off_buff_event with the owner's own `@cc.status[DEAD_COUNT][0]`.
  - prey sets STATE_CHAOS on the attacker's own `@cc.status` through foe's method_missing.
  - rumination hands the owner's table to *foe* via `grave_dealed_event`.
  - sword_avoid treats `@sword_avoid_foe_damage` as truthy when it is 0.
  - batafly_sld checks `@feats[FEAT_BATAFLY_DEF]` (id), not `@feats_enable`.
  - red_pomegranate has an unreachable duplicate `elsif foe.hit_point > v`.
- Nil / crash paths match: the Rust code panics where Ruby raises (pumpkin_drop const before damage, fox_shoot turns, arrow_rain num, seven_wish pow, lifetime_sound count, infallible-deed hps empty, thrones_gate level 0).

## Coverage table
Status "same" means I read both sides and found no behaviour difference. "feat_table.rs shape" means the function goes through the generated common-shape dispatcher (feats.rs:307-346), which I verified against the Ruby template.

| Ruby def | Rust | Status |
|---|---|---|
| chara_card.rb:13302 `finish_ex_sorrow_song_feat` | feats2.rs:1005: | same |
| chara_card.rb:13324 `check_red_wheel_feat` | feat_table.rs shape  Shape::CheckBattle  194  | same |
| chara_card.rb:13338 `use_red_wheel_feat` | feat_table.rs shape  Shape::UsePow  194  | same |
| chara_card.rb:13346 `finish_red_wheel_feat` | feat_table.rs shape  Shape::Use  194  | same |
| chara_card.rb:13355 `use_red_wheel_feat_damage` | feats2.rs:1013: | same |
| chara_card.rb:13382 `check_red_pomegranate_feat` | feat_table.rs shape  Shape::CheckMove  195  | same |
| chara_card.rb:13415 `finish_red_pomegranate_feat` | feats2.rs:1023: | same |
| chara_card.rb:13449 `random_hp` | feats2.rs:81 red_pomegranate_effect | same |
| chara_card.rb:13467 `random_hand` | feats2.rs:81 red_pomegranate_effect | same |
| chara_card.rb:13491 `random_move` | feats2.rs:81 red_pomegranate_effect | same |
| chara_card.rb:13499 `random_damage_all` | feats2.rs:81 red_pomegranate_effect | same |
| chara_card.rb:13514 `random_heal_all` | feats2.rs:81 red_pomegranate_effect | same |
| chara_card.rb:13528 `check_clock_works_feat` | feat_table.rs shape  Shape::CheckMove  196  | same |
| chara_card.rb:13541 `finish_clock_works_feat` | feats2.rs:1056: | same |
| chara_card.rb:13559 `check_time_hunt_feat` | feat_table.rs shape  Shape::CheckBattle  197  | same |
| chara_card.rb:13571 `use_ex_time_hunt_feat` | feats2.rs:1071: | same |
| chara_card.rb:13580 `use_time_hunt_feat` | feats2.rs:1076: | same |
| chara_card.rb:13592 `finish_time_hunt_feat` | feat_table.rs shape  Shape::OffUse  197  | same |
| chara_card.rb:13605 `check_time_bomb_feat` | feat_table.rs shape  Shape::CheckBattle  198  | same |
| chara_card.rb:13619 `use_time_bomb_feat` | feats2.rs:1082: | same |
| chara_card.rb:13631 `finish_time_bomb_feat` | feats2.rs:1089: | same |
| chara_card.rb:13647 `check_in_the_evening_feat` | feat_table.rs shape  Shape::CheckMove  199  | same |
| chara_card.rb:13660 `finish_in_the_evening_feat` | feats2.rs:1100: | same |
| chara_card.rb:13676 `check_final_waltz_feat` | feat_table.rs shape  Shape::CheckBattle  200  | same |
| chara_card.rb:13689 `use_final_waltz_feat` | feats2.rs:1112: | same |
| chara_card.rb:13697 `finish_final_waltz_feat` | feat_table.rs shape  Shape::Use  200  | same |
| chara_card.rb:13706 `use_final_waltz_feat_damage` | feats2.rs:1117: | same |
| chara_card.rb:13744 `check_desperate_sonata_feat` | feat_table.rs shape  Shape::CheckMove  201  | same |
| chara_card.rb:13758 `use_desperate_sonata_feat` | feats2.rs:1154: | same |
| chara_card.rb:13766 `finish_desperate_sonata_feat` | feats2.rs:1159: | same |
| chara_card.rb:13780 `finish_turn_desperate_sonata_feat` | feat_table.rs shape  Shape::Off  201  | same |
| chara_card.rb:13792 `check_gladiator_march_feat` | feat_table.rs shape  Shape::CheckBattle  202  | same |
| chara_card.rb:13805 `use_gladiator_march_feat` | feat_table.rs shape  Shape::UsePow  202  | same |
| chara_card.rb:13813 `finish_gladiator_march_feat` | feats2.rs:1168: | same |
| chara_card.rb:13833 `check_requiem_of_revenge_feat` | feat_table.rs shape  Shape::CheckBattle  203  | same |
| chara_card.rb:13847 `use_requiem_of_revenge_feat` | feats2.rs:1182: | same |
| chara_card.rb:13855 `finish_requiem_of_revenge_feat` | feats2.rs:1187: | same |
| chara_card.rb:13871 `check_delicious_milk_feat` | feat_table.rs shape  Shape::CheckMove  204  | same |
| chara_card.rb:13884 `use_delicious_milk_feat` | feat_table.rs shape  Shape::UsePow  204  | same |
| chara_card.rb:13892 `use_ex_delicious_milk_feat` | feats2.rs:1198: | same |
| chara_card.rb:13900 `finish_change_delicious_milk_feat` | feats2.rs:1203: | same |
| chara_card.rb:13909 `finish_delicious_milk_feat` | feats2.rs:1211: | same |
| chara_card.rb:13920 `finish_turn_delicious_milk_feat` | feats2.rs:1219: | same |
| chara_card.rb:13933 `check_easy_injection_feat` | feat_table.rs shape  Shape::CheckBattle  205  | same |
| chara_card.rb:13946 `use_easy_injection_feat` | feat_table.rs shape  Shape::UsePow  205  | same |
| chara_card.rb:13954 `finish_easy_injection_feat` | feats2.rs:1225: | same |
| chara_card.rb:13980 `check_blood_collecting_feat` | feat_table.rs shape  Shape::CheckBattle  206  | same |
| chara_card.rb:13994 `use_blood_collecting_feat` | feats2.rs:1246: | same |
| chara_card.rb:14002 `finish_blood_collecting_feat` | feats2.rs:1252: | same |
| chara_card.rb:14034 `check_secret_medicine_feat` | feat_table.rs shape  Shape::CheckBattle  207  | same |
| chara_card.rb:14047 `use_secret_medicine_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:14052 `finish_secret_medicine_feat` | feats2.rs:1272: | DIFF (F2) |
| chara_card.rb:14081 `check_ice_gate_feat` | feat_table.rs shape  Shape::CheckBattle  208  | same |
| chara_card.rb:14095 `use_ice_gate_feat` | feat_table.rs shape  Shape::UsePow  208  | same |
| chara_card.rb:14104 `finish_ice_gate_feat` | feats2.rs:1290: | same |
| chara_card.rb:14120 `check_fire_gate_feat` | feat_table.rs shape  Shape::CheckBattle  209  | same |
| chara_card.rb:14134 `use_fire_gate_feat` | feat_table.rs shape  Shape::UsePow  209  | same |
| chara_card.rb:14143 `finish_fire_gate_feat` | feats2.rs:1290: | same |
| chara_card.rb:14159 `check_break_gate_feat` | feat_table.rs shape  Shape::CheckBattle  210  | same |
| chara_card.rb:14173 `use_break_gate_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:14178 `finish_break_gate_feat` | feats2.rs:1302: | same |
| chara_card.rb:14196 `check_shout_of_gate_feat` | feat_table.rs shape  Shape::CheckBattle  211  | same |
| chara_card.rb:14210 `use_shout_of_gate_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:14215 `finish_shout_of_gate_feat` | feat_table.rs shape  Shape::Use  211  | same |
| chara_card.rb:14224 `use_shout_of_gate_feat_damage` | feats2.rs:1315: | same |
| chara_card.rb:14241 `check_ferreous_anger_feat` | feat_table.rs shape  Shape::CheckBattle  212  | same |
| chara_card.rb:14254 `use_ferreous_anger_feat` | feat_table.rs shape  Shape::UsePow  212  | same |
| chara_card.rb:14262 `finish_ferreous_anger_feat` | feat_table.rs shape  Shape::Nop  212  | same |
| chara_card.rb:14270 `use_ferreous_anger_feat_damage` | feats2.rs:1325: | same |
| chara_card.rb:14297 `check_name_of_charity_feat` | feat_table.rs shape  Shape::CheckMove  213  | same |
| chara_card.rb:14309 `use_name_of_charity_feat` | feats2.rs:1348: | same |
| chara_card.rb:14339 `check_good_will_feat` | feat_table.rs shape  Shape::CheckBattle  214  | same |
| chara_card.rb:14352 `use_good_will_feat` | feats2.rs:1365: | same |
| chara_card.rb:14360 `finish_good_will_feat` | feats2.rs:1370: | same |
| chara_card.rb:14379 `check_great_vengeance_feat` | feat_table.rs shape  Shape::CheckBattle  215  | same |
| chara_card.rb:14393 `use_great_vengeance_feat` | feat_table.rs shape  Shape::UsePow  215  | same |
| chara_card.rb:14401 `finish_great_vengeance_feat` | feat_table.rs shape  Shape::Nop  215  | same |
| chara_card.rb:14409 `use_great_vengeance_feat_damage` | feats2.rs:1383: | same |
| chara_card.rb:14424 `use_great_vengeance_feat_const_damage` | feats2.rs:1396: | same |
| chara_card.rb:14439 `check_innocent_soul_feat` | feat_table.rs shape  Shape::CheckMove  216  | same |
| chara_card.rb:14452 `finish_innocent_soul_feat` | feats2.rs:1408: | same |
| chara_card.rb:14468 `check_infallible_deed_feat` | feat_table.rs shape  Shape::CheckMove  217  | same |
| chara_card.rb:14482 `use_infallible_deed_feat` | feat_table.rs shape  Shape::UsePow  217  | same |
| chara_card.rb:14490 `finish_infallible_deed_feat` | feats2.rs:1418: | DIFF (F1) |
| chara_card.rb:14501 `finish_effect_infallible_deed_feat` | feat_table.rs shape  Shape::Use  217  | same |
| chara_card.rb:14509 `finish_chara_change_infallible_deed_feat` | feats2.rs:1423: | same |
| chara_card.rb:14516 `finish_change_infallible_deed_feat` | feats2.rs:1427: | DIFF (F1) |
| chara_card.rb:14536 `finish_turn_infallible_deed_feat` | feat_table.rs shape  Shape::Off  217  | same |
| chara_card.rb:14547 `check_idle_fate_feat` | feat_table.rs shape  Shape::CheckBattle  218  | same |
| chara_card.rb:14561 `use_idle_fate_feat` | feat_table.rs shape  Shape::UsePow  218  | same |
| chara_card.rb:14569 `finish_idle_fate_feat` | feat_table.rs shape  Shape::Use  218  | same |
| chara_card.rb:14578 `use_idle_fate_feat_damage` | feats2.rs:1436: | DIFF (F2) |
| chara_card.rb:14592 `check_regrettable_judgment_feat` | feat_table.rs shape  Shape::CheckBattle  219  | same |
| chara_card.rb:14606 `use_regrettable_judgment_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:14612 `finish_regrettable_judgment_feat` | feat_table.rs shape  Shape::Use  219  | same |
| chara_card.rb:14621 `use_regrettable_judgment_feat_damage` | feats2.rs:1444: | same |
| chara_card.rb:14638 `check_sin_wriggle_feat` | feat_table.rs shape  Shape::CheckBattle  220  | same |
| chara_card.rb:14652 `use_sin_wriggle_feat` | feat_table.rs shape  Shape::UsePow  220  | same |
| chara_card.rb:14660 `finish_sin_wriggle_feat` | feat_table.rs shape  Shape::Use  220  | same |
| chara_card.rb:14669 `use_sin_wriggle_feat_damage` | feats2.rs:1453: | same |
| chara_card.rb:14686 `check_idle_groan_feat` | feat_table.rs shape  Shape::CheckBattle  221  | same |
| chara_card.rb:14699 `use_idle_groan_feat` | feat_table.rs shape  Shape::UsePow  221  | same |
| chara_card.rb:14707 `finish_idle_groan_feat` | feat_table.rs shape  Shape::Use  221  | same |
| chara_card.rb:14716 `use_idle_groan_feat_damage` | feats2.rs:1462: | same |
| chara_card.rb:14732 `finish_turn_idle_groan_feat` | feat_table.rs shape  Shape::Off  221  | same |
| chara_card.rb:14744 `check_contamination_sorrow_feat` | feat_table.rs shape  Shape::CheckMove  222  | same |
| chara_card.rb:14757 `finish_contamination_sorrow_feat` | feats2.rs:1470: | same |
| chara_card.rb:14785 `check_failure_groan_feat` | feat_table.rs shape  Shape::CheckBattle  223  | same |
| chara_card.rb:14799 `use_failure_groan_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:14805 `finish_failure_groan_feat` | feats2.rs:1501: | same |
| chara_card.rb:14821 `check_cathedral_feat` | feat_table.rs shape  Shape::CheckBattle  224  | same |
| chara_card.rb:14834 `use_cathedral_feat` | feat_table.rs shape  Shape::UsePow  224  | same |
| chara_card.rb:14842 `finish_cathedral_feat` | feats2.rs:1513: | same |
| chara_card.rb:14864 `check_winter_dream_feat` | feat_table.rs shape  Shape::CheckBattle  225  | same |
| chara_card.rb:14877 `use_winter_dream_feat` | feat_table.rs shape  Shape::UsePow  225  | same |
| chara_card.rb:14885 `finish_winter_dream_feat` | feat_table.rs shape  Shape::Use  225  | same |
| chara_card.rb:14894 `use_winter_dream_feat_damage` | feats2.rs:1526: | same |
| chara_card.rb:14908 `check_tender_night_feat` | feat_table.rs shape  Shape::CheckMove  226  | same |
| chara_card.rb:14921 `finish_tender_night_feat` | feats2.rs:1533: | same |
| chara_card.rb:14936 `check_fortunate_reason_feat` | feat_table.rs shape  Shape::CheckMove  227  | same |
| chara_card.rb:14949 `finish_fortunate_reason_feat` | feats2.rs:1542: | DIFF (F2) |
| chara_card.rb:14964 `check_rud_num_feat` | feat_table.rs shape  Shape::CheckBattle  228  | same |
| chara_card.rb:14978 `use_rud_num_feat` | feat_table.rs shape  Shape::UsePow  228  | same |
| chara_card.rb:14986 `finish_rud_num_feat` | feats2.rs:1553: | same |
| chara_card.rb:15000 `check_von_num_feat` | feat_table.rs shape  Shape::CheckBattle  229  | same |
| chara_card.rb:15014 `use_von_num_feat` | feat_table.rs shape  Shape::UsePow  229  | same |
| chara_card.rb:15022 `finish_von_num_feat` | feat_table.rs shape  Shape::Use  229  | same |
| chara_card.rb:15031 `use_von_num_feat_damage` | feats2.rs:1561: | same |
| chara_card.rb:15050 `check_chr_num_feat` | feat_table.rs shape  Shape::CheckBattle  230  | same |
| chara_card.rb:15064 `use_chr_num_feat` | feat_table.rs shape  Shape::UsePow  230  | same |
| chara_card.rb:15077 `finish_chr_num_feat` | feats2.rs:1573: | same |
| chara_card.rb:15095 `check_wil_num_feat` | feat_table.rs shape  Shape::CheckBattle  231  | same |
| chara_card.rb:15109 `use_wil_num_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:15116 `finish_wil_num_feat` | feats2.rs:1583: | same |
| chara_card.rb:15141 `check_kutunesirka_feat` | feat_table.rs shape  Shape::CheckBattle  239  | same |
| chara_card.rb:15154 `use_kutunesirka_feat` | feat_table.rs shape  Shape::UsePow  239  | same |
| chara_card.rb:15162 `finish_kutunesirka_feat` | feat_table.rs shape  Shape::Use  239  | same |
| chara_card.rb:15171 `use_kutunesirka_feat_damage` | feats2.rs:1753: | same |
| chara_card.rb:15186 `check_feet_of_hermes_feat` | feat_table.rs shape  Shape::CheckBattle  240  | same |
| chara_card.rb:15200 `use_feet_of_hermes_feat` | feat_table.rs shape  Shape::UsePow  240  | same |
| chara_card.rb:15209 `use_feet_of_hermes_feat_damage` | feats2.rs:1760: | same |
| chara_card.rb:15229 `check_aegis_wing_feat` | feat_table.rs shape  Shape::CheckBattle  241  | same |
| chara_card.rb:15243 `use_aegis_wing_feat` | feat_table.rs shape  Shape::UsePow  241  | same |
| chara_card.rb:15252 `finish_aegis_wing_feat` | feat_table.rs shape  Shape::Use  241  | same |
| chara_card.rb:15261 `use_aegis_wing_feat_damage` | feats2.rs:1777: | same |
| chara_card.rb:15280 `check_claiomh_solais_feat` | feat_table.rs shape  Shape::CheckBattle  242  | same |
| chara_card.rb:15293 `use_claiomh_solais_feat` | feats2.rs:1788: | same |
| chara_card.rb:15303 `finish_claiomh_solais_feat` | feat_table.rs shape  Shape::OffUse  242  | same |
| chara_card.rb:15317 `check_mutation_feat` | feat_table.rs shape  Shape::CheckMove  243  | same |
| chara_card.rb:15329 `use_mutation_feat` | feats2.rs:1796: | same |
| chara_card.rb:15338 `finish_mutation_feat` | feats2.rs:1801: | same |
| chara_card.rb:15350 `finish_effect_mutation_feat` | feats2.rs:1808: | same |
| chara_card.rb:15372 `check_rampancy_feat` | feat_table.rs shape  Shape::CheckBattle  244  | same |
| chara_card.rb:15385 `use_rampancy_feat_damage` | feat_table.rs shape  Shape::Use  244  | same |
| chara_card.rb:15394 `finish_rampancy_feat` | feats2.rs:1819: | same |
| chara_card.rb:15412 `check_sacrifice_of_soul_feat` | feat_table.rs shape  Shape::CheckBattle  245  | same |
| chara_card.rb:15426 `use_sacrifice_of_soul_feat` | feat_table.rs shape  Shape::UsePow  245  | same |
| chara_card.rb:15433 `use_sacrifice_of_soul_feat_heal` | feats2.rs:1832: | same |
| chara_card.rb:15444 `use_sacrifice_of_soul_feat_damage` | feats2.rs:1837: | same |
| chara_card.rb:15474 `check_silver_bullet_feat` | feat_table.rs shape  Shape::CheckBattle  246  | same |
| chara_card.rb:15488 `finish_silver_bullet_feat` | feats2.rs:1852: | same |
| chara_card.rb:15503 `check_pumpkin_drop_feat` | feat_table.rs shape  Shape::CheckBattle  247  | same |
| chara_card.rb:15517 `use_pumpkin_drop_feat` | feats2.rs:1861: | same |
| chara_card.rb:15529 `finish_pumpkin_drop_feat` | feat_table.rs shape  Shape::Use  247  | same |
| chara_card.rb:15538 `use_pumpkin_drop_feat_damage` | feats2.rs:1869: | same |
| chara_card.rb:15547 `use_pumpkin_drop_feat_const_damage` | feats2.rs:1882: | same |
| chara_card.rb:15561 `check_wandering_feather_feat` | feat_table.rs shape  Shape::CheckBattle  248  | same |
| chara_card.rb:15575 `use_wandering_feather_feat` | feat_table.rs shape  Shape::UsePow  248  | same |
| chara_card.rb:15583 `finish_wandering_feather_feat` | feats2.rs:1892: | same |
| chara_card.rb:15596 `cutin_wandering_feather_feat` | feats2.rs:1901: | same |
| chara_card.rb:15626 `check_sheep_song_feat` | feat_table.rs shape  Shape::CheckBattle  249  | same |
| chara_card.rb:15640 `use_sheep_song_feat` | feats2.rs:1918: | same |
| chara_card.rb:15648 `finish_sheep_song_feat` | feats2.rs:1923: | same |
| chara_card.rb:15690 `check_dream_of_ovuerya_feat` | feat_table.rs shape  Shape::CheckMove  250  | same |
| chara_card.rb:15703 `finish_dream_of_ovuerya_feat` | feats2.rs:1958: | same |
| chara_card.rb:15718 `check_marys_sheep_feat` | feat_table.rs shape  Shape::CheckBattle  251  | same |
| chara_card.rb:15732 `use_marys_sheep_feat` | feat_table.rs shape  Shape::UsePow  251  | same |
| chara_card.rb:15740 `finish_marys_sheep_feat` | feat_table.rs shape  Shape::Use  251  | same |
| chara_card.rb:15749 `use_marys_sheep_feat_damage` | feats2.rs:1967: | same |
| chara_card.rb:15765 `check_evil_eye_feat` | feat_table.rs shape  Shape::CheckBattle  252  | same |
| chara_card.rb:15778 `use_evil_eye_feat` | feat_table.rs shape  Shape::UsePow  252  | same |
| chara_card.rb:15786 `finish_evil_eye_feat` | feats2.rs:1988: | same |
| chara_card.rb:15813 `use_evil_eye_feat_damage` | feats2.rs:1978: | same |
| chara_card.rb:15841 `check_black_arts_feat` | feat_table.rs shape  Shape::CheckMove  253  | same |
| chara_card.rb:15854 `finish_black_arts_feat` | feats3.rs:514: | same |
| chara_card.rb:15890 `check_blasphemy_curse_feat` | feat_table.rs shape  Shape::CheckBattle  254  | same |
| chara_card.rb:15903 `use_blasphemy_curse_feat` | feat_table.rs shape  Shape::UsePow  254  | same |
| chara_card.rb:15911 `finish_blasphemy_curse_feat` | feat_table.rs shape  Shape::Use  254  | same |
| chara_card.rb:15920 `use_blasphemy_curse_feat_damage` | feats3.rs:529: | same |
| chara_card.rb:15943 `check_end_of_end_feat` | feat_table.rs shape  Shape::CheckBattle  255  | same |
| chara_card.rb:15956 `use_end_of_end_feat` | feats3.rs:544: | same |
| chara_card.rb:15964 `finish_end_of_end_feat` | feat_table.rs shape  Shape::Use  255  | same |
| chara_card.rb:15973 `use_end_of_end_feat_damage` | feat_table.rs shape  Shape::Off  255  | same |
| chara_card.rb:15984 `check_thrones_gate_feat` | feat_table.rs shape  Shape::CheckBattle  256  | same |
| chara_card.rb:15997 `use_thrones_gate_feat` | feat_table.rs shape  Shape::UsePow  256  | same |
| chara_card.rb:16005 `finish_thrones_gate_feat` | feat_table.rs shape  Shape::Use  256  | same |
| chara_card.rb:16014 `use_thrones_gate_feat_damage` | feats3.rs:550: | same |
| chara_card.rb:16026 `check_ghost_resentment_feat` | feat_table.rs shape  Shape::CheckBattle  257  | same |
| chara_card.rb:16040 `use_ghost_resentment_feat` | feat_table.rs shape  Shape::UsePow  257  | same |
| chara_card.rb:16048 `finish_ghost_resentment_feat` | feat_table.rs shape  Shape::Use  257  | same |
| chara_card.rb:16057 `use_ghost_resentment_feat_damage` | feats3.rs:559: | same |
| chara_card.rb:16077 `check_sword_avoid_feat` | feat_table.rs shape  Shape::CheckBattle  238  | same |
| chara_card.rb:16091 `use_sword_avoid_feat` | feat_table.rs shape  Shape::Nop  238  | same |
| chara_card.rb:16098 `finish_sword_avoid_feat` | feats2.rs:1741: | same |
| chara_card.rb:16110 `use_sword_avoid_feat_damage` | feats2.rs:1733: | same |
| chara_card.rb:16127 `check_curse_sword_feat` | feat_table.rs shape  Shape::CheckBattle  258  | same |
| chara_card.rb:16140 `use_curse_sword_feat` | feat_table.rs shape  Shape::UsePow  258  | same |
| chara_card.rb:16148 `finish_curse_sword_feat` | feats3.rs:584: | same |
| chara_card.rb:16159 `use_curse_sword_feat_damage` | feats3.rs:570: | same |
| chara_card.rb:16180 `check_anger_r_feat` | feat_table.rs shape  Shape::CheckBattle  260  | same |
| chara_card.rb:16193 `use_anger_r_feat` | feats3.rs:596: | same |
| chara_card.rb:16203 `finish_anger_r_feat` | feat_table.rs shape  Shape::OffUse  260  | same |
| chara_card.rb:16215 `check_volition_deflect_feat` | feat_table.rs shape  Shape::CheckBattle  261  | same |
| chara_card.rb:16229 `use_volition_deflect_feat` | feats3.rs:602: | same |
| chara_card.rb:16238 `use_volition_deflect_feat_damage` | feats.rs:664 (inlined in attribute_damage) | same |
| chara_card.rb:16246 `finish_volition_deflect_feat` | feats3.rs:608: | same |
| chara_card.rb:16261 `check_shadow_shot_r_feat` | feat_table.rs shape  Shape::CheckBattle  262  | same |
| chara_card.rb:16274 `use_shadow_shot_r_feat` | feats3.rs:614: | same |
| chara_card.rb:16282 `finish_shadow_shot_r_feat` | feat_table.rs shape  Shape::Use  262  | same |
| chara_card.rb:16291 `use_shadow_shot_r_feat_damage` | feats3.rs:619: | same |
| chara_card.rb:16306 `check_burning_tail_feat` | feat_table.rs shape  Shape::CheckBattle  263  | same |
| chara_card.rb:16319 `use_burning_tail_feat` | feats3.rs:627: | same |
| chara_card.rb:16327 `finish_burning_tail_feat` | feats3.rs:645: | DIFF (F3) |
| chara_card.rb:16425 `get_min_values` | feats3.rs:249 min_value_indexes | same |
| chara_card.rb:16439 `check_quake_walk_feat` | feat_table.rs shape  Shape::CheckMove  264  | same |
| chara_card.rb:16452 `finish_quake_walk_feat` | feats3.rs:654: | same |
| chara_card.rb:16472 `check_drainage_feat` | feat_table.rs shape  Shape::CheckBattle  265  | same |
| chara_card.rb:16485 `use_drainage_feat` | feat_table.rs shape  Shape::UsePow  265  | same |
| chara_card.rb:16493 `finish_drainage_feat` | feat_table.rs shape  Shape::Use  265  | same |
| chara_card.rb:16502 `use_drainage_feat_damage` | feats3.rs:664: | same |
| chara_card.rb:16527 `use_drainage_feat_const_damage` | feats3.rs:680: | same |
| chara_card.rb:16540 `check_smile_feat` | feat_table.rs shape  Shape::CheckBattle  266  | same |
| chara_card.rb:16553 `use_smile_feat` | feats3.rs:687: | same |
| chara_card.rb:16561 `finish_smile_feat` | feat_table.rs shape  Shape::Use  266  | same |
| chara_card.rb:16569 `use_smile_feat_damage` | feats3.rs:692: | same |
| chara_card.rb:16582 `check_blutkontamina_feat` | feat_table.rs shape  Shape::CheckBattle  267  | same |
| chara_card.rb:16595 `use_blutkontamina_feat` | feat_table.rs shape  Shape::UsePow  267  | same |
| chara_card.rb:16603 `finish_blutkontamina_feat` | feat_table.rs shape  Shape::Use  267  | same |
| chara_card.rb:16612 `use_blutkontamina_feat_damage` | feats3.rs:699: | same |
| chara_card.rb:16651 `check_cold_eyes_feat` | feat_table.rs shape  Shape::CheckBattle  268  | same |
| chara_card.rb:16664 `finish_cold_eyes_feat` | feat_table.rs shape  Shape::Use  268  | same |
| chara_card.rb:16673 `use_cold_eyes_feat_damage` | feats3.rs:719: | same |
| chara_card.rb:16686 `check_feat1_feat` | feat_table.rs shape  Shape::CheckBattle  269  | same |
| chara_card.rb:16699 `use_feat1_feat` | feats3.rs:726: | same |
| chara_card.rb:16709 `finish_feat1_feat` | feats3.rs:746: | same |
| chara_card.rb:16739 `use_feat1_feat_damage` | feats3.rs:735: | same |
| chara_card.rb:16768 `check_feat2_feat` | feat_table.rs shape  Shape::CheckBattle  270  | same |
| chara_card.rb:16782 `use_feat2_feat` | feat_table.rs shape  Shape::UsePow  270  | same |
| chara_card.rb:16790 `finish_feat2_feat` | feats3.rs:771: | same |
| chara_card.rb:16802 `use_feat2_feat_damage` | feats3.rs:786: | same |
| chara_card.rb:16831 `check_feat3_feat` | feat_table.rs shape  Shape::CheckBattle  271  | same |
| chara_card.rb:16844 `use_feat3_feat` | feat_table.rs shape  Shape::UsePow  271  | same |
| chara_card.rb:16852 `finish_feat3_feat` | feats3.rs:797: | same |
| chara_card.rb:16888 `check_feat4_feat` | feat_table.rs shape  Shape::CheckMove  272  | same |
| chara_card.rb:16901 `use_feat4_feat` | feats3.rs:827: | same |
| chara_card.rb:16938 `check_bp_feat4_feat` | feats3.rs:822: | same |
| chara_card.rb:16946 `finish_change_feat4_feat` | feats3.rs:850: | same |
| chara_card.rb:16955 `finish_feat4_feat` | feats3.rs:861: | same |
| chara_card.rb:16965 `start_feat4_feat` | feats3.rs:857: | same |
| chara_card.rb:16971 `cool_down_feat4_feat` | feats3.rs:146 cool_down_feat4 | same |
| chara_card.rb:16981 `check_weasel_feat` | feat_table.rs shape  Shape::CheckBattle  273  | same |
| chara_card.rb:16993 `use_weasel_feat` | feats3.rs:898: | same |
| chara_card.rb:17000 `use_weasel_feat_deal` | feats3.rs:881: | minor (F5/F6) |
| chara_card.rb:17016 `check_table_weasel_feat_move` | feats3.rs:871: | same |
| chara_card.rb:17034 `check_table_weasel_feat_battle` | feats3.rs:876: | same |
| chara_card.rb:17052 `finish_weasel_feat` | feats3.rs:919: | same |
| chara_card.rb:17061 `use_weasel_feat_damage` | feats3.rs:903: | minor (F5/F6) |
| chara_card.rb:17081 `check_ending_weasel_feat` | feats3.rs:924: | same |
| chara_card.rb:17090 `init_weasel` | inlined (set_cv feat_weasel_deff_card_list = []) | same |
| chara_card.rb:17099 `check_dark_profound_feat` | feat_table.rs shape  Shape::CheckBattle  274  | same |
| chara_card.rb:17111 `use_dark_profound_feat` | feats3.rs:931: | same |
| chara_card.rb:17120 `use_dark_profound_feat_bornus` | feats3.rs:939: | same |
| chara_card.rb:17128 `finish_dark_profound_feat` | feat_table.rs shape  Shape::OffUseMove1  274  | same |
| chara_card.rb:17143 `check_karmic_dor_feat` | feat_table.rs shape  Shape::CheckBattle  275  | same |
| chara_card.rb:17156 `check_point_karmic_dor_feat` | feats3.rs:944: | same |
| chara_card.rb:17164 `use_karmic_dor_feat` | feats3.rs:950: | same |
| chara_card.rb:17182 `finish_karmic_dor_feat` | feats3.rs:965: | same |
| chara_card.rb:17204 `check_batafly_mov_feat` | traps.rs:244: | same |
| chara_card.rb:17226 `determine_distance_batafly_mov_feat` | traps.rs:284: | same |
| chara_card.rb:17241 `finish_batafly_mov_feat` | traps.rs:293: | same |
| chara_card.rb:17254 `check_batafly_atk_feat` | traps.rs:244: | same |
| chara_card.rb:17279 `use_batafly_atk_feat` | traps.rs:299: | same |
| chara_card.rb:17288 `finish_batafly_atk_feat` | traps.rs:315: | same |
| chara_card.rb:17311 `check_batafly_def_feat` | traps.rs:244: | same |
| chara_card.rb:17333 `use_batafly_def_feat` | traps.rs:304: | same |
| chara_card.rb:17341 `finish_batafly_def_feat` | traps.rs:315: | same |
| chara_card.rb:17361 `check_batafly_sld_feat` | traps.rs:244: | same |
| chara_card.rb:17383 `use_batafly_sld_feat` | traps.rs:310: | same |
| chara_card.rb:17391 `finish_batafly_sld_feat` | traps.rs:315: | same |
| chara_card.rb:17412 `check_grace_cocktail_feat` | feat_table.rs shape  Shape::CheckBattle  280  | same |
| chara_card.rb:17425 `use_grace_cocktail_feat` | feats3.rs:976: | same |
| chara_card.rb:17433 `finish_grace_cocktail_feat` | feats3.rs:989: | same |
| chara_card.rb:17476 `use_grace_cocktail_feat_damage` | feats3.rs:981: | same |
| chara_card.rb:17491 `check_land_mine_r_feat` | feat_table.rs shape  Shape::CheckMove  281  | same |
| chara_card.rb:17503 `use_land_mine_r_feat` | feats3.rs:1015: | same |
| chara_card.rb:17517 `check_napalm_death_feat` | feat_table.rs shape  Shape::CheckBattle  282  | same |
| chara_card.rb:17531 `use_napalm_death_feat` | feat_table.rs shape  Shape::UsePow  282  | same |
| chara_card.rb:17539 `finish_napalm_death_feat` | feats3.rs:1024: | same |
| chara_card.rb:17560 `check_suicidal_failure_feat` | feat_table.rs shape  Shape::CheckBattle  283  | same |
| chara_card.rb:17574 `use_suicidal_failure_feat` | feats3.rs:1044: | same |
| chara_card.rb:17582 `finish_suicidal_failure_feat` | feats3.rs:1050: | same |
| chara_card.rb:17599 `check_big_bragg_r_feat` | feat_table.rs shape  Shape::CheckMove  284  | same |
| chara_card.rb:17612 `finish_big_bragg_r_feat` | feats3.rs:1064: | same |
| chara_card.rb:17654 `check_lets_knife_r_feat` | feat_table.rs shape  Shape::CheckBattle  285  | same |
| chara_card.rb:17668 `use_lets_knife_r_feat` | feats3.rs:1099: | same |
| chara_card.rb:17676 `finish_lets_knife_r_feat` | feat_table.rs shape  Shape::OffUse  285  | same |
| chara_card.rb:17688 `check_prey_feat` | feat_table.rs shape  Shape::CheckMove  286  | same |
| chara_card.rb:17701 `use_prey_feat` | feats3.rs:1105: | same |
| chara_card.rb:17719 `check_rumination_feat` | feat_table.rs shape  Shape::CheckMove  287  | same |
| chara_card.rb:17731 `use_rumination_feat` | feats3.rs:1124: | same |
| chara_card.rb:17754 `finish_rumination_feat` | feats3.rs:1146: | same |
| chara_card.rb:17771 `check_pilum_feat` | feat_table.rs shape  Shape::CheckBattle  288  | same |
| chara_card.rb:17784 `use_pilum_feat` | feats3.rs:1155: | same |
| chara_card.rb:17796 `finish_pilum_feat` | feat_table.rs shape  Shape::Use  288  | same |
| chara_card.rb:17804 `use_pilum_feat_damage` | feats3.rs:1163: | same |
| chara_card.rb:17818 `check_road_of_underground_feat` | feat_table.rs shape  Shape::CheckBattle  289  | same |
| chara_card.rb:17832 `use_road_of_underground_feat` | traps.rs:340: | same |
| chara_card.rb:17840 `use_road_of_underground_feat_finish_move` | traps.rs:345: | same |
| chara_card.rb:17849 `finish_road_of_underground_feat` | traps.rs:351: | same |
| chara_card.rb:17872 `check_fox_shadow_feat` | feat_table.rs shape  Shape::CheckBattle  290  | same |
| chara_card.rb:17886 `use_fox_shadow_feat` | feats3.rs:1172: | same |
| chara_card.rb:17897 `finish_fox_shadow_feat` | feat_table.rs shape  Shape::UseOff  290  | same |
| chara_card.rb:17910 `check_fox_shoot_feat` | feat_table.rs shape  Shape::CheckBattle  291  | same |
| chara_card.rb:17923 `use_fox_shoot_feat` | feats3.rs:1180: | same |
| chara_card.rb:17936 `finish_fox_shoot_feat` | feat_table.rs shape  Shape::Use  291  | same |
| chara_card.rb:17944 `use_fox_shoot_feat_damage` | feats3.rs:1190: | same |
| chara_card.rb:17967 `check_fox_zone_feat` | feats3.rs:1207: | same |
| chara_card.rb:17985 `use_fox_zone_feat_attack_deal` | feats3.rs:1228: | same |
| chara_card.rb:17994 `use_fox_zone_feat_defense_deal` | feats3.rs:1228: | same |
| chara_card.rb:18002 `use_fox_zone_feat` | feats3.rs:1217: | same |
| chara_card.rb:18012 `finish_fox_zone_feat` | feat_table.rs shape  Shape::Off  292  | same |
| chara_card.rb:18019 `deal_arrow` | feats3.rs:376 fox_zone_deal_arrow | same |
| chara_card.rb:18039 `check_arrow_rain_feat` | feat_table.rs shape  Shape::CheckBattle  293  | same |
| chara_card.rb:18053 `use_arrow_rain_feat` | feats3.rs:1239: | same |
| chara_card.rb:18062 `finish_arrow_rain_feat` | feats3.rs:1245: | same |
| chara_card.rb:18126 `check_atemwende_feat` | feat_table.rs shape  Shape::CheckMove  294  | same |
| chara_card.rb:18139 `use_atemwende_feat` | feats3.rs:1287: | same |
| chara_card.rb:18148 `finish_change_atemwende_feat` | feats3.rs:1293: | same |
| chara_card.rb:18157 `finish_turn_atemwende_feat` | feats3.rs:1299: | same |
| chara_card.rb:18169 `check_fadensonnen_feat` | feat_table.rs shape  Shape::CheckBattle  295  | same |
| chara_card.rb:18183 `use_fadensonnen_feat` | feat_table.rs shape  Shape::UsePow  295  | same |
| chara_card.rb:18191 `finish_fadensonnen_feat` | feats3.rs:1305: | same |
| chara_card.rb:18208 `check_lichtzwang_feat` | feat_table.rs shape  Shape::CheckBattle  296  | same |
| chara_card.rb:18222 `use_lichtzwang_feat` | feat_table.rs shape  Shape::UsePow  296  | same |
| chara_card.rb:18230 `finish_lichtzwang_feat` | feats3.rs:1318: | same |
| chara_card.rb:18264 `use_lichtzwang_feat_damage` | feat_table.rs shape  Shape::Off  296  | same |
| chara_card.rb:18275 `check_schneepart_feat` | feat_table.rs shape  Shape::CheckBattle  297  | same |
| chara_card.rb:18289 `use_schneepart_feat` | feat_table.rs shape  Shape::Nop  0  | same |
| chara_card.rb:18294 `finish_schneepart_feat` | feats3.rs:1353: | same |
| chara_card.rb:18303 `use_schneepart_feat_damage` | feats3.rs:1343: | same |
| chara_card.rb:18318 `check_highgate_feat` | feat_table.rs shape  Shape::CheckMove  298  | same |
| chara_card.rb:18331 `use_highgate_feat` | feats3.rs:1358: | same |
| chara_card.rb:18343 `check_harbour` | chara.rs:819: | same |
| chara_card.rb:18367 `check_dorfloft_feat` | feat_table.rs shape  Shape::CheckBattle  299  | same |
| chara_card.rb:18381 `use_dorfloft_feat` | feat_table.rs shape  Shape::UsePow  299  | same |
| chara_card.rb:18390 `use_dorfloft_feat_damage` | feats3.rs:1366: | same |
| chara_card.rb:18409 `check_lumines_feat` | feat_table.rs shape  Shape::CheckBattle  300  | same |
| chara_card.rb:18422 `use_lumines_feat` | feats3.rs:1378: | same |
| chara_card.rb:18430 `finish_lumines_feat` | feat_table.rs shape  Shape::Use  300  | same |
| chara_card.rb:18439 `use_lumines_feat_damage` | feats3.rs:1384: | same |
| chara_card.rb:18455 `check_super_heroine_feat` | feat_table.rs shape  Shape::CheckMove  301  | same |
| chara_card.rb:18468 `finish_super_heroine_feat` | feats3.rs:1392: | same |
| chara_card.rb:18486 `check_stampede_feat` | feat_table.rs shape  Shape::CheckBattle  302  | same |
| chara_card.rb:18499 `use_stampede_feat` | feat_table.rs shape  Shape::Nop  302  | same |
| chara_card.rb:18506 `finish_stampede_feat` | feat_table.rs shape  Shape::Use  302  | same |
| chara_card.rb:18515 `use_stampede_feat_damage` | feats3.rs:1402: | same |
| chara_card.rb:18543 `check_death_control2_feat` | feat_table.rs shape  Shape::CheckBattle  303  | same |
| chara_card.rb:18556 `use_death_control2_feat` | feat_table.rs shape  Shape::UsePow  303  | same |
| chara_card.rb:18564 `finish_death_control2_feat` | feat_table.rs shape  Shape::Nop  303  | same |
| chara_card.rb:18572 `use_death_control2_feat_damage` | feats3.rs:1421: | same |
| chara_card.rb:18622 `check_kengi_feat` | feat_table.rs shape  Shape::CheckBattle  304  | same |
| chara_card.rb:18635 `use_kengi_feat` | feats3.rs:1461: | same |
| chara_card.rb:18643 `use_kengi_feat_roll_chancel` | feats3.rs:1468: | same |
| chara_card.rb:18652 `use_kengi_feat_battle_result` | feats3.rs:1473: | same |
| chara_card.rb:18686 `finish_kengi_feat` | feat_table.rs shape  Shape::Off  304  | same |
| chara_card.rb:18697 `check_dokowo_feat` | feat_table.rs shape  Shape::CheckMove  305  | same |
| chara_card.rb:18710 `finish_dokowo_feat` | feats3.rs:1504: | same |
| chara_card.rb:18728 `check_mikitta_feat` | feat_table.rs shape  Shape::CheckBattle  306  | same |
| chara_card.rb:18741 `finish_mikitta_feat` | feats3.rs:1516: | same |
| chara_card.rb:18755 `check_hontou_feat` | feat_table.rs shape  Shape::CheckBattle  307  | same |
| chara_card.rb:18768 `use_hontou_feat` | feat_table.rs shape  Shape::UsePow  307  | same |
| chara_card.rb:18775 `use_hontou_feat_roll_chancel` | feats3.rs:1524: | same |
| chara_card.rb:18784 `use_hontou_feat_battle_result` | feats3.rs:1529: | same |
| chara_card.rb:18805 `finish_hontou_feat` | feat_table.rs shape  Shape::Off  307  | same |
| chara_card.rb:18816 `check_invited_feat` | feat_table.rs shape  Shape::CheckMove  308  | same |
| chara_card.rb:18829 `finish_invited_feat` | feats3.rs:1544: | same |
| chara_card.rb:18842 `check_through_hand_feat` | feat_table.rs shape  Shape::CheckMove  309  | same |
| chara_card.rb:18855 `use_through_hand_feat` | feats3.rs:1556: | same |
| chara_card.rb:18869 `check_prof_breath_feat` | feat_table.rs shape  Shape::CheckMove  310  | same |
| chara_card.rb:18882 `finish_prof_breath_feat` | feats3.rs:1568: | same |
| chara_card.rb:18898 `check_seven_wish_feat` | feat_table.rs shape  Shape::CheckBattle  311  | same |
| chara_card.rb:18910 `use_seven_wish_feat` | feats3.rs:1582: | same |
| chara_card.rb:18919 `use_seven_wish_feat_damage` | feats3.rs:1588: | same |
| chara_card.rb:18939 `check_thirteen_eyes_r_feat` | feat_table.rs shape  Shape::CheckBattle  312  | same |
| chara_card.rb:18953 `use_thirteen_eyes_r_feat` | feats3.rs:1601: | same |
| chara_card.rb:18963 `finish_thirteen_eyes_r_feat` | feats3.rs:1607: | same |
| chara_card.rb:18975 `use_thirteen_eyes_r_feat_damage` | feats3.rs:1616: | same |
| chara_card.rb:18993 `check_thorn_care_r_feat` | feat_table.rs shape  Shape::CheckBattle  313  | same |
| chara_card.rb:19007 `use_thorn_care_r_feat` | feats3.rs:1629: | same |
| chara_card.rb:19015 `finish_thorn_care_r_feat` | feat_table.rs shape  Shape::Use  313  | same |
| chara_card.rb:19024 `use_thorn_care_r_feat_damage` | feats3.rs:1635: | same |
| chara_card.rb:19045 `check_liberating_sword_r_feat` | feat_table.rs shape  Shape::CheckBattle  314  | same |
| chara_card.rb:19058 `use_liberating_sword_r_feat` | feat_table.rs shape  Shape::UsePow  314  | same |
| chara_card.rb:19066 `finish_liberating_sword_r_feat` | feat_table.rs shape  Shape::Use  314  | same |
| chara_card.rb:19075 `use_liberating_sword_r_feat_damage` | feats3.rs:1644: | same |
| chara_card.rb:19095 `check_curse_sword_r_feat` | feat_table.rs shape  Shape::CheckBattle  315  | same |
| chara_card.rb:19108 `use_curse_sword_r_feat` | feat_table.rs shape  Shape::UsePow  315  | same |
| chara_card.rb:19116 `finish_curse_sword_r_feat` | feats3.rs:1671: | same |
| chara_card.rb:19133 `use_curse_sword_r_feat_damage` | feats3.rs:1654: | same |
| chara_card.rb:19154 `check_flame_ring_feat` | feat_table.rs shape  Shape::CheckBattle  316  | same |
| chara_card.rb:19168 `use_flame_ring_feat` | feats3.rs:1682: | same |
| chara_card.rb:19185 `finish_flame_ring_feat` | feats3.rs:1696: | same |
| chara_card.rb:19226 `check_piano_feat` | feat_table.rs shape  Shape::CheckBattle  317  | same |
| chara_card.rb:19240 `use_piano_feat` | feat_table.rs shape  Shape::UsePow  317  | same |
| chara_card.rb:19248 `finish_piano_feat` | feat_table.rs shape  Shape::OffUse  317  | same |
| chara_card.rb:19258 `use_piano_feat_damage` | feats3.rs:1713: | same |
| chara_card.rb:19274 `check_ona_ball_feat` | feat_table.rs shape  Shape::CheckMove  318  | same |
| chara_card.rb:19287 `finish_next_ona_ball_feat` | feats3.rs:1721: | same |
| chara_card.rb:19313 `check_violent_feat` | feat_table.rs shape  Shape::CheckBattle  319  | same |
| chara_card.rb:19326 `finish_violent_feat` | feats3.rs:1738: | same |
| chara_card.rb:19346 `finish_violent_feat_change` | feat_table.rs shape  Shape::Off  319  | same |
| chara_card.rb:19357 `check_balance_life_feat` | feat_table.rs shape  Shape::CheckBattle  320  | same |
| chara_card.rb:19371 `use_balance_life_feat` | feats3.rs:1754: | same |
| chara_card.rb:19385 `finish_balance_life_feat` | feat_table.rs shape  Shape::Use  320  | same |
| chara_card.rb:19394 `use_balance_life_feat_damage` | feats3.rs:1760: | same |
| chara_card.rb:19452 `check_lifetime_sound_feat` | feats3.rs:1790: | same |
| chara_card.rb:19471 `use_lifetime_sound_feat` | feats3.rs:1800: | same |
| chara_card.rb:19488 `finish_lifetime_sound_feat` | feats3.rs:1810: | same |
| chara_card.rb:19518 `finish_lifetime_sound_feat_damage` | feat_table.rs shape  Shape::Off  321  | same |
| chara_card.rb:19529 `check_coma_white_feat` | feat_table.rs shape  Shape::CheckBattle  322  | same |
| chara_card.rb:19542 `use_coma_white_feat` | feats3.rs:1828: | same |
| chara_card.rb:19555 `finish_coma_white_feat` | feat_table.rs shape  Shape::OffUse  322  | same |
| chara_card.rb:19567 `check_goes_to_dark_feat` | feats3.rs:1837: | same |
| chara_card.rb:19580 `finish_goes_to_dark_feat` | feats3.rs:1844: | DIFF (F2, F4) |
| chara_card.rb:19623 `check_kirigakure_feat` | feat_table.rs shape  Shape::CheckMove  333  | same |

## Coverage stats
- 435 `def`s in scope, 435 reviewed.
- 219 go through the generated shape table and 206 are hand-ported in feats2.rs / feats3.rs / traps.rs / chara.rs.
- 10 are helper methods with arguments (random_hp/hand/move/damage_all/heal_all, use_volition_deflect_feat_damage, get_min_values, cool_down_feat4_feat, init_weasel, deal_arrow); each is inlined into a Rust helper, listed in the table.
- 0 not found. Coverage 100%.
- Findings: 1 high (F1), 1 medium-high (F2, 4 sites in scope plus 2 outside), 1 medium data-dependent (F4), 3 low (F3, F5, F6; F6 is effectively unreachable).
