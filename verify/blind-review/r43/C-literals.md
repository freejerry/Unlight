# r43-C: inline literals in method bodies (Ruby vs Rust)

Tree: `rb` = a5e332a (read only, nothing checked out or changed). Ruby 2.7.8. Scripts and raw output are in
`/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r43c/`.

## Result

**0 new client-reachable differences.** Every inline literal I compared by hand has the same value and the same
role in Rust: thresholds and comparison operators, `..` vs `...`, `* 0.5` vs `/ 2`, float association, the
`/` and `%` floor, `.to_i`/`.ceil`/`.round`, array indexes, and the strings sent to clients or written to the
DB. Two literal-level differences exist, but neither can be observed (B.1, B.2). One ported constant that
Rust writes out inline was checked against the Ruby constant and matches (B.3). Coverage limits are in C.

## 0. Method

1. **Ruby extraction** (`rb_extract.rb`, Ripper on 2.7.8, UTF-8). It covers every `.rb` file under
   `app/server/src` except `protocol/` and `constants/`: controllers, models (all of `chara_card.rb`), `rule/`,
   `rule/event/`, `net/`, and the entry files. For every `def`/`defs` it records each `@int`, `@float`, unary
   minus literal, string literal (interpolation shown as `#{}`), symbol, and `dot2`/`dot3` range with a literal
   bound. For each literal it also records the **role**: comparison operator and side, arithmetic operator and
   side, index, range, or argument. Literals inside `SERVER_LOG.*`, `puts`, `p` and `pp` are marked as
   log-only and dropped.
   Result: **4,486 defs, 12,723 literals**. Of these, **2,226 defs** hold at least one non-log,
   non-symbol literal. `chara_card.rb` alone has 1,933 defs and 4,100 literals.
2. **Rust extraction** (`rs_extract.py`). It tokenizes all product `.rs` files under `server-rs/crates`:
   comments are stripped and raw strings handled. It leaves out `tests.rs`, `unlight-probe.rs`, `quest-sim.rs`
   and `duel-trace.rs`. Units are every `fn` body and every match arm whose pattern is a string
   (`"use_x_feat" =>`, the feat, passive, AI and watch dispatchers) or an enum variant (`Request::CsXxx`,
   `H::OnFog`, written in snake case). That gives **5,421 units**. Rust `const`/`static` items with a literal
   value are resolved to that value where they are used, because the port often names a Ruby inline literal,
   for example `TRANSFORM_OF_FIRE_CARD_ID = 20011` and `PHASE_DEFENSE = "防御"`. Roles use the same scheme:
   arithmetic binds tighter than comparison, and `a..=b` / `a..b` are kept apart.
3. **Mechanical diff** (`diff.py`). Each Ruby def is paired with the Rust unit of the same name. A unit's
   literals include those of the `fn`s it calls, 2 levels deep, because the port moves logic into helpers such
   as `stigmata_add`, `buff_foe` and `phantomas`. For each def it flags (a) Ruby values with no equal value in
   Rust; (b) Ruby comparisons whose **canonical form** (`x > 2` ≡ `x >= 3`, sides flipped to put the literal on
   the right) is missing; (c) inclusive ranges that differ after normalization; (d) missing `*`, `/`, `%`
   operands; (e) missing strings, with `#{}` and `{}` treated as the same.
4. **Remapping when names differ**:
   - `duelmap.py` maps every `duel_controller.rb` handler to its event through the Ruby `add_*_listener_*`
     calls, then to `H::Variant` through the Rust `add_finish_listener` / `pair` / table registration, and
     compares against that `duel_ctrl.rs` arm.
   - `mention.py` finds Rust units that name the Ruby method in a comment or identifier. 197 defs were mapped
     this way.
   - `fallback.py` ranks candidate units by how many distinctive literals they share.
5. **Reverse scan** (`reverse.py`): Rust-only comparisons, ranges or multipliers in name-matched units whose
   value appears nowhere in the Ruby def (220 hits). **Off-by-one scan** (`offbyone.py`): a Ruby comparison
   that is missing while Rust has the same operator at value ±1, or the same value with `<=`/`>=`/`==` swapped
   (30 hits). All hits were inspected.
6. Ruby semantics that the verdicts rely on were checked by running 2.7.8 (`verify.rb` → `verify.out`).

## A. Every site, with its verdict

The full per-method table, 2,226 rows giving the Ruby def, the Rust location and the verdict, is
`r43c/verdicts.tsv`. Summary:

| Group | Defs | Verdict |
|---|---|---|
| Same name, identical literal sets (auto) | 1,102 | same |
| `duel_controller.rb` handlers mapped to `duel_ctrl.rs` `H::` arms | 83 | same. `rec`/`sc` argument indexes and the 0 placeholders match, for example `foe_entrant_on_lost_in_the_fog` sends 0 as the third argument (`duel_ctrl.rs:1549`), `FoeRotate` puts 0 in the third slot, and the `FoeMoveAdd` second argument is 0 |
| Mapped by mention, identical literal sets | 129 | same |
| Same name, flagged on values, strings or ranges ("hard"), read by hand | 99 | same. All are representational: values moved into helpers or named consts, cache-key strings for memcached (the Rust cache keys differ by design; see the caching note in the earlier SUMMARY), `force_encoding("UTF-8")`, data-version key names, or a wrong same-name candidate (for example `srp.rb initialize` → `ranking.rs`) whose real port was then found and checked |
| Same name, flagged only on threshold or arithmetic form, read by hand | 48 | same (A.2) |
| Mapped by mention, flagged, read by hand | 68 | same or representational |
| Same name, flagged only on 0/1/-1 form (`> 0` ↔ `!is_empty()`, `[0]` ↔ `.first()`, `== 0` ↔ `.is_empty()`) | 265 | auto. 15 random samples (`soft_triv_sample.txt`) and all 30 off-by-one hits read by hand: same |
| No Rust unit found, distinctive literals | 170 | 45 traced by hand: same (A.3). The rest are A.4 |
| No Rust unit found, only 0/1/-1/2 literals | 262 | not mapped one by one (C.1) |

### A.1 Float literals (all 41 sites, every one checked by hand)

| Ruby site | Literal and role | Rust | Verdict |
|---|---|---|---|
| `game_controller.rb:158-159` `duel_finish_handler` | `exp * exp_pow * 0.01` (left to right) | `game.rs:798-799` `res.exp as f64 * exp_pow as f64 * 0.01` | same, same association |
| `quest_controller.rb:574-575, 609-610`; `raid_controller.rb:577-578` | `exp * (exp_pow * 0.01)` (inner product first) | `quest.rs:709-710`, `raid.rs:932-933` `res.exp as f64 * (exp_pow as f64 * 0.01)` | same: the per-server grouping is kept (it affects float rounding) |
| `avatar.rb:1555` `set_result` | `16 + ((lose-win) * 0.04).to_i` | `live_avatar_duel.rs:175` `(.. as f64 * 0.04) as i64` (truncation = `to_i`) | same |
| `chara_card.rb:669` `attribute_damage` HALF | `(instant_kill_damage*0.5).to_i` | `feats.rs` `(.. as f64 * 0.5) as i64` | same |
| `chara_card.rb:1977, 2442, 2946` (carapace, `gen_multipler_num`, rock crusher) | `pow == 1 ? 1.5 : pow` | `passives.rs:884, 1138` `mul_f_to_i(1.5)`; `feats.rs:774` `ret * 1.5` | same |
| `chara_card.rb:2372` lonsbrough | `(tmp_damage * 1.5).ceil` | `passives.rs:1107` `(d.f() * 1.5).ceil()` | same |
| `chara_card.rb:3487` stone | `(tmp_damage * 0.5).to_i` | `chara.rs:515` `mul_f_to_i(0.5)` | same |
| `chara_card.rb:5436` hi rapid sword | `((p+1)*0.75).to_i` | `feats1.rs:396` `((p+1) as f64 * 0.75) as i64` | same |
| `chara_card.rb:7230, 19084` liberating sword | `(dmg*1.5).to_i` | `(n*3)/2` (n ≥ 0) | same for every n ≥ 0 (verified: `(3*1.5).to_i == 9/2 == 4`) |
| `chara_card.rb:12548-12550` time seed | `(turn*0.5).to_i`, `(h*0.5).to_i` | `feats2.rs:687-690` `turn / 2`, `h /= 2` | same: turn ≥ 0 and h = min(turn/2, pow) ≥ 0 |
| `chara_card.rb:12704` judge | `(tmp_power*0.1).to_i` | `feats2.rs:753` `mul_f_to_i(0.1)` | same |
| `chara_card.rb:12789` one above all | `(hp_max*0.5).to_i` | `feats2.rs:783` `hp_max / 2` | same (hp_max ≥ 0) |
| `entrant.rb:1980, 1984` `update_exp` | `(result_exp * 0.3 * exp_pow).round`, `* 0.5` | `duel.rs:469` | same |
| `entrant.rb:1994-1998` `update_gems` | `(g*1*(0.4+dice(0.3,4))*m).ceil` / `*0.3 .. .truncate` / `*0.5 .. .round` | `duel.rs:452-456` | same, including which rounding goes with which result |
| `multi_duel.rb:129-137` | `result_exp * 1.0` | Rust keeps `result_exp` as f64 | same |
| `reward.rb:205, 214` `cancel` | `(exp*((v-100)*0.01)).truncate` | `reward.rs:425, 432` | same, same association |
| `combine_weapon_card_inventory.rb:113` | `0.0` initial set_param | `combine.rs` f64 0.0 | same |

### A.2 Ranges (all 53 sites)

All inclusive Ruby `a..b` ranges are `a..=b` in Rust, or the same SQL `BETWEEN` / `>= AND <=`:

- Minute windows in `check_harden_passive` (10..19, 40..49) and `check_absorp_passive` (20..29, 50..59):
  `passives.rs:449, 469`.
- Card id 1..60 in cooly, burning embers, seiho, dokko, nyoi and carp lightning.
- The bless switch `1 .. 2`: `chara.rs:610` `n @ 1..=2`, and `3 => +5` (`status + 2`).
- The `quest_all_clear` achievement buckets 20568..20618, 20619..20643 and 10001..10288:
  `live_avatar_quest.rs:1313-1315`.
- The CPU room level 1..99: `matching.rs` `BETWEEN 1 AND 99`.
- Own card rarity 1..5 and rare rarity 6..8, search id 1..1000 / 1..200: `reward.rs:616-675`,
  `achievement.rs:2324`.
- Event number 1..5: `deck.rs:27, 175`.
- Rare card check rarity 6..10 and id 1..1000: `achievement.rs:2008`.
- Blue ruin `(1..n).to_a.sample`: `feats3.rs:3335`, one `sample` draw from `1..=t`, so RNG use is equal.
- The weekly ranking loop `(0..99)` → `0..100usize`, and the out-of-range slice `ranking[100..lst]`:
  `ranking_update.rs:151, 212`.
- The slice ranges `[0..10]` (profound hash, MD5 → `hex[..11]`), `[1..-1]` and `[0..-2]`: same.

### A.3 Comparison thresholds and arithmetic read by hand (48 soft and 30 off-by-one, plus the hard list)

Same in every case. A selection with the exact roles:

- Awcs: `rand(11 - stack) < 3`.
- Doomsday: `pow > 10`, distance `== 1/2/3`.
- Purge: `pow == 9 && distance == 1`, `min(5)`.
- Blast off: `min(7)`. Mutation: `min(2)`. Anger back: `min(6)`. Batafly: `table*4` capped at 16.
- Mikazuki: `== 10` / `!= 10`. Madripool: `== 99`, `1 + status/3` with floor (`div_euclid`).
- Ice/fire gate: `level % 2 == 1/0` and `turn % 2` (`rem_euclid`). Gladiator march: `(turn-1)/6 + 1` with floor.
- Invert and harf dead: `hp/2 > h` (floor).
- Idle grave: `pow > 2 && (deal < 2 || before + 2 != size)`.
- Carp lightning: `tmp_damage < 5`, 7 cards at most, values capped at 9 and 1.
- Balance life: `pow < 2`, `pow > 2`.
- Indomitable mind feat and passive: `hp - d < 1` / `< pow`, then floored at 0.
- Cigarette: `< 1`, `u < 3 && b < 3`, stop at 0 or 2 cards.
- AI drop thresholds 10, 9, 3, 3 (`ai.rs:459-474`); AI `chance?` `0 < event_no < 11` and `carce?` `> 10`;
  AI card value `5+v`.
- `set_state` / `set_state_raid` cap 9. `adjust_weapon_status` ±9.
- Tower floor buffs `(f-1)-10` and `f/5-2` (`quest.rs:409`, floor).
- `get_carapace/rock_crusher` pow 1 → 1.5.
- Deck cost `(max-c)/7` capped at 2 (`avatar.rs:912`).
- Login bonus `yday` and `+1 day` (`LOGIN_BONUS_OFFSET_TIME = 0` on both sides).
- Shop price × amount, with Bignum handling.
- Infection serial checks `%8`, `%11`, `%14` and positions 2, 6, 8, 9, 11, 12 (`ES_*` constants match in both
  Ruby classes).
- Profound comment `LIMIT 100`, 5-minute window. Chara ranking limit 5.
- Pomegranate `rand(4)-2` and the deliberately out-of-order message table
  `[M2, M1, 0, 2, 1]` (`feats2.rs:124` = `chara_card.rb:13483`).

### A.4 Unmapped defs with distinctive literals that I did not trace one by one (125)

These are dead in the 13 servers or carry no behaviour:

- `rule/event/event.rb` code-generator string templates (22). The Rust event engine is a hand-written state
  machine that r12 reviewed.
- `get_data_csv_str` / `get_data_str` in 10 models. They are client data builders used only by the build
  scripts.
- `refresh_data_version` / `case_version` / `*_cache` memcached key strings.
- `srp_validate_g` / `srp_validate_N`, which have no callers.
- `create_infection_serial`, an operator-side generator.
- `get_tower_item_data`, whose caller is commented out, and `get_chara_vote_item_data` (`CHARA_VOTE_EVENT` is
  false).
- `send_event_avatar_part` (`XMAS_EVENT_ON` is false).
- Error strings raised but never sent (`check_article` / `check_order` in `rare_card_lot.rb`).

## B. Findings

### B.1 (UNREACHABLE) `reset_current_default_weapon_bonus` makes the Ruby array one element longer each call; Rust keeps 8

- Ruby `entrant.rb:278`: `@default_weapon_bonus[@current_chara_card_no][0][0,7] = [0,0,0,0,0,0,0,0]`. This
  replaces 7 elements with 8, so the row grows. Ruby 2.7.8:
  `a=[1,2,3,4,5,6,7,8,"p"]; a[0,7]=[0]*8` → `[0,0,0,0,0,0,0,0,8,"p"]` (`verify.out`).
- Rust `entrant.rs:307`: `*d = [0; 8]`.
- Trigger: Phantomas (`finish_phantomas_feat`, `chara_card.rb:21120`) used when the foe has weapon status.
- Not observable. The only reader is `set_current_default_weapon_bonus` (`entrant.rb:281`), a multiple
  assignment that takes the first 8 elements, which are all 0 in both versions. `current_default_weapon_bonus`
  has no caller. Packets and DB are unaffected.

### B.2 (UNREACHABLE) Quest find time: `seconds * pow / 100` would floor in Ruby and truncate in Rust if pow < 0

- Ruby `avatar_quest_inventory.rb:112`: `Time.now.utc + QFT_SET[time]*pow/100`.
- Rust `live_avatar_quest.rs:830`: `seconds * find_pow / 100` on i64.
- Shipped part data can make `avatars.quest_find_pow` negative. Tiara power 75 (`_p114`) plus crown power 80
  (`_p112`) occupy different equip positions, so 100 − 155 = −55.
- But both sides pass `get_quest_find_pow`, which clamps to ≥ 1: Ruby `avatar.rb:1695`, Rust
  `live_avatar_quest.rs:910, 1595` `.max(1)`. So the operand is never negative.

### B.3 (no difference) Constants Rust writes out inline were checked against Ruby

`RED_PEMEGRANTE_RAND_MOVE_MESS_SET`, `ES_SHUFFLE_SET` (both Ruby classes), `RARE_CARD_RECORD_IDS` (306..344
even), `CLAMPS_CLICK_PRESENT`, `TRANSFORM_OF_FIRE_CARD_ID` 20011, the `TOWER_FLOOR_*_REWARD` keys
(71..11 by 10) and `PHASE_ATTACK/DEFENSE` all equal Ruby.

No client-reachable findings. No findings that only operator data can trigger.

## C. Residual gaps

1. **262 Ruby defs whose only literals are 0/1/-1/2 have no Rust unit by name or mention.** These are mostly
   model accessors, `initialize`, `to_s`-style helpers and controller wrappers. Their logic was reviewed in
   rounds 1–18. This sweep did not map them one by one. A `>= 0` vs `> 0` slip inside one of them would not be
   caught here.
2. **265 name-matched defs flagged only on 0/1/-1 form** were accepted automatically. 15 random samples and
   all 30 off-by-one candidates were read: no difference.
3. **Order is not compared.** The diff works on multisets, so two literal indexes swapped inside one call
   (`ret[1]` and `ret[2]` exchanged) would not be caught. Packet argument order was the subject of r10/r12 and
   I did not repeat it. I only re-checked the `duel_ctrl` handlers that carry 0 placeholders.
4. **Class-level literals are out of scope** (`regist_event` priorities, `set_schema` defaults, validations).
   r41/r16 compared them.
5. The Rust const resolution only handles `const X: T = <literal>;`. Consts built from expressions are not
   resolved, which can only cause extra flags, never hide one.
