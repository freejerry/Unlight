# Round 12 / A: whole-file re-read of rule/feats1.rs and rule/feats2.rs

Repo `/home/user/Unlight`, HEAD = `rb` = c0c9197. Ruby side: `app/server/src/model/chara_card.rb` (CharaCardEvent), plus
`rule/entrant.rb`, `rule/multi_duel.rb`, `rule/deck.rb`, `rule/event_deck.rb` for the helpers they call.
Both Rust files were read top to bottom (feats1.rs 2007 lines, feats2.rs 2014 lines). Every match arm and helper was
compared side by side with its Ruby `def`. I extracted each Ruby body by name so that Rust arm order and Ruby order lined up.

## (A) Coverage

### Method
- I extracted 172 arm lines from feats1.rs and 157 from feats2.rs, which hold 340 distinct method names; multi-name arms are split.
  The active-armor arm has two more names (`check_seal_` and `check_unseal_active_armor_feat`) on continuation lines.
  So 342 Ruby defs are in scope, and every one was found (`NOTFOUND` = 0). No Ruby def in scope is defined twice.
- I checked dispatch shadowing:
  - `feat_func` runs the generated `shape()` table (feat_table.rs, 821 names) before `feat_func_manual`, which tries feats_1, then feats_2, feats_3, traps and passives.
  - None of the 340 names is in `shape()`.
  - No name appears as an arm in two files. The only repeated literals are inner `let no = match f` selectors inside one arm.
- Feat-family completeness: for each of the 251 `FEAT_*` constants used in feats1/2, I listed every Ruby def whose name contains that feat's name.
  Each one is a Rust arm, a `shape()` entry, or a helper, with three exceptions:
  - `finish_dead_gatherer_feat` (12663): dead code. It has no `regist_event` and no caller.
  - `check_feat_handled_slash_rakushasa_edition` (7482): dead code. It has no `regist_event` and no caller.
  - `debuff_curse_care_passive`: a passive, outside this scope.

### Helpers (feats1.rs header, feats2.rs header)

| Rust fn (file:line) | Ruby counterpart | status |
|---|---|---|
| buff_foe f1:14 | `set_state(foe.cc.status[id]..)` + `on_buff_event(false,..) if buffed` idiom | same |
| discard_foe_random f1:26 | `aca = foe.cards.shuffle; n.times{discard(foe, aca[a]) if aca[a]}` | same (negative n = 0 times) |
| special_deal f1:38 | `special_dealed_event(duel.deck.draw_cards_event(n).each{dealed_event})` | same order |
| steal_deal f1:47 | chara_card.rb:26238 | same (AC_LOCK on either side; `delete` → nil → `[nil]`) |
| sort_by_rand f1:65 | `sort_by{rand}` | same (stable sort, assumption as before) |
| reroll_keep_better f1:73 | karmic_phantom body 6240 | same |
| curse_care_play_cutin / hp_check / healing f1:84/91/109 | 7589 / 7596 / 7606 | same (`hit_point` = current HP) |
| get_hps f1:121 | 26199 | same |
| off_buff_self f1:127 | `off_buff_event(true, ccno, id, @cc.status[id][0])` | same |
| on_transform_sequence f1:137 | 25850 | same |
| off_transform_sequence f1:144 | 25856 + off_transform_status_reset 25884 | same order |
| party_heal_others f1:154 | blood_retting / dissection loop | same |
| add_stigmata f1:165 | anger_nail / blue_eyes stigmata block | same (cap 9) |
| red_moon_no f2:21 | `@feats[FEAT_RED_MOON] ? .. : EX` | same |
| off_field_effect f2:30 | 25888 | same |
| state_down_self f2:50 | STATE_DOWN block (idle_grave, sorrow, red_wheel, mutation) | same |
| foe_thirteen_eyes_on f2:64 | `(get_enable_feats(PHASE_ATTACK).keys & THIRTEEN_EYES).size>0` (THIRTEEN_EYES = 549) | same |
| duel_set_turn f2:72 | multi_duel.rb:696 `set_turn` | same. The round-1 M5 fix now sets `three_to_three_duel` counter. |
| red_pomegranate_effect f2:82 | random_hp / random_hand / random_move / random_damage_all / random_heal_all (13453-13521) | same, including the duplicated `elsif foe.hit_point > v` and missing empty guards. The empty guards make no difference because attribute_party_damage returns early on an empty list. |
| change_stick_state / flip_stick f2:150/160 | 3669 + on_buff_event | same |

### Arms (feats1.rs)

All arms are **same** except where noted. Listed in file order, with the Ruby line in parentheses.

- **Feats 1–14**
  - strike_dmg (4398), thorn_dmg (4536), charge finish (4630)
  - mirage check/use/finish (4681/4707/4716)
  - frenzy_eyes / hi_aiming / hi_frenzy_eyes / hi_shadow_shot use (4743/5399/5501/5548), hi_smash (5335)
  - frenzy_eyes_dmg (4761), abyss use/finish (4791/4800), rapid_sword (4833), anger (4907)
  - power_stock / hi_power_stock (4944/5370), shadow_shot / hi_shadow_shot dmg (5063/5565), red_fang (5110)
- **Feats 15–40**
  - blessing_blood (≈5150), counter_preparation (5196), karmic_time (5225), karmic_ring (5260)
  - karmic_string / hi_karmic_string (5303/5468), hi_rapid_sword (5434: `*0.75).to_i` → `as i64`)
  - hi_frenzy_eyes_dmg (5518: two shuffles), land_mine (5594)
  - counter_guard check/use/dice_attr/finish (5678-5722), pain_flee (5749), body_of_light (5788)
  - seal_chain / spell_chain dmg (5833/6013), purification_light (5880), craftiness (5908), land_bomb (5934)
  - reject_blade (5961), spell_chain (5996), indomitable_mind ×3 (6042-6064)
  - drain_soul (6093), back_stab check/use (6119/6134), enlightened (6167)
- **Feats 41–63**
  - dark_whirlpool (≈6190), karmic_phantom (6240), recovery_wave (6280), self_destruction (6308)
  - deffence_shooting (6336), recovery (6372), shadow_attack (6408), suicidal_tendencies ×2 (6438/6446)
  - misfit (6487), big_bragg (6524), lets_knife (6554), single_heart (6587), double_body (6642), nine_soul (6687)
  - thirteen_eyes check/use/finish/dmg (6702-6740), life_drain (6792), random_curse (6836), heal_voice (6880)
  - double_attack (6916), party_damage (6961)
- **Feats 64–86**
  - guard (7000), death_control (7050), thorn_care ×2 (7152/7169), liberating_sword (7221), one_slash (7270)
  - ten_slash (7303), handled_slash ×2 (7377/7394), curse_care ×4 (7528-7569, incl. reset_flags / debuffaring)
  - moon_shine ×2 (7771/7779; flag cleared outside the `if` on both sides)
  - rapture (7837), doomsday (7869), hell (7918), awaking (7946)
  - moving_one ×2 (7978/7986), arrogant_one (8022), eating_one (8051), reviving_one (8091), white_light (8127)
  - crystal_shield (8165), snow_balling ×2 (8219/8233)
  - solvent_rain ×2 (8318/8331; round-1 F4, UNREACHABLE, unchanged)
  - awaking_door (8428), over_dose (8467), razors_edge ×4 (8490-8524), hells_bell (8562), drain_seed (8606)
  - atk / def / mov_drain (8644/8679/8707; mov order swap is round-1 F5, unobservable, unchanged)
  - poison_skin (8752), fire_breath (8827), whirl_wind (8863), active_armor ×2 + sealing ×3 (8900-8955), scolor_attack (8993)
- **Feats 87–100**
  - heat_seeker ×2 (9021/9038), purge (9072), high_hand (9110), jack_pot (9152), low_ball (9205), gamble (9247)
  - bird_cage (9276), hanging (9313), blast_off ×3 (9343-9361), puppet_master (9389), ctl ×2 (9432/9447)
  - bpa (9481), lar ×2 (9518/9529), sss (9557), counter_rush (9585), disaster_flame ×2 (9619/9627)
  - hell_fire ×2 (9683/9698), blindness ×2 (9737/9746), fire_disappear (9791), dark_hole (9835)
  - **tannhauser_gate (9869): now `get_feat_nos`, so round-1 F2 / M2 is fixed**
  - schwar_blitz (9928), hi_rounder (9977), blood_retting (10023)
  - **acupuncture (10054): raw `direction` for the damage and `get_direction()==Some(0)` for the reset, so round-1 H2 is fixed**
  - **dissection dmg (10113): `set_cards_max`, so M1 is fixed**; dissection guard (10096)
  - euthanasia / blue_eyes use (10141/10273), euthanasia dmg (10158), anger_nail (10190), calm_back (10240)
  - blue_eyes finish (10281), wolf_fang (10327), hagakure (10374), reppu ×2 (10417/10426), enpi (10493)
  - mikazuki (10550, EX list 10538), casablanca (10599), rhodesia (10651), madripool (10690), asia (10730)
  - demonic (10779), shadow_sword ×2 (10806/10816), perfect_dead (10861)
  - destruct_gear / kill_shot dmg (10904/11002), power_shift (10947), kill_shot (10985), defrect (11044), flame_offering (11075)

### Arms (feats2.rs)

All arms are **same** except where noted.

- **11129–12062**
  - drain_hand, fire_prizon, time_stop, dead_guard, dead_blue, evil_guard, abyss_eyes, dead_red
  - **night_ghost (11463): `set_cards_max`, so M1 is fixed**
  - avatar_war, confuse_pool, prominence ×2, battle_axe, moab, over_heat, blue_rose ×2, white_crow
  - red_moon ×5 (shares `@lock` cv name "lock" with counter_guard, as in Ruby), black_sun, girasole ×2, violetta, digitale ×2 (BLESS_MAX = 3)
- **12110–13126**
  - rosmarino, hachiyou, stone_care, dust_sword, illusion ×2, despair_shout, darkness_song, guard_spirit
  - slaughter_organ ×3, fools_hand ×2, time_seed, irongate_of_fate, gatherer ×3
    - `if @gatherer_tmp_table`: an empty Array is truthy in Ruby, and `V::A([])` is truthy in Rust, so these agree.
  - judge, dream ×2, one_above_all, antiseptic ×4 + state_change + state (3743/3754), silver_machine
  - atom_heart ×2
    - `reset_override_feats`, `reset_special_status` and `remove_singlton_method_rakshasa_stance_feat` all go through CharaCard#method_missing to the foe's event, so they act on the foe. Rust matches.
  - electric_surgery, acid_eater ×3, dead_lock, beggars_banquet ×3
- **13186–14143**
  - swan_song, idle_grave, sorrow_song ×3, red_wheel, red_pomegranate (+ messages 13395), clock_works (EvDeck draw + `set_turn`)
  - time_hunt ×2, time_bomb ×2, in_the_evening, final_waltz ×2, desperate_sonata (`get_direction == DIRECTION_STAY (0)`), gladiator_march
  - requiem ×2, delicious_milk ×4, easy_injection (shuffle when two equal HPs), blood_collecting ×2
  - **secret_medicine: `set_cards_max`, so M1 is fixed**
  - ice / fire gate (`%` is `rem_euclid`)
- **14178–15813**
  - break_gate, shout_of_gate, ferreous_anger (IRREMEDIABLE_STATE = [STATE_CONTROL]), name_of_charity (CC_KIND 1/6/7/11; `1+rand(2)` before set_state's rand)
  - good_will ×2, great_vengeance ×2, innocent_soul
  - **infallible_deed ×3: `tmp_power` (= `Entrant#move_point`), so round-1 H1 is fixed**
  - **idle_fate: `set_cards_max`, so M1 is fixed**
  - regrettable_judgment, sin_wriggle, idle_groan (`deck.size` = deck_cards), contamination_sorrow (`rand(0)` on an empty hand consumes a float on both sides), failure_groan, cathedral
  - winter_dream, tender_night, **fortunate_reason: `set_cards_max`, so M1 is fixed**
  - rud_num, von_num, chr_num (DRAIN_STATE_SET), wil_num
  - **precision_fire ×2: the distance is now checked before the cv read, so round-1 14-A #1 is fixed**
  - purple_lightning, mortal_style, bloody_howl, charged_thrust
  - **sword_dance ×2: the array now grows like Ruby and a negative index counts from the current end, so round-1 14-A #4 is fixed**
  - sword_avoid ×2, kutunesirka, feet_of_hermes, aegis_wing, claiomh_solais, mutation ×3, rampancy, sacrifice_of_soul ×2
  - silver_bullet, pumpkin_drop ×3, wandering_feather ×2, sheep_song ×2, dream_of_ovuerya, marys_sheep, evil_eye ×2

### Points I checked specifically

- **RNG order.** I compared the order of random calls everywhere they matter:
  - `set_state`'s `rand(100)` always runs before its success check (feats.rs:444). Ruby does the same when the state is non-nil, which it always is here.
  - Argument draws happen before set_state: casablanca, name_of_charity, mutation.
  - Fixed draw-then-shuffle sequences: solvent_rain (`rand(4)` then shuffle), easy_injection and blood_collecting (conditional `shuffle!`), red_pomegranate (`rand(13)`, then the effect's own draws).
  - `rand(0)` consumes a float in reppu, hell_fire and contamination_sorrow (mod.rs:362).
- **Integer division.** Every Ruby `/` on a value that can be negative goes through `Num` floor division or `div_euclid`/`rem_euclid`. The plain i64 `/` calls are all on non-negative operands: turn, pow, rarity−4, hp, hp_max.
- **Setters.** No direct `cards_max` write is left in either file. `tmp_power`, `battle_table`, `is_indomitable` and `chara_change_index` are plain accessors in Ruby (entrant.rb:33, 1259, 1920).
- **Feat lists.** The only `get_feat_nos` use in scope is tannhauser, and it now matches Ruby.
- **Direction.** Raw direction is used exactly where Ruby reads `.direction` (acupuncture damage, delicious_milk). `get_direction()` is used where Ruby calls `get_direction` (acupuncture reset, desperate_sonata).

## (B) New findings

None. I found no new behaviour difference in feats1.rs or feats2.rs.

Status of earlier findings in these two files:

| Earlier finding | Status at c0c9197 |
|---|---|
| H1 Infallible Deed move_point (16-C F1) | **Fixed** (feats2.rs:1421, :1431 use `tmp_power`) |
| H2 Acupuncture get_direction (15-B F1) | **Fixed** (feats1.rs:1691) |
| M1 cards_max setter (dissection f1:1698, night_ghost, idle_fate, fortunate_reason, secret_medicine) | **Fixed** in both files (all go through `set_cards_max`, entrant.rs:645) |
| M2 Tannhauser get_feat_nos (15-B F2) | **Fixed** (feats1.rs:1648) |
| M5 set_turn three_to_three counter (12 F1) | **Fixed** (feats2.rs:72-79) |
| 14-A #1 precision_fire nil read order | **Fixed** (feats2.rs:1615-1616) |
| 14-A #4 get_card_points_set wrap | **Fixed** (feats2.rs:1662-1674) |
| 15-B F4 solvent_rain < 2 candidates | Unchanged, still UNREACHABLE |
| 15-B F5 mov_drain flag/use_feat_event order | Unchanged, still unobservable |

No fix contradicts another. The "lock" cv shared by counter_guard and red_moon matches Ruby's single `@lock` ivar. I found no stale duplicate port of these Ruby methods in feats3, passives, traps, ai or duel_ctrl. The only other writer of the three_to_three counter is the debug-turn path at duel_ctrl.rs:584, which also sets it.

## (C) Residual gaps / notes (not counted)

- **Crash paths on nil ivars.**
  - The cases: `@antiseptic_sp_count`, `@curse_care_dead_line`, `@locked_value`, and `Feat.pow(nil)` (a TypeError, since `@@pow_set[nil]`) when `feat_pow` gets a missing feat.
  - Ruby raises; Rust panics (`V::i`, `Num::of`, `feat_pow`). The outcome differs only by the known exception-scope behaviour from r7.
  - Each case needs a "finish/damage" hook to run before the matching "use" hook, which the phase order rules out.
- **`sort` / `sort_by` ties** (stone_care, irongate, easy_injection, blood_collecting, infallible_deed, beggars_banquet) still rest on the stable-`qsort_r` premise already listed in SUMMARY.
- **Out of scope:**
  - I did not re-verify `shape()` (feat_table.rs) entries for these feats beyond spot checks (bloody_howl, precision_fire, sword_dance finish; charged_thrust use; thorn finish), which matched.
  - I did not re-verify helper internals in feats.rs or chara.rs (`attribute_damage`, `attribute_party_damage`, `get_battle_table_point` with rakshasa), apart from confirming that `chara_discard` (chara.rs:310) and `set_state` / `buff_self` (feats.rs:444/477) match Ruby.

## Coverage stats

- Ruby defs in scope: 342 arm methods + 27 helper/support defs (listed above) = 369.
- Reviewed: 369 (100%). Not found in Rust: 0 reachable. 2 related Ruby defs are dead code (no regist_event, no caller).
- New findings: 0 high, 0 medium, 0 low.
