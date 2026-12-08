# Round 8: panic census, deep recursion, division by zero (closes round-7 residual gaps)

Rust is branch `rb` = 1990ea3 (the working tree is on it). Ruby is `app/server/src`.
Blindness rules followed: I did not read tests/, fixtures, tools/compare, tools/legacy, READMEs, *.md under server-rs, or commit messages. I ignored parity claims in comments.

**Build used for the measurements.** I built a release binary out of tree, with `CARGO_TARGET_DIR` in the scratchpad (`cargo build --release -p unlight-server`). It has the default release profile: overflow checks off, and the workspace has no `[profile]` section. I read frame sizes from `objdump` prologues. The repo was not modified.

Classification used below:

- **SAME**: Ruby raises at the same point too. Only the scope matters, which is round-7 F1/F2/F3.
- **DIFF**: Ruby does not raise there.
- **UNREACHABLE**: the panic or the difference cannot be triggered with the shipped code and data.

## (A) What I covered

### A1. Sites counted

Scope files: `rule/*.rs`, `duel_ctrl.rs`, `services/watch.rs` (RealDuel replay and dispatch), `services/game.rs` (tick/pump), `services/quest.rs`, `services/raid.rs`.

| file | panic! | unwrap() | expect( | unreachable! | unimplemented! |
|---|---|---|---|---|---|
| rule/ai.rs | 4 | 1 | 1 | 1 | 0 |
| rule/chara.rs | 2 | 0 | 1 | 0 | 0 |
| rule/deck.rs | 9 | 8 | 5 | 0 | 0 |
| rule/defs.rs | 2 | 19 (static JSON load) | 0 | 0 | 0 |
| rule/duel.rs | 3 | 0 | 2 | 0 | 0 |
| rule/entrant.rs | 19 | 2 | 1 | 0 | 0 |
| rule/event.rs | 3 | 6 | 0 | 1 | 0 |
| rule/feat.rs | 13 | 16 (regex / condition parsing) | 0 | 0 | 0 |
| rule/feats.rs, feats1-3.rs | 14 | 18 | 5 | 1 | 0 |
| rule/live.rs | 21 | 0 | 0 | 0 | 0 |
| rule/mod.rs | 9 | 1 | 0 | 0 | 0 |
| rule/num.rs | 4 | 0 | 0 | 0 | 0 |
| rule/override_feats.rs | 2 | 2 | 0 | 0 | 0 |
| rule/passives.rs | 1 | 0 | 0 | 1 | **1** |
| rule/reward.rs | 7 | 4 | 3 | 1 | 0 |
| rule/rng.rs, trace.rs, traps.rs | 1 | 20 | 0 | 2 | 0 |
| duel_ctrl.rs | 5 | 1 | 3 | 3 | 0 |
| services/watch.rs | 1 | 1 | 3 | 0 | 0 |
| services/game.rs | 0 | 34 (map lookups) | 0 | 0 | 0 |
| services/quest.rs | 0 | 14 | 0 | 3 | 0 |
| services/raid.rs | 0 | 9 | 2 | 2 | 0 |

Beyond those counts I also searched for:

- every `/`, `%`, `div_euclid` and `rem_euclid` (about 110 sites)
- every `rand(<variable>)` (about 100)
- every `as usize]` index and random-index pick (30)
- `Vec::remove` / `insert` / slicing (25)
- `partial_cmp().unwrap()` sorts (10)
- shifts and casts

### A2. Census by class

**C1. Ruby-mirroring raises: SAME (about 230 sites).**

What is in this class:

- Every `panic!` whose text is a Ruby exception message. Examples: "undefined method `x' for nil:NilClass", "nil can't be coerced into Integer", "no implicit conversion from nil to integer", "index N too small for array", "divided by 0", "Record not found", "RewardData[n] is nil".
- `live.rs` DB errors turned into panics (Sequel raises at the same read).
- `Num::of` and `Num::int_or` (Float#times NoMethodError).
- `V::i()` and `V::arr()` on a wrong type.

I spot-checked 40 of them against Ruby:

- the 23 `cv(..).i()` reads of chara instance variables, all compared with chara_card.rb
- jump passive, mistake passive, wit passive (the index `4 - hp`)
- thrones gate (`turn % level`)
- rampage / scratch fire `*_DAMAGE_SET[pow]`
- probe (`cards.index(sorted.shift)`)
- violetta `sbuffs.pop`
- irongate `hps_s[0][1]`
- infallible deed
- constraint `delete_at` → `|= nil`
- the reward `cancel` / `get_own_card_id` nil paths
- `chara_change` (`@chara_cards[nil]`)
- `FinishTurn` "cannot send Nil": Ruby's `pack('N')` of a nil direction raises

In each case Ruby raises at the same point. Two cases where Ruby does *not* obviously raise turned out unreachable:

- **jump passive** `owner.cards_max = nil`: `@jump_passive_pre_cards_max` is always set together with `@passives_enable[PASSIVE_JUMP]`.
- **AI `chara_feat_value << dist` twice**: Rust panics with "AI feat value pushed twice". Think step 2 never runs twice without step 1, and step 1 rebuilds the entry with no distance in both versions. UNREACHABLE.

**C2. "X#m is not ported yet" dispatch fall-through: UNREACHABLE.**

These are the fall-through arms in:

- ai.rs:161/660
- chara.rs:324/866
- deck.rs:458/588
- duel.rs:248/436
- entrant.rs:765/1282
- reward.rs:262/348
- mod.rs:328 (`dist_get`), 339/344 (predicates)

I checked mechanically against `protocol/duel_events.json`. All 3042 rules were checked:

- **Functions:** every `func` of every rule a class registers appears as a string literal in that class's dispatcher files. For CharaCardEvent those files include `feat_table.rs`'s `shape()` table.
- **Predicates:** every guard/goal predicate, resolved through its receiver (`self` / `alpha` / `beta` / `first_entrant` / `second_entrant` / `owner` / `foe` / `duel` / `entrant`), appears in the target class's predicate function.
- **Hook receivers:** every hook receiver resolves in `dist_get`.

The single miss is Entrant `add_table_action` → `add_table`. Ruby registers it (entrant.rb:574, entrant_event.rb:143) but nothing calls `add_table_action` (grep over app/server/src), so it is dead in both.

**C3. Internal-invariant panics: UNREACHABLE.**

The sites:

- `expect("no AI")` (ai.rs:106), `ai.as_ref().unwrap()` (ai.rs:150, mod.rs:324). AI events and AI receivers exist only when an AI is set.
- `expect("no DuelCtrl")` (duel_ctrl.rs:86/93).
- `cards[c].owner.unwrap()` / `expect("card without owner")` (deck.rs:484, 531-585). The card functions run only on dealt cards; Ruby `owner` nil would raise anyway.
- event.rs:180 (event_suspend of a non-active chain), 198/213 (`frames.last()`), 324/496 (`r.hook.unwrap()` for hook kinds), 553.
- `entrant.rs:63` `CurNo::new` (the only callers pass validated indexes: entrant.rs:980 after `ruby_index`, feats3.rs:2553 from `0..len`).
- raid.rs:611/617 (`"raid state"`, put back in `run()` even on unwind).
- quest.rs:221/224/579/716/850/860/870 (`world` / `avatar` presence checked by the caller; `pump` reaches `duel_finish_handler` only with `world` set).
- watch.rs:1011/1593/1609 (`expect("viewer")`). `duel_update` returns early when the viewer is gone, and the batch loop breaks when a command removes it.
- watch.rs:214 `enc` "no command" (literal names only).
- duel_ctrl.rs:129/177/179/1404 (value shapes produced by the engine itself).
- reward.rs:508 "select_genre found no genre". This needs the odds sum to be 0, but at most 2 genres are excluded and GENRE_ODDS / GENRE_ODDS_QUEST each have 7 non-zero genres.

**C4. Random index on a possibly empty list.**

Ruby's `a[rand(a.size)]` on `[]` is `a[0.37]`, which is nil and does not raise. Rust `rand(0)` returns 0, and `a[0]` panics. So every unguarded pick would be a DIFF. I checked all 17 picks:

- **Guarded by an `is_empty` check:** feats.rs:526 (attribute_party_damage returns on empty, same as Ruby :781); feats3.rs:481, 1253, 1325, 1742, 2432, 3344; traps.rs:225.
- **Never empty:** feats3.rs:310 (min-index selection, ≥1 element); feats3.rs:1726 ona_ball (distance is 1..3); feats3.rs:2157 (constant list); feats2.rs:1579 (constant list); reward.rs:628 (constant list); duel.rs:142/151 (fillers).
- **Out-of-bounds use is guarded:** reward.rs:176/579/661/679 use `.get()` or `pl_cc` → `expect` (Ruby: `@pl_cc` nil → NoMethodError, so SAME).
- **Both raise:** feats3.rs:2529 constraint `list.remove(r)`. Ruby `delete_at` gives nil, then `bits |= nil` raises, so SAME.

Result: no DIFF.

**C5. `Vec::remove` / `insert` / slicing:**

- deck.rs:454 joker insert: the computed `pos` is always in `0..=len`, including the `len < rand(6)` and empty-deck cases.
- duel_ctrl.rs:1041/1044 `t[..4]`, `t[4..]`: `tables` returns a fixed-size vector.
- The rest remove a found position.

Result: no DIFF.

**C6. `partial_cmp(..).unwrap()` sorts** (feats.rs:547, feats1.rs:67, feats2.rs:585/703/1236/1263/1432, feats3.rs:240/3907): these panic only on a NaN hit point. Ruby `<=>` with NaN gives nil, and `sort` then raises ArgumentError, so it is SAME. Hit points cannot become NaN anyway (see C8). UNREACHABLE.

**C7. Integer overflow (release builds wrap; Ruby promotes to Bignum).**

Candidates:

- `1 << k` in `array2int_dir` (k is the size of the chance-card list, which is small)
- damage multipliers (`*7`, `*5`, `mul_pow_digit`)
- `tmp_damage * rand(p)`
- experience and gem products
- RealDuel `hps -= d`

None can approach 2^63 with game values. UNREACHABLE.

`as u32` / `as i8` packing matches Ruby `pack('N')` / `pack('c')` wrap-around, so it is SAME.

**C8. Division / modulo**: see section (D).

**C9. `unimplemented!`** at passives.rs:82 (`transform_of_fire` when the creator card is not the second entrant's first card). This is a **DIFF** in kind: Ruby runs a garbled but non-raising `init_chara_card`. It is **UNREACHABLE** with shipped data:

- PASSIVE_CREATOR (no 7, PassiveSkill id 7) is on chara cards 20020 and 20011 only (PassiveSkillInventories.csv).
- These are monster cards, used only by CPU deck 10061 (CpuCardDatas.csv). That deck has a single card.
- A CPU deck is always the second entrant (beta) in Quest, Raid and Game CPU rooms.

### A3. Timer / tick reachability

Every site in rule/ and duel_ctrl.rs is reachable from a timer, by these routes:

- Game `ticks::spawn` → `tick` → `duel_update_rescued` / `ai_update_rescued` (caught) → `pump` (**not** caught: round-7 F1)
- Quest / Raid `spawn_conn` → `Control` under `rescued` (round-7 F2)
- reward steps from `pump` / `duel_finish_handler`

Watch replay (`all_duel_update` → `duel_update` → `dispatch` / `RealDuel::apply`) contains **no panic site that can fire**:

- every malformed-value path returns `Err(nil_method(..))` / `bail!`
- the only `expect`s are the viewer lookups in C3
- `RealDuel::new` indexes `stage_deck[0]` only when the stage index misses, and `STAGE_DECK` is non-empty

So the round-7 residual "RealDuel may panic and kill the Watch timer" is **closed: no**. Errors in it take the F6 route, which is already reported.

## (B) Findings

No new reachable DIFF panic site was found. The engine port deliberately turns each Ruby raise into a panic carrying the same message, and the cases where Ruby does not raise are handled (`ruby_index`, `rget`, `.get()`, `is_empty` guards, `rand(0)` special case).

The differences found are structural or data-dependent. All are UNREACHABLE with shipped code and data, and are listed so that the residual-gap list is closed.

### P1. Stack exhaustion: Rust aborts the whole process with no teardown, at roughly one third of Ruby's nesting depth (LOW; CONFIRMED mechanism, UNREACHABLE with the paths found)

**Ruby.** `SystemStackError` is a direct subclass of `Exception`, not of `StandardError`. Every `rescue => e` misses it: do_command (ulserver.rb:91), every `EM::PeriodicTimer` block, unbind. So it leaves `EM.run`, and the process exits. On the way, the reactor teardown runs every connection's `unbind`, which is the `logout` / DB clean-up that round 7 modelled with `reactor_crash`.

**Measured Ruby depth** (Ruby 2.7.8, `ulimit -s` 8192):
- I ran a minimal model of one event level: a generated event method with 6 locals → `@hooks.each { m.call }` → a feat method → the next event.
- It exhausted at **2114 levels** (scratchpad/rdepth.rb).
- The real generated methods have more locals and a longer body, so the real limit is somewhat lower, about 1500-2000 levels.

**Rust.**
- The engine runs on tokio worker threads: `#[tokio::main]` (main.rs:67) uses the default 2 MiB worker stack, with no `thread_stack_size` call anywhere, and `block_in_place` keeps the same thread.
- Release-build frame sizes from objdump: `World::ev` 1208 B, `call_func` 376, `send_all_hook` 312, `chara_func` 312, `feat_func` 296, `passives_fn` 360, `feats_3` 792, `feats_2` 504, `ent_func` 552, `duel_func` 408, `event_finish` 128, `duel_ctrl::on_side_event` 1704.
- One event level (ev → send_all_hook → call_func → chara_func → feat_func → feats_N → ev) is therefore about 3.0-3.5 KB with saved registers.
- That gives about **600-700 levels** before overflow.
- An overflow prints "thread ... has overflowed its stack" and SIGABRTs the **whole process**. Because it is not a panic, `catch_unwind`, `rescued` and `reactor_crash` never run. As a result:
  - no unbind runs
  - nothing queued is flushed
  - no logout DB writes happen (Ruby's teardown does them)
  - every service sharing the process dies at once

**Reachability.**
- **Re-entering event hooks:** I found no unbounded recursion.
- **Act-resume nesting:** event.rs:192-203 re-enters the parent from `event_finish` while it is being resumed. This is the same in Ruby (event.rb:422-478), where depth grows by about 2 frames per completed act within one update. Every phase with a `Dur::Sec` goal suspends at least once per update (its timer is set during that update, so `now - t > n` is false), which bounds the depth to one turn's acts, about 20 × 2 levels.
- **chara_change chains:** bounded by 3 cards per side.
- **Self-recursive Ruby defs:** I scanned all of rule/**/*.rb and chara_card.rb.
  - `attribute_damage` CONSTANT → REFLECTION recurses at most once (chara_card.rb:686).
  - `use_feat` → `use_feat(COFFIN_ID)` recurses once (chara_card.rb:25788).
- **AI think:** iterative (ai.rb has no recursion).
- **Reward / high-low:** iterative.
- **Worst-case normal duel:** estimated at about 60-100 event levels, well under both limits.

Rust reproduces Ruby's call structure one-to-one, so any unbounded mutual recursion would crash both. The observable difference is limited to:
- the window between about 650 and about 1500-2000 levels, where Ruby survives and Rust aborts
- the missing teardown

**Concrete trigger:** none found. If one is ever added (for example two counter passives that reflect each other's `damaged_event` with no flag), Ruby logs nothing and exits after the unbinds. Rust aborts the process (Game, Quest or Raid: all duels on it) without any unbind, leaving players marked logged-in and decks / AP not cleaned up until the next login's push-out.

### P2. `rand(0)` returns Integer 0; Ruby `Kernel#rand(0)` returns a Float in [0,1) (LOW; DIFF in kind, UNREACHABLE with shipped data)

**Rust** mod.rs:361-369:
```rust
if n == 0 { self.rng.float(); return 0; }
```
RNG consumption is the same: `rand(0)` draws one float in both. Used as an index (`a[rand(0)]`), the result is the same, because Ruby truncates the Float index to 0.

Used in **arithmetic**, Ruby would turn the value into a Float:
- feats1.rs:1365 SCOLOR_ATTACK `tmp_damage += tmp_damage * rand(p)` (chara_card.rb counterpart uses `rand(Feat.pow(...))`)
- feats1.rs:1861 CASABLANCA `rand(p) + 1`
- feats3.rs:3767/3769 CARP_QUAKE `rand(p) + 1` → `special_deal(foe, 1.37)`
- feats3.rs:4196 DIRECTIONAL_BEAM `tmp * rand(pow)`

**Not reachable:** in Feats.csv these feats only have pows 2/3/4, 1/2, 2/3/4 and 4. The 123 Feat rows with pow 0 (FEAT_ABYSS, COUNTER_GUARD, KARMIC_RING, ...) feed none of the `rand(var)` arithmetic sites. A table scan found no `let p = feat_pow(..X)` followed by `rand(p)` or `/ p` for any pow-0 feat. Other `rand(var)` callers:
- `rand(len)` / `rand(count)` are used as indexes or guarded
- passives.rs:1073 awcs `rand(11 - stack)`: stack resets before it passes 8, so the argument is ≥ 3
- feats3.rs:993 `rand(cnt + 1)` with cnt ≥ 1

**Watch for this:** a Feat row with pow 0 for any of the four feats above. Ruby's damage then becomes a Float (it prints "5.5" in packets and multiplies on), while Rust keeps the Integer.

### P3. Non-finite Float to Integer saturates in Rust; Ruby raises FloatDomainError (LOW; DIFF in kind, UNREACHABLE)

- **feats1.rs:1051-1052** (FEAT_HELL and FEAT_DOOMSDAY):
  ```rust
  let d = sum as f64 / p as f64; let d = if p < 5 { d.ceil() as i64 } else { d as i64 };
  ```
  Ruby (chara_card.rb:7922-7923): `(...)/Feat.pow(...).to_f` then `.ceil` / `.to_i`. With pow 0, Ruby gets Infinity or NaN, and `.ceil` / `.to_i` raise FloatDomainError. Rust gives `i64::MAX` or 0, and the damage goes through.
- **`Num::to_i`** (num.rs:63) on a Float Infinity: Ruby `Float / 0` (Integer zero) is Infinity with **no** raise, then `.to_i` raises. In Rust `bin()` takes the float path to `inf`, and `to_i` saturates. This would need a Float numerator divided by a zero divisor. The variable divisors are all feat pows or list sizes ≥ 1: feats2.rs:636 DESPAIR_SHOUT / DARKNESS_SONG (pows 1/2, 2), feats3.rs:1343 SCHNEEPART, 1767/1769 BALANCE_LIFE (hps+1), 2394 PHANTOM_BARRETT (non-empty hps), 2212 AVENGERS (5/10), feats2.rs:1954 (2/3).

Not reachable: HELL pows 4/5 and DOOMSDAY pows 3/6/15/16 in Feats.csv.

### P4. `unimplemented!` in `transform_of_fire`: see C9 (UNREACHABLE).

### P5. Integer overflow: see C7 (UNREACHABLE).

## (C) Section 3 detail: every division / modulo in scope with a non-constant divisor

Integer arithmetic in `Num` (num.rs:37-48, 179-197) follows Ruby:
- Integer `/` and `%` floor
- a zero divisor panics "divided by 0", where Ruby raises ZeroDivisionError: SAME
- a Float operand gives the IEEE result (Infinity / NaN), as in Ruby: SAME

Plain `i64` operators truncate. That is only safe when both operands are non-negative, which I checked for each site.

| Site | Expression | Divisor source (shipped values) | Ruby | Class |
|---|---|---|---|---|
| feats.rs:126 | `turn % pow(ASIA)` (i64) | pows 3/5/9 | `%` | SAME (raises at 0), operands ≥ 0 |
| feats1.rs:1051 | `sum as f64 / p as f64` | HELL 4/5, DOOMSDAY 3/6/15/16 | `/ pow.to_f` | P3 (UNREACHABLE) |
| feats2.rs:636 | `tmp_power / p` (Num) | DESPAIR_SHOUT 1/2, DARKNESS_SONG 2 | same | SAME |
| feats2.rs:1954, feats3.rs:2212 | `tmp_power / div` (Num) | literals 2/3, 5/10 | same | SAME |
| feats3.rs:549 | `turn % foe.level` (i64) | CharaCard level. Only the 34 item cards 10001-10109 have level 0, and they never enter a duel | `turn % level` raises | SAME |
| feats3.rs:777 | `td % d` (Num) | FEAT2 pows 2/3, or 2/3 | same | SAME |
| feats3.rs:1333 | `total / pow(SCHNEEPART)` (i64) | pows 2/3; total ≥ 0 | same | SAME |
| feats3.rs:1343 | `tmp_damage / Feat[297].pow` (Num) | feat **id** 297 used as an id (Ruby quirk kept) | same | SAME |
| feats3.rs:1767/1769 | `td / n`, `td % n` (Num) | hps+1 ≥ 2 | same | SAME |
| feats3.rs:2394 | `(td + n - 1) / n` (Num) | non-empty hps | same | SAME |
| feats3.rs:3132 | `dmg.div_euclid(pow(WEAVE_WORLD))` | pows 3/4 (euclid = floor for a positive divisor) | `/` | SAME |
| passives.rs:588 | `h * 2 / h * 100` (Num, mistake) | current hp. 0 is possible only when dead, where Ruby (chara_card.rb:1427) raises the same way | same | SAME |
| passives.rs:728/736 | `turn % pow(OCEAN)` | PassiveSkill no 23 not in the pow-0 list | same | SAME |
| passives.rs:118, 1135 | `pow / 10`, `pow % 10` | literal | same | SAME |
| raid.rs:258, 543 | `(limit - now) / 1_000_000` | literal; truncates like Ruby `(Time - Time).to_i` | same | SAME |
| quest.rs:401 | `f.div_euclid(5)` | literal | floor | SAME |
| live_avatar_quest.rs:784 | `seconds * find_pow / 100` | literal; operands ≥ 0 (`get_quest_find_pow` ≥ 1) | same | SAME |
| duel_ctrl.rs:896-897 | `id % ALL.len()` | constant table | n/a (Rust only) | n/a |

All remaining `/` and `%` in scope have positive literal divisors (`/ 2`, `/ 3`, `/ 4`, `/ 10`, `% 2`, `% 3`, `% 4`, `% 5`). Where the numerator can be a Float or negative they go through `Num` or `div_euclid` / `rem_euclid`. Ruby's reward.rb has no division at all.

Feat pow 0 is common in the data: 123 rows across 58 feat numbers. I cross-checked every one of those numbers against every divisor and `rand` argument site in rule/ with a table scan; none of them is used as a divisor.

## (D) Residual gaps

- Section C1 was spot-checked: 40 of about 230 Ruby-message panics were compared line by line with Ruby. The rest were classified by message pattern. A wrong Ruby claim inside one of them (a Rust raise where Ruby actually returns nil) would be a DIFF this census did not individually verify.
- feat.rs condition parsing (`parse().unwrap()`, "feat condition term/fn"): this runs on master data when feats load (duel set-up, from a command, not a timer). I did not re-validate every Feats.csv condition string against the Rust parser; round 3/5 covered the interpreters.
- The stack-depth figures are estimates: objdump prologue sizes plus a simplified Ruby model. I did not run a real duel to exhaustion in either implementation.
- I did not enumerate all 2839 CharaCardEvent hook bodies for mutual `damaged_event` reflection, so P1's "no unbounded recursion" rests on the structural argument plus the sampled paths.

## Counts

- Panic-class sites reviewed: about 400 explicit sites (table A1), plus about 110 divisions, about 100 `rand(var)`, 30 casted indexes, 25 remove/insert/slice sites and 10 NaN sorts.
- **New reachable DIFF: 0.**
- New DIFF in kind, all UNREACHABLE with shipped data: 5:
  - P1: stack exhaustion threshold and abort without teardown
  - P2: `rand(0)` gives an Integer, not a Float
  - P3: non-finite `to_i` saturates
  - P4: `transform_of_fire` `unimplemented!`
  - P5: i64 wrap
- Round-7 residual gaps closed:
  - Watch `RealDuel` / `dispatch` has no reachable panic, so F1-style death of the Watch timer cannot happen.
  - Deep recursion (P1) assessed.
  - The panic census of the tick / replay paths is done.
