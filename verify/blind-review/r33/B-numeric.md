# R33-B: numeric width, overflow and formatting (whole codebase)

Tree: `rb` = rust-backend 4bc915a (read only). Ruby: app/server. Checked with ruby 2.7.8, and rustc for the Rust formatting cases. Scratch scripts are in scratchpad/r33b/: `pack.txt`, `f.rs` (float formatting), `h.rs` (String#hex), `srp_t.rb` and `srpt/` (SRP run on both sides). Blindness rules were kept, and no repo file was modified.

## Ground truth (Ruby 2.7.8, run)

| expression | result |
|---|---|
| `[70000].pack('n')` | `11 70` (low 16 bits) |
| `[-1].pack('N')` | `FF FF FF FF` |
| `[2**64].pack('Q')` | `00…00`. **It does not raise in 2.7.8**: integer directives wrap, so the brief's premise is wrong. Rust never packs `Q` anyway. |
| `[2**64].pack('N')`, `[2**32+5].pack('N')` | `00000000`, `00000005` |
| `[3.7].pack('n')`, `[3.7].pack('N')`, `[-3.7].pack('N')`, `[-0.5].pack('N')` | `0003`, `00000003`, `FFFFFFFD`, `00000000` (truncation) |
| `[1e19].pack('N')` | `89E80000` (low bits of the exact Bignum) |
| `[nil].pack('N'/'c')`, `[true].pack('N')` | TypeError |
| `[Float::INFINITY].pack('N')`, `[Float::NAN].pack('c')` | FloatDomainError |
| `[300].pack('c')`, `[-129].pack('c')`, `[2.5].pack('C')` | `2C`, `7F`, `02` |
| `Integer(7.7)`, `Integer(-0.5)` (Sequel integer typecast) | 7, 0 |
| `rand(-3)` / `rand(3)` after `srand(5)` | same stream `[2,1,2]`; `rand(0)`: Float; `rand(2.7)` is `rand(2)` |
| `Float#to_s` | exponent form once decpt > 15 (`1e15` → `"1.0e+15"`, `123456789012345.6` stays fixed) or below 1e-4 (`1.0e-05`); `Infinity`, `-0.0` |
| `2.5.round`, `-2.5.round`, `-7/2`, `-7%3`, `(-3.7).to_i` | 3, -3, -4, 2, -3 |

Rust send path: `wire::Writer::int(u32)`, `char(i8)`, `byte(u8)`. All callers produce these with `as u32` / `as i8` / `as u8` from i64 (two's-complement low bits, the same as Ruby's pack), or with `f64 as i64` (truncation) first. The release build has no `overflow-checks` (Cargo.toml has no profile), so i64 overflow wraps silently.

## (A) Sites and verdicts

### A1. Server→client packet fields (pack N / c / C)

| Site (Ruby → Rust) | Values that can go out of range | Verdict |
|---|---|---|
| Generated senders, command.rb `type_send_res` → wire.rs:213-236, build.rs `rust_ty` (int=u32, char=i8) | any | same (low 32 / low 8 bits) |
| `encode_named` (duel controller of Game/Quest/Raid): `(Char, Int(i)) => i as i8`, `(Boolean, Int(i)) => i as u8`, `Nil => 0` | negative, ≥256, nil Boolean | same (`[v.to_i].pack('C')`) |
| duel_ctrl.rs:114 `i(v: i64) => v as u32`; :127 `V::F(x) => i(x as i64)` | Float HP/damage (5.5 → 5, -3.7 → FFFFFFFD) | same for finite values below 2^63; NaN/Inf/huge: **F4** |
| watch.rs:194-228 `pack_int` / `pack_bool` / `T::Char` | JSON ints/floats | same; huge/NaN: **F4** (unreachable) |
| game.rs:789-800, quest.rs:704-718, raid.rs:931-945 duel-finish `sc_*_duel_finish` (gems, base_exp, exp_bonus, pows, `tmp_gems.truncate`, `tmp_exp.truncate`) | Float products | same. The association order is kept: game `exp*pow*0.01`, quest/raid `exp*(pow*0.01)`. For example `2900*100*0.01` and `2900*(100*0.01)` both give 2900.0 here, but the order matters in general and is preserved |
| duel_ctrl.rs:1016 reward final result `total_gems.trunc`, `total_exp.trunc`, `add_point` (reward.rb:205-219 Float `@exp`) | Float | same |
| raid.rs:271/273/558 `limit_time = (limit-now)/1e6` (raid_controller.rb:421/505/521 `(limit-now).to_i`) | negative remaining time of a non-limit buff | same (both truncate toward 0) |
| lobby.rs:959 `sc_update_sale_rest_time(st as i8, rest as u32)` | ≥0 | same |
| lobby.rs:724 `sc_real_money_item_info(size as i8, …)` | >127 items | same (wraps) |
| game/quest/raid/watch `*_duel_start(deck.size, event_deck.size, …, distance)` as i8 | >127 | same (wraps) |
| array2int_dir duel_ctrl.rs:167 `ids += 1 << k` (action_card.rb:299) | ≥32 cards → low bits; ≥64 → Rust shift is masked | same for real refill sizes (≤ a few cards); unreachable otherwise |
| data.rs/raid_data.rs/raid_rank.rs ranks, points, scores, ids `as u32` | i64 | same |
| quest.rs:210 `sc_actioncard_length(count as u32)` | — | same |
| avatar info (avatar.rs:1228 `i`/`c` closures; lobby.rs:237 `u`) | gems/exp/point i64 | same |
| `slot_combine_data` `combine_param1_upper/lower` (slot_inventory.rb:816-824 Bignum `>>32`, `&mask`) → avatar.rs:126-134 i128 | strings | same (i128 saturates only beyond 2^127, unreachable) |
| Memcached TTL `[ttl].pack('N')` (Dalli 2.0.5 server.rb:166, no sanitize) with Float `ttl.to_f*3600` → cache.rs:268 `ttl as u32` from `ttl_secs() as i64` | Float, negative | same (truncation, low bits) |

### A2. Arithmetic: fixed width vs Bignum, unsigned vs negative

| Site | Verdict |
|---|---|
| Avatar `set_exp`/`set_gems` with Float (`self.exp += 7.7`, Sequel `Integer()` typecast) → live_avatar_duel.rs:27-96 `trunc(old as f64 + i)` | same. This matters: `1000 + 28.999999999999996` rounds to 1029.0, and Rust adds before truncating, as Ruby does |
| chara_card_deck.rb:516 `i + i*is_get_bp*(POW-1)` → live_avatar_duel.rs:108 | same order |
| entrant.rb:1974-1999 `update_exp`/`update_gems` (ceil / truncate / round, `dice` accumulation) → rule/duel.rs:441-479 | same (f64 `round` is half away from zero, the same as Ruby `Float#round`) |
| avatar.rb:1555 BP `16 + ((lose-win)*0.04).to_i` → live_avatar_duel.rs:161 | same (truncation of negatives) |
| quest_clear_log.rb:90 `(difficulty*VALUE[num]).to_i` → live_avatar_quest.rs:1336 | same |
| estimation_ranking.rb:119 `(r - pt*user_num/(bp-p)).to_i` (Float column) → ranking.rs:337-340 | same order and truncation |
| ranking_update create_step `(s-e)/delimit` → `div_euclid` (positive divisor) | same |
| profound.rb:244 `(max_hp/2).ceil` (Integer `/`, so the ceil does nothing) → profound.rs:629 `div_euclid` | same |
| avatar.rb:1622 `t.divmod(interval)` Float → time.rs:149 `float_divmod` (fmod + round + sign fix, as in flodivmod) | same; interval `<1 → 1` in both |
| `Time ± Float` → time.rs `float_micros_floor` | same |
| get_num_of_retries `((now-lct)/I).to_i` → live_avatar_money.rs:522 ms/(I*1000) | same (truncation; sub-millisecond differences cannot change the quotient) |
| model.rs:15 `updated_at.to_i % MODEL_CACHE_INT` → `rem_euclid` | same |
| combine bit packing: RubyInline `point_to_param64/32`, `param64/32_to_point` (NUM2INT, uint32 shifts, sign-extended `uint64_t m = int`) → combine.rs:117-145, 460-476 | same for every reachable value. NUM2INT's RangeError for p ≥ 2^31 cannot occur, because values are ≤ 255 after `-v+128` |
| land_clear `1 << land_no` Bignum → live_avatar_quest.rs:1056 `checked_shl` | same for land_no 0..62 and for negative values; ≥63 is unreachable (check_road_exist? limits it to the map's lands) |
| shop.rb:80/92 `price*amount` (client u32 amount) → live_avatar_items.rs:126-135 i64 | **F5** (operator data only) |
| Kernel#rand: `World::rand` (|n|, rand(0) → Float) and `RubyRandom::below(0)` (underflows to u64::MAX) | every `kernel_below(len)` caller (profound.rs:499, live_avatar_quest.rs:468/1601/1617, live_avatar_items.rs:917, matching.rs:1540/1550, duel_load.rs:474, scripts.rs:150) guards the empty case and draws the Float as Ruby does. **Exception: combine add_point_rnd, F3** |
| gen_target_charactor_id / gen_multipler_num (chara_card.rb:2435-2443, string `chop` and last digit) → passives.rs:118 `/10`, :1135 and feats.rs:760 `%10` | differ for negative pow (-23: Ruby digit 3, Rust -3), but the target id is then ≤0, which never equals a charactor id, so the branch never fires. UNREACHABLE, not reported |
| `%` sites (feats2.rs:221/253 `level % 2 == 1`, feats3.rs:549, passives.rs:728) | levels and pows are positive in data; `== 0` tests agree for negative values too |
| Integer `/` sites in rule/*.rs (about 60) | spot-checked: operands are Num (floor_div), guarded positive, or `div_euclid`. Feat-level detail is left to the feat rounds |
| feat.rs:397 `clamp(1,9)` (chara_card.rb:26366-26367) | same |
| watch.rs ac/table usize `saturating_sub` (`pop` on empty) and `n.max(0)` (`n.times`) | same |
| live_avatar.rs:765 notice `clear_body` u32 count | same (Ruby's loop is emulated) |
| SRP big numbers: `String#hex` (24 edge cases run against ruby_hex: sign, `0x`, `_`, whitespace, junk: all equal), `hex2array` → `pack('C*')` low byte, `%` floor via `mod_floor`, GMP powmod ≥ 0, `Array#^` | same for ASCII input; for input that is not valid UTF-8: **F1** |

### A3. Float formatting into strings

| Site | Verdict |
|---|---|
| real_money_item.rb:100 `prices << s.price` (Float column, joined into `sc_real_money_item_info`) → live_avatar_money.rs:34 `ruby_float` | **F2**: differs for 1e15 ≤ \|x\| < 1e16 and for ±Infinity |
| Duel strings, `Num` Display (num.rs:132) and duel_ctrl.rs:148 `to_s` | **F2**: differs for \|x\| ≥ 1e15, \|x\| < 1e-4, Infinity (unreachable with duel values: multiples of 0.5) |
| watch.rs:148 `float_s` | **F2** (same thresholds) |
| scripts.rs:868 backup CSV of float columns via `ruby_float` | **F2** (operator script) |
| `-0.0`, `0.30000000000000004`, `5.5`, `7.0`, `0.0001` | same (run) |
| Rare-lot percentages `.round(1)` (rare_card_lot.rb:200/239) | dead (no callers) |
| CombineWeaponCardInventory `.round(2)` / `.floor` | dead (the model is never required) |

## (B) Findings (client-reachable first)

### F1. SRP on a client key that holds non-UTF-8 bytes: Rust hashes the rawstr-encoded string, Ruby hashes the raw bytes, so the session key and the expected matcher differ (low, CONFIRMED by running both, crafted client)
- Ruby net/srp.rb:82-104 (`srp_compute_u`):
  ```ruby
  nlen =2*((@N.to_s(2).length+7)>>3)
  hashin += nzero(nlen-ahex.length)+ahex
  ```
  and :207-211 `hex2array(h)`: `h.length.times{ |i| a << h[i,2].hex if (i%2==0)}`. The client String is ASCII-8BIT (`data[p,len]`), so `length` and the 2-character windows count **bytes**. `get_matcher` (:54) concatenates `c_p_key` the same way.
- Rust services/auth.rs:275 `let (name, c_pub) = (text(&name), text(&client_pub_key));`. rawstr::encode maps each invalid byte to a 4-byte U+10FFxx character. unlight-srp/src/lib.rs:189-191 then uses `ahex.len()` (bytes of the encoded string), and lib.rs:71-89 `hex2array` splits the encoded bytes.
- Run (A=`"ab\xFF"`, B=`"1234abcd"`, v=`abcdef`, b=`123456`, scratchpad r33b/srp_t.rb and srpt):
  - Ruby: u=`fb3a093543655fe17dd87e42e07a1e423bc564b4`, S=`62ab0828…53a3`
  - Rust: u=`742f72cd94203be301604dad463121934f43fb9a`, S=`126ced88…113e`
  - Clean `"ab"` gives `8e4b1f8f…` on both.
- Effect: `auth_get_matcher` compares the client matcher with a different `m`. For the same bytes, one server logs the player in and the other answers auth_fail. On success `players.session_key` (the SHA1 of S) also differs, and so does every later XOR key. The same root cause applies to a `salt` stored with invalid bytes, because salt goes into the matcher string. That case is LIKELY and was not run.
- Only a crafted client sends non-hex bytes here. A legitimate client sends ASCII hex, which matches.

### F2. `Float#to_s` imitations switch to exponent form at 1e16 instead of Ruby's 1e15, and print Infinity/NaN wrong (low, CONFIRMED; operator data or unreachable values)
- Ruby: `1e15.to_s` = `"1.0e+15"`, `1.5e15` = `"1.5e+15"`, `1e-5` = `"1.0e-05"`, `Float::INFINITY` = `"Infinity"`.
- Rust (run with scratchpad r33b/f.rs):
  - live_avatar_money.rs:35 `ruby_float`: `f.abs() < 1e16` gives `1e15` → `"1000000000000000.0"`. Infinity → `"inf.0e+00"`, NaN → `"NaN.0e+00"`.
  - num.rs:135 `Num` Display: `1e15` → `"1000000000000000.0"`, `1e16` → `"10000000000000000"`, `1e-5` → `"0.00001"`, Infinity → `"inf"`.
  - watch.rs:148 `float_s`: `1e20` → `"100000000000000000000.0"`.
- Where it shows:
  - A `real_money_items.price` of 1e15 or more, sent in `sc_real_money_item_info`.
  - The backup CSV (scripts.rs:868).
  - Duel message strings (Num) only if a Float damage or HP reached 1e15, which cannot happen.
- Fix shape: use 1e15 as the fixed-notation upper bound (decpt ≤ 15). Num and watch also need the 1e-4 lower bound and `Infinity` / `-Infinity`.

### F3. CombineCase `add_point_rnd` with max ≤ 0: Ruby uses `Kernel#rand(|max|)` (or a Float for 0); Rust refuses the combine (low, CONFIRMED; operator data)
- Ruby combine_case.rb:302-304 `ret ={t => rand(max) + min}`, reached through `MOD_LIST[2]` (:40, :277).
  - `rand(-3)` draws exactly like `rand(3)` (run: `[2,1,2]` for both after `srand(5)`).
  - `rand(0)` returns a Float, so the parameter becomes `min + 0.x`.
- Rust db/combine.rs:1031-1034:
  ```rust
  anyhow::ensure!(max > 0, "rand(0) gives a Float");
  ret.push((t, random.rand(max, false)? + min));
  ```
  A negative max raises, the request is logged, and the combine does not happen. In Ruby it succeeds with `rand(|max|)+min`.
- Trigger: a CombineCases row with `mod_type 2` and `mod_args` like `:base_sap|1|-3`. The shipped CSVs (all locales) have none, so only operator data can trigger it.

### F4. `duel_ctrl::val` and Watch `pack_int` convert Floats with `as i64` instead of `float_to_i` (low, UNREACHABLE)
- duel_ctrl.rs:127 `V::F(x) => i(*x as i64)` and watch.rs:196 `n.as_f64().unwrap_or(0.0) as i64`.
- Ruby `pack('N')`:
  - NaN or ±Infinity → FloatDomainError. The send raises, and the rescue logs it.
  - |x| ≥ 2^63 → the low 32 bits of the exact integer (`1e19` → `89E80000`).
- Rust instead sends `00000000` for NaN, `FFFFFFFF`/`00000000` for ±Inf, and `FFFFFFFF` for 1e19.
- num.rs `float_to_i` already implements Ruby's behaviour (r18 F3 / r24). These two paths do not use it.
- No duel value can be non-finite or that large on this path: division-by-zero Floats are `to_i`'d first, and they panic like Ruby does.

### F5. Shop purchase `price * amount` wraps in i64 where Ruby uses a Bignum (low, CONFIRMED by reading; operator data)
- Ruby shop.rb:80 `(item[2]*amount) <= gems && …` and :92 `gems - a[2]*amount`.
- Rust live_avatar_items.rs:126-135 `a[i].map(|v| v * amount)` (i64). The release build has no overflow checks, so the product wraps.
- `amount` is the client's u32. With a shop price of 3_000_000_000 and amount 3_074_457_346 the product exceeds 2^63 and wraps negative:
  - `price <= gems` becomes true, and the new gems value `gems - wrapped` is larger than before.
  - Ruby refuses with ERROR_GEM_DEFICIT.
- Needs a price of about 2.15e9 or more, which shipped data does not have. Severity low (operator data), but the effect would be free gems.

## (C) Residual gaps
- `Num` `%` with Float operands uses `a - b*floor(a/b)`, while Ruby uses `fmod` plus a sign fix. They agree for multiples of 0.5, which are the only duel Floats. I did not search for values where they differ.
- `ruby_to_f` exponent saturation (achievement.rs:266-276) was not re-run against strtod for exponents beyond ±1000. It is operator data, and r18 N18-1 covers the neighbouring case.
- Integer `/` and `%` in feats (rule/feats*.rs): I spot-checked about 60 sites. A line-by-line sign audit of every feat is left to the feat rounds.
- The F1 salt variant was not run.

## Coverage stats
- Pack/format behaviours confirmed on Ruby 2.7.8: 18 pack expressions, 20 `Float#to_s` values, 24 `String#hex` cases, Kernel#rand with negative/0/Float arguments, Integer()/round/divmod.
- Sites classified: 16 packet-field groups (A1), 22 arithmetic sites or groups (A2), 9 formatting sites (A3). 47 groups in all: 100 % of the `as u32`/`as i8`/`as u16`/`as u64`/`.max(0)`/`checked_`/`saturating_`/`try_from`/`.round()`/`.ceil()`/`.trunc()` sites in unlight-server (bins excluded), plus every Ruby `.round/.ceil/.floor/.truncate/.to_f/divmod/fdiv`, float-literal arithmetic, and Float column.
- Dead code: CombineWeaponCardInventory and RareCardLot#percent/get_percent.
- Findings: 5, all low:
  - F1: client-reachable with a crafted client.
  - F2, F3, F5: operator data only.
  - F4: unreachable.
- Corrected premise: `[2**64].pack('Q')` wraps to 0 in Ruby 2.7.8; it does not raise RangeError.
