# 14 - feats A: chara_card.rb lines 600-7000 (CharaCardEvent: damage helpers, passives, states, feats 1-63)

## Scope and coverage

Ruby: `app/server/src/model/chara_card.rb` lines 600-7000. That range holds 508 `def`s (list: `scratchpad/review/fa/defs.txt`, mapping: `scratchpad/review/fa/map.txt`).

How the Rust side is organised:
- `rule/feat_table.rs` (made by `tools/gen_feat_table.py`) maps 132 of the 508 defs to a "shape" (CheckBattle / CheckMove / UsePow / Use / OffUse / UseOff / Off / OffUseMove1 / Nop). `World::feat_func` in `rule/feats.rs:327-357` runs them.
- The other defs are string match arms in `feats1.rs::feats_1`, `feats2.rs::feats_2`, `feats3.rs::feats_3`, `passives.rs::passives_fn` and `chara.rs::chara_func`. Damage helpers are in `feats.rs:441-779`.

How I checked the generator (`gen_feat_table.py`, read as product code):
- It only matches defs with no arguments whose normalised body equals the shape template exactly. The feat number comes from the one `FEAT_*` constant in the body.
- Duplicate defs: it keeps the first one, while Ruby keeps the last. No def name is duplicated inside CharaCardEvent; the only repeats (`owner`, `finalize_event`) are in other classes or outside the range. No problem.
- Comment stripping (`#.*$`) cannot turn a non-shape body into a shape: the line would stay non-empty and still fail the match.
- I spot-checked every shape entry in range against its Ruby body. All are correct.

### Coverage table (grouped; every def was read on both sides)

| Ruby (line) | Rust | Status |
|---|---|---|
| init_feats_enable 612 / init_passives_enable 616 | chara.rs:147, 214-217 (`feats_enable.clear()`) | same |
| reset_feats_enable 620 | chara.rs:276 `chara_reset_feats` (sets values false, keeps order) | same |
| reset_passives_enable 626 | not called anywhere in Ruby | dead |
| finalize_event 632 | object lifetime (Rust has no `@cc=nil`; uses `alive` flag) | same |
| attribute_damage 637 | feats.rs:610 `attribute_damage_num` | same (sharpen-edge `@cc` quirk kept; HALF/DYING/ZAKURO/DIFF/CONSTANT/REFLECTION/COUNTER/SPECIAL_COUNTER branches, focus/magnification/multipliers all match) |
| attribute_party_damage 778 | feats.rs:483 | same (RANDOM rand order, delete-all on death, HP_MIN snapshot + stable sort) |
| damage_to_index 821, get_last_index 847 | feats.rs:557 | same (uses `foe` as attribute target even when target is owner: quirk kept) |
| instant_kill_guard? 995, set_instant_kill_base_damage 1006 | feats.rs:580 `instant_kill_guard` | same (inventory order, pow from @passives incl. weapon) |
| is_senkou? 1511, in_carapace? 2009, carapace_break? 1972, get_carapace_multi_num 1976, rock_crusher? 2941, get_rock_crusher_multi_num 2945, gen_target_charactor_id 2435, gen_multipler_num 2439, maltipl_damage? 2445 | inlined in feats.rs:752-779 (`mul_pow_digit`), passives.rs:110 | same |
| damage_multiplier 2399 | (empty, never called) | dead |
| Passives 858-3112 (additional_draw, indomitable_mind, drain_soul, sealing_attack, instant_kill_guard, rage_against x2, on_rage_against, creator x3, bounce_back, linkage, liberation, harden, absorp, moondog, jump (+restore/card_reset inlined), protection_aim, mistake, status_resistance, senkou, hate, little_princess, crimson_witch, aegis, ocean, resist_skylla, night_fog, double_boddy, wit, curse_care (+debuff), white_light, carapace_break, carapace, resist_kamuy x3, revisers (+contains_deck_charactor), resist_wall x2 (+set_all_resist/crear_all_resist), curse_sign, loyalty, harvest, td, moon_shine, fertility x3, resist_pumpkin, awcs, resist_dw, lonsbrough, projection, damage_multiplier, ev201606, aquamarine, cooly (+init), burning_embers (+init), ev201609, byakhee, disaster_flame, awakening_one, servo_skull, ev201612, high_protection, puppet_master, aiming_plus, easing_card_condition, rock_crusher, brambles, ogre_arm, crimson_will, guardian_of_life; on_passive/off_passive) | passives.rs:229-1342, feats.rs:355-356 | same, except notes 2, 3, 5 below |
| State hooks 3125-3735 (poison, poison2, paralysis, atk/def/move up/down, berserk, stop x2, seal, dead_count, control, undead, undead2, stone, regene, bind, chaos, stigmata, state_down, curse_attack, bless, barrier, stick x3 (+change_stick_state), cat x3, doll, dark (+is_dark?)) | chara.rs:412-660, 813; feats2.rs:149; chara.rs:247 | same |
| antiseptic 3743/3754, magnetic 3769/3776, sharpen_edge 3785/3796/3812, dealing_restriction, constraint (+forbidden_direction?), damage_insurance, override_skill (+reset_override_feats), stuffed_toys x3, monitoring x3, time_lag x2, machine_cell x3, ax_guard x3, on_buff/off_buff/update_buff/update_cat_state (+state_adjust, check_exclusive_state), check_field_status_finish_turn | feats2.rs:821-838, chara.rs:239/667-797/369-411/839, feats3.rs:2253-2283/2641-2662/2946, override_feats.rs:84, chara.rs:220 | same (forbidden_direction: Ruby's missing `else` cannot be reached, because every direction constant is handled) |
| Feats 1-63, 132 shape defs | feat_table.rs:534-... via feats.rs:327 | same |
| Feats 1-63, hand-ported (use_bloody_howl_feat_damage, precision_fire x2, strike_damage, sword_dance x2, thorn_damage, purple_lightning_damage, charge/charged_thrust finish, mirage x3, frenzy_eyes x2, abyss x2, rapid_sword, rapid_sword_r2, anger, power_stock, mortal_style, shadow_shot, red_fang, blessing_blood, counter_preparation, karmic_time/ring/string, hi_* x9, land_mine, counter_guard x4, pain_flee, body_of_light, seal_chain, purification_light, craftiness, land_bomb, reject_blade, spell_chain x2, indomitable_mind x3, drain_soul, back_stab x2, enlightened, dark_whirlpool, karmic_phantom, recovery_wave, self_destruction, deffence_shooting, recovery, shadow_attack, suicidal x2, misfit, big_bragg, lets_knife, single_heart, double_body, nine_soul, thirteen_eyes x4, life_drain, random_curse, heal_voice, double_attack, party_damage, guard_damage) | feats1.rs:183-824, feats2.rs:1603-1735, feats3.rs:590 | same, except note 1 |

## Findings

No high or medium differences found in this range. All findings below are low severity and most cannot be reached.

### 1. use_precision_fire_feat_damage reads `@precision_fire_arrow_const` before the distance check (low, UNREACHABLE in practice)
- Ruby chara_card.rb:4353-4360:
  ```ruby
  if foe.distance == 3 && @precision_fire_arrow_const > 2
  ```
  Because of short-circuit, a nil `@precision_fire_arrow_const` only raises when `foe.distance == 3`.
- Rust feats2.rs:1613:
  ```rust
  let c = self.cv(s, i, "precision_fire_arrow_const").i();   // panics on Nil
  if self.ents[foe].distance == 3 && c > 2 {
  ```
  Rust panics on Nil at any distance.
- Trigger: `use_precision_fire_feat_damage` (duel `damage_phase`, after) would have to run with the feat enabled before `use_precision_fire_feat` (`bp_calc_resolve`) ever ran on that card. Normal battle flow always runs bp_calc_resolve first, so I see no way to trigger it.
- Confidence: CONFIRMED that the code differs; UNREACHABLE in normal flow.

### 2. finish_fertility_passive panics on a nil reserved list even when the hand is empty (low, UNREACHABLE)
- Ruby chara_card.rb:2268-2270 calls `@fertility_reserved_cards.include?(c)` inside `owner.cards.each`. Ruby raises only if the hand has a card.
- Rust passives.rs:1046 calls `self.cv(s,i,"fertility_reserved_cards").cards()` before iterating. Rust panics whenever the value is Nil.
- Why it cannot trigger: `@passives_enable[FERTILITY]` is only set in `check_fertility_passive` (before start_turn_phase), and `finish_fertility_passive_pre` (after start_turn_phase) fills the list in the same phase. After that the list is never nil again (it is reset to `[]`).
- The same pattern exists in `keep_table_cards` / `return_kept_card` (passives.rs:187-215) for cooly and burning embers. It cannot trigger there either: the list is initialised in the same call that turns the passive on.

### 3. Harden / Absorp use the UTC minute of the request's start time, not the local `Time.now.min` (low, LIKELY no effect)
- Ruby chara_card.rb:1182 and 1220 use `Time.now.min`: the process's local time zone, read at the moment of the call.
- Rust passives.rs:95-98:
  ```rust
  (self.now.div_euclid(1_000_000) / 60).rem_euclid(60)
  ```
  `self.now` is UTC epoch microseconds, set once per command in services/game.rs, quest.rs and raid.rs.
- Effect: the minute differs only when the server's time zone has a non-whole-hour offset (for example +05:30 or +09:30), or when a minute boundary falls inside one command's processing. With the usual JST/UTC host, behaviour is the same.
- The doc comment at passives.rs:33 mentions an `UNLIGHT_NOW_MIN` pin, but no code implements it. It is a dangling comment with no behaviour.

### 4. get_card_points_set wraps out-of-range points instead of extending the array (low, UNREACHABLE)
- Ruby entrant.rb:1645, used by `use_sword_dance_feat` (chara_card.rb:4464):
  ```ruby
  ret = Array.new(9,false); ret[bp-1] = true
  ```
  For bp >= 10 Ruby grows the array; the damage loop then sees `nil` and stops.
- Rust feats2.rs:1707:
  ```rust
  set[(bp - 1).rem_euclid(9) as usize] = true
  ```
  For bp=10 Rust sets index 0 instead.
- bp=0 behaves the same on both sides (index 8, matching Ruby's `ret[-1]`).
- Only reachable with a sword value of 10 or more, which no action card has.

### 5. use_ogre_arm_passive keeps a Float `tmp_damage` instead of truncating (low, UNREACHABLE)
- Ruby chara_card.rb:2995:
  ```ruby
  duel.tmp_damage = (duel.tmp_damage * pow).to_i
  ```
- Rust passives.rs:1295:
  ```rust
  self.duel.tmp_damage *= pow(...)
  ```
- The two differ only if `duel.tmp_damage` is a Float at that point. I found no Ruby path that stores a Float there: every Float multiplier is followed by `.to_i`, `.ceil` or similar. Same pattern at feats1.rs:1945, which is outside this range.

### 6. transform_of_fire away from the second entrant's first card (UNREACHABLE with shipped data; reached from in-range creator passive)
- `check_creator_passive` (1062) and `use_creator_passive` (1087) call `transform_of_fire` (Ruby 26226, outside range).
- Rust passives.rs:45-92 panics with `unimplemented!` unless `owner == 1 && cur == 0`. Ruby does its odd `@cards2[0]` replacement for any slot.
- Only the creator card in CPU deck 10061 has this passive, so it cannot trigger. I'm noting it because it is a deliberate gap in the port.

### Re-checked and confirmed identical (no finding)
- **Random-number use:** count and order of every rand / shuffle / sort_by{rand} call (jump, mistake, liberation, awcs, td, little princess / crimson witch, wit, puppet master, karmic ring/string, single heart, shadow attack, random curse, party damage RANDOM, every `set_state` rand(100)+1).
- **Integer vs Float:** `(x/2).to_i` and `(x*0.5).to_i` forms (HALF, harden, double boddy, ax guard, damage insurance, hi rapid sword `*0.75`, lonsbrough `ceil`, multiplier 1.5 then `.to_i`).
- **Targets:** which entrant is targeted (`duel.first_entrant` / `second_entrant`, foe vs owner, `foe.current_chara_card.steal_deal` in harvest).
- **Quirks kept:** the sharpen-edge self-`@cc` check, the attribute_damage target being `foe` in damage_to_index, and the CONSTANT/const_counter reflection recursion.

## Coverage stats
- Defs in scope: 508
- Reviewed: 508 (132 through the generated shape table, with the generator logic checked; 340 hand-ported arms read side by side; 36 helpers that are inlined or renamed)
- Not found in Rust: 0 that are reachable. Two Ruby defs are dead code: `reset_passives_enable` (never called) and `damage_multiplier` (empty, never called).
- Findings: 0 high, 0 medium, 6 low (5 UNREACHABLE or practically unreachable, 1 time-zone dependent).
