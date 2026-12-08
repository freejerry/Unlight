# Round 41 / B: random draws (Kernel#rand, sample, shuffle, sort_by{rand}, SecureRandom, srand)

Ruby 2.7.8 was run for every library claim. Harnesses are in
`/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r41b/`:

- `probe.rb`: edge cases of Kernel#rand, Random.rand, sample and shuffle.
- `h2.rs`: a copy of `rule/rng.rs` (lines 1-162) with a main that replays the same cases.
- `ops.rb` / `fz.rs`: a differential fuzz. `ops.rb` writes 3000 ops to `ops.txt`, runs them under `srand(424242)` and writes `rb_out.txt`. `fz.rs` (the `RubyRandom` struct from `rng.rs` plus `World::rand` copied from `rule/mod.rs:362`) replays them into `rs_out.txt`.
  - Op kinds: `rand(n)`, `shuffle`, `sample`, `rand` (Float) and `sort_by{rand}`.
  - Values of n: 0..2, 1..100, 2^32±2, 1..2^40 and -1..-50. Arrays have 0..30 elements.
  - Result: **byte-identical** across 2932 output lines. That includes 27 `rand(0)` Float draws and 41 `[].sample` nil results.
- `sortby.rb`: shows that Ruby 2.7 `sort_by` keeps equal keys in their original order (2000 random cases), so `sort_by{..}.first` is the same as Rust's `min_by_key`.

## Library and algorithm facts (confirmed with Ruby 2.7.8)

| Ruby expression | Ruby 2.7.8 result | Rust (rng.rs / World::rand) | Verdict |
|---|---|---|---|
| `rand(n)` n>0 | `limited_rand(n-1)`, mask-and-retry over 32-bit words | `below(n)` -> `limited(n-1)`, same loop | same (fuzz identical, incl. 2^32±2 and 2^40) |
| `rand(1)` | 0, **no draw** (`srand(1); rand(1); rand(100)` = 37 = `srand(1); rand(100)`) | `limited(0)` returns 0 without a draw | same |
| `rand(0)` | Float in [0,1), 2 draws | `World::rand(0)`: `rng.float()` then returns **Integer 0**; `kernel_float()` at the explicit sites | same draws; the result type differs (see F2) |
| `rand(-3)` | same as `rand(3)` (srand 12345 -> 1) | `below(n.unsigned_abs())` | same |
| `rand(-1)` | 0, no draw | `below(1)` | same |
| `rand(1.5)` (Kernel) | `to_int` -> `rand(1)` = 0, no draw | no Float argument at any site | n/a |
| `rand(0.5)`, `rand(-0.5)`, `rand(nil)` | Float (2 draws) | no such argument at any site | n/a |
| `Random.rand(0)` / `Random.rand(-3)` | ArgumentError | not used in app | n/a |
| `Random.rand(1.5)` | Float in [0,1.5) | not used in app | n/a |
| `rand(1..0)` | nil | no Range argument at any app site | n/a |
| `[].sample` | nil, no draw | `sample` returns None, no draw | same |
| `[x].sample` | x, no draw (len<2 takes index 0) | `below(1)`, no draw | same |
| `[1,2,3].sample(5)` | `[2,1,3]` (permutation) | no `sample(n)` in the app | n/a |
| `a.shuffle` / `shuffle!` | `while i: j=RAND_UPTO(i--); swap(i,j)`; len-1 draws (the last is limited(0)) | `shuffle`: same loop | same (fuzz identical) |
| `a.sort_by{rand}` | n Float draws in element order, stable ascending sort | `sort_by_rand` (feats1.rs:65): same | same |
| `rand * pow` | `genrand_real` (2 words, 53-bit) | `float()` | same (`[rand,rand]` under srand 7 identical) |
| `srand(seed)` | `init_genrand` for a 1-word key, `init_by_array` for 2 or more | `RubyRandom::new` | same (seed 123456789012345678 -> `rand(1000)` = 270 both) |

## (A) Every site, with verdict

### Non-feat Ruby sites (Kernel stream)

| Ruby site | Rust | Draws on each path | Verdict |
|---|---|---|---|
| player.rb:126 `ai[rand(ai.size)]` (get_cpu_player, cache miss) | db/duel_load.rs:478; scripts.rs:150 | ai.size>1: 1 draw; size 1: 0; empty: 0 (create path) | same |
| player.rb:206 `rand(RANDOM_SALE_PROBABILITY)` (14) | db/player.rs:582 | 1 draw under the same guard | same |
| reissue_request.rb:80 `rand(1024)` | not found | — | dead: `ReissueRequest::get_uniq_str` has no caller in src/ |
| event_card.rb:118 filler `rand(@@filler_cards.size)` | rule/duel.rs:142/151 `w.rand(fillers.len())` | one per filler slot, side 1 then side 2; the list is never empty (EventCard[1] fallback) | same |
| avatar.rb:2336 `rand(5)*10+1` | db/achievement.rs:2318 | 1 | same |
| avatar.rb:2346 `LOGIN_BONUS_ITEM.sample` | services/lobby.rs:382 | 1 (0 if the list has 1 element); `UNLIGHT_LOGIN_BONUS_INDEX` test aid skips it | same |
| avatar.rb:2927 `now_area_map_list.sample+1` | db/live_avatar_quest.rs:1622 | 1; a nil list raises in both | same |
| dialogue_weight.rb:136 `rand(len)` + `rindex` | db/dialogue.rs:104 `w.rand(len)` | len 0 -> Float r: Ruby `ids[weights.rindex{<=r}]` = nil; Rust float draw, idx = last -> None. Negative weights: |len| | same |
| quest_map.rb:92 `q[rand(q.count)] if q` | live_avatar_quest.rs:463-468 | empty q -> Float draw, nil -> id 1 | same |
| quest_map.rb:104 boss `rand(q.count) if q.size>0` | live_avatar_quest.rs:1638 | empty -> no draw | same |
| quest_map.rb:123 `rand(MAP_REALITY_NUM)` | live_avatar_quest.rs:415; nil-timer path draws then raises (921) | 1 | same |
| chara_card_slot_inventory.rb:907 over_check `rand(l.size)` | db/combine.rs:603 | the list is never empty (refilled) | same |
| profound_inventory.rb:280 `rand(20)-10` | db/profound.rs:1285 through a closure (`World::rand` or `kernel_below`) | 1 when s>0 | same |
| combine_case.rb:178 `rand(prob)` (prob>=100) | combine.rs:1124 | 1 | same |
| combine_case.rb:303 `rand(max)+min` | combine.rs:1035 | max<0 -> `|max|`; **max==0: known r36 R2** (Rust fails, Ruby Float) | known, not re-reported |
| combine_case.rb:311 shift `rand(l.size)` | combine.rs:1020 | l has 3-4 elements; n<=0 gives 0 draws in both | same |
| profound.rb:74 hash `rand(1024)` | db/profound.rs:443 | 1, after the data pick and before map_id/pos_idx | same |
| profound.rb:80/102 `q[rand(q.count)] if q` | profound.rs:497-502 | empty -> Float draw, nil | same |
| profound.rb:87-88/109-110 map_id, pos_idx | profound.rs:504-505 | order: data pick, hash, map_id, pos_idx | same |
| profound.rb:154 get_realty | via live_avatar_quest::get_realty | 1 | same |
| rare_card_lot.rb:146 `rand(LOT_REALITY_NUM)` | live_avatar_items.rs:893 | 1 | same |
| rare_card_lot.rb:178 `q[rand(q.count)] if q` | live_avatar_items.rs:924-937 | empty -> Float draw | same |
| action_card.rb:525 curse `foe.cards.shuffle` | rule/deck.rs:551 | len-1 | same (see C: negative `v`) |
| match.rb:19 `rand(1024)` room id | services/matching.rs:751 | 1 | same |
| srp.rb:66 `rand(1000)` in rand_hex | **unlight-srp/src/lib.rs:189 `thread_rng().gen_range(0..1000)`** | Ruby: 1 Kernel draw; Rust: none from the Kernel twin | **F1** |
| srp.rb:253 miller_rabin `rand(n-2)` (Bignum) | not found | — | dead: `prime?` and `srp_validate_N` are never called |
| ulserver.rb:162 `rand(10000)` nego sign | session.rs:174 | 1 | same |
| matching.rb:95 `RADDER_CPU_POP_ENABLE && rand(90)` | timer not ported | ENABLE=false short-circuits: 0 draws | same |
| match_controller.rb:101 `MATCHING_TIME_LIMIT[rand(61)]` | matching.rs:1037 `60+kernel_below(61)` | 1 | same |
| match_controller.rb:294 `rand(RADDER_CPU_CREATE_RAND)` (=1) | matching.rs:1492 (comment, no call) | rand(1): 0 draws | same |
| match_controller.rb:357 `rand(STAGE_GATE)` (14) | matching.rs:1299 | 1, after the `@player.id` raise check | same |
| match_controller.rb:521 `room_ids[rand(size)]` | matching.rs:1568-1572 | empty -> Float draw | same |
| match_controller.rb:527 `rs.all[rand(rs.count)]` | matching.rs:1581-1586 | empty -> Float draw | same |
| lobby_controller.rb:550 `rand(EVENT_201412_RATE)` loop | live_avatar_money.rs:527 | up to num draws, stops at the first 0 | same |
| entrant.rb:2004 `rand * pow` x num | rule/duel.rs:444 | num Floats | same |
| deck.rb:20 `@cards.clone.shuffle!` (Deck and EventDeck through super) | deck.rs:242, 286 | main deck, then event deck 1, then 2 (multi_duel.rb:86,96 vs duel.rs:160,170) | same |
| deck.rb:29 deck_init `shuffle!` | deck.rs:377 | — | same |
| deck.rb:63 draw_grave `card_list.shuffle.last` | feats3.rs:130 | one shuffle per card drawn | same |
| deck.rb:84 draw_low `shuffle.select` | deck.rs:418 | — | same |
| deck.rb:181 joker `rand(6)` | deck.rs:454 | — | same |
| multi_duel.rb:379 `rand(2)==1` initiative | duel.rs:339 | tie only | same |
| multi_duel.rb:452 `rand(6)` per bp | duel.rs:386 | — | same |
| reward.rb:28-29 `rand(pl.size)`, `rand(foe.size)` | rule/reward.rs:176-177 | 2 | same |
| reward.rb:363/369 dice | reward.rs:289/315 | 2 each | same |
| reward.rb:396 update_chara_card | reward.rs:577 | 1 | same |
| reward.rb:413 select_genre `rand(num)` | reward.rs:495 | 1 per (re)select | same |
| reward.rb:547/568 `rand(5)*10+1` | reward.rs:624/637 | — | same |
| reward.rb:594 `cards.all[rand(cards.count)]` | reward.rs:661/679 | empty -> Float draw -> 1 | same |
| reward.rb:605 `HIGH_LOW_RARE_ITEMS[rand(6)]` | reward.rs:628 | — | same |
| ai.rb:27 `get_cpu_deck(rand(4))` | quest.rs:320, live_avatar_profound.rs:428 | 1 (also drawn when there is no duel, as in Ruby) | same |
| script/update_const_keys.rb:17 | scripts.rs:255 | 96 draws | same |
| chara_card.rb `sort_by{rand}` x4 (937, 6098, 17742, 18523) | feats1.rs:538, feats3.rs:1130, 1406, passives.rs:293 | n Floats | same |
| daemons-1.4.1 `srand` after daemonize | none | reseeds randomly | not observable |
| Sequel / Dalli / EventMachine | — | no Kernel draws on the server paths (em resolver only) | n/a |
| SecureRandom / Random.rand / srand in app/server/src | none | — | n/a |

### Feat bodies with unusual arguments (chara_card.rb)

| Ruby site | Rust | Edge | Verdict |
|---|---|---|---|
| 793 `idxs[rand(idxs.size)]` | feats.rs:526 | guarded by `return if idxs.size==0`; the delete-and-break loop matches | same |
| 2308 `rand(11-@awcs_stack)` | passives.rs:1073 | stack <= 8 (rand(3)<3 always resets), so the argument is never <= 0 | same |
| 2836/2842 puppet master | passives.rs:1279/1287 | guarded | same |
| 5309, 5473, 9399, 9875, 14766/14771 steal | feats1/feats2 | guarded `if size>0` | same |
| 8996 `tmp*rand(pow SCOLOR)` | feats1.rs:1365 | pow 0 -> Float in Ruby | F2 (data-only) |
| 25159 `tmp*rand(pow DIRECTIONAL_BEAM)` | feats3.rs:4198 | same | F2 (data-only) |
| 10603 `rand(pow CASABLANCA)+1` | feats1.rs:1861 | same | F2 (data-only) |
| 24141/24143 `rand(pow CARP_QUAKE)+1` | feats3.rs:3769/3771 | same | F2 (data-only) |
| 9691 hell fire `hps[rand(hps.size)]` | feats1.rs:1568-1569 | empty -> Float draw, nil target | same |
| 10436 reppu `ret[rand(ret.size)]` | feats1.rs:1807-1808 | empty -> Float draw, nil | same |
| 13436 `rand(effects.size)` (13) | feats2.rs:1029 | constant | same |
| 16406 burning tail `selected[rand(..)]` | feats3.rs:310 | never empty (min indexes of a non-empty list) | same |
| 17440-17443 grace cocktail `rand(max+1)` | feats3.rs:993-996 | max>=1 | same |
| 19299 `movability[rand(2)]` | feats3.rs:1726 | — | same |
| 20551 `target_type[rand]` after `return if size==0` | feats3.rs:2432 | — | same |
| 20786 `c_list.delete_at(rand(len))` | feats3.rs:2527 | c_num <= 3 < len | same |
| 21177 risable, 21971 st_list, 20005 TORTO | feats3.rs:481, 2971, 2157 | guarded or constant | same |
| 21785/21788 `rand(feat_inventories.size)` | feats3.rs:2929/2933 | empty only with chara data that has no feats | same draws (data-only) |
| 22714/22776 `*_DAMAGE_SET[pow].sample` | feats3.rs:3279/3316 | pow outside -3..2 -> nil.sample raises; Rust panics | same |
| 22819 `(1..t).to_a.sample if t>0` | feats3.rs:3336 | — | same |
| 22881 `(pow..def).to_a.sample` empty -> nil | feats3.rs:3366 | nil + 3 raise / message then raise | same |
| 25735 `[-1,1].shuffle.pop` | traps (shuffle) | 1 draw | same |
| 25759 `types[rand(types.size)]` after `return 0 if size==0` | traps.rs:225 | — | same |

Note on `Feat.pow` values (ja/Feats.csv, the only Feats.csv shipped): SCOLOR_ATTACK (98) 2/3/4; DIRECTIONAL_BEAM (440) 4/4/4; CASABLANCA (134) 1/1/2/1/1/2; CARP_QUAKE (416) 2/3/4; RAMPAGE (386) 0/1/2; SCRATCH_FIRE (387) 0/1/2; THIRD_STEP (389) 2/2/4. These were read with `pows.rb` and the Ruby constant list (chara_card.rb:459-545).

## (B) Findings

### Client-reachable

None. Every client-reachable Kernel draw has the same distribution, draw count and order in Rust. The fuzz shows the generator itself is bit-identical.

### F1 (low, CONFIRMED; no observable difference in production): SRP `rand_hex` draws from `rand::thread_rng`, not from the Kernel twin
- Ruby app/server/src/net/srp.rb:63-69:
  ```ruby
  a << Time.now.to_s
  a << rand(1000).to_s
  ```
- Rust server-rs/crates/unlight-srp/src/lib.rs:189:
  ```rust
  let r: u32 = rand::Rng::gen_range(&mut rand::thread_rng(), 0..1000);
  ```
- Distribution: uniform 0..999 on both sides.
- Difference: Ruby consumes one draw (one 32-bit word, `limited_rand(999)` with mask 1023 and retries) from the auth process's Kernel generator at each `cs_auth_login` / `cs_auth_register` (authserver.rb:61, 125). Rust's process generator (`rule::rng::KERNEL`) is not advanced. The SHA1 input `"#{Time.now}#{r}takuramakuran"` therefore comes from a different stream.
- Trigger: only a seeded stream could show it (for example `UNLIGHT_KERNEL_SRAND=N` against Ruby's `srand(N)`). Then the server secret `b` (and B, the session key) differs between the two at the same second. With normal random seeding nothing can be observed. The auth process has no other Kernel consumer, so later draws are not shifted.
- This is the only place where Rust uses a different RNG than Kernel where Ruby uses Kernel.

### F2 (operator data only; UNREACHABLE with shipped data): `World::rand(0)` returns Integer 0 where Ruby's `rand(0)` returns a Float that feeds arithmetic
- Rust rule/mod.rs:362-369:
  ```rust
  if n == 0 { self.rng.float(); return 0; }
  ```
  The draw count is right, but the value is the integer 0.
- Ruby chara_card.rb:8996 `duel.tmp_damage += duel.tmp_damage * rand(Feat.pow(@feats[FEAT_SCOLOR_ATTACK]))` (also 25159 directional beam, 10603 `rand(pow)+1` casablanca, 24141 carp quake).
- Rust feats1.rs:1365, feats3.rs:4198, feats1.rs:1861, feats3.rs:3769.
- Ruby check: `srand(1); d=5; d += d*rand(0)` gives `7.08511002351287`. Rust gives 5 after the same 2 draws. For the `+1` sites, Ruby gives a Float movement or damage of 1.x, Rust gives 1.
- Trigger: a Feats row with pow 0 for feat_no 98, 440, 134 or 416. Shipped pows are all >= 1 (see the table above), so this cannot happen with shipped data.
- Every other `rand(x.size)` site where x can be empty uses the Float only as an index (nil in both), and Rust handles that.

### Known, unchanged (not re-reported)
- r36 R2: combine `add_point_rnd` with max == 0 makes Rust fail the whole combine (`anyhow::ensure!(max != 0, ...)`, combine.rs:1034). Ruby's `rand(0)` returns a Float and the combine goes ahead with a Float parameter. Still present, operator data only.

## (C) Residual gaps and notes

1. **Test aids that swap or reseed the generator**, all behind environment variables and inactive by default:
   - `UNLIGHT_DUEL_SEED` and `UNLIGHT_WATCH_SEED`. Note: with these set, `World::rand` also serves dialogue_weight and raid score draws, which are Kernel in Ruby.
   - `UNLIGHT_KERNEL_SRAND`.
   - `UNLIGHT_COMBINE_SRAND`.
   - `UNLIGHT_WEAPON_SYNTHESIS_PLAYER` and `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER` (`Random.new(3)` or a fixed roll).
   - `UNLIGHT_HALLS_MUTATION_PLAYER` (fixed seeds 7/3/0 for the first lot draw of each tier).
   - `UNLIGHT_LOGIN_BONUS_INDEX` (skips the `sample` draw).

   None of these is product behaviour, but a deployment that leaves any of them set diverges from Ruby.
2. **Seeding and threading**: Rust seeds the Kernel twin from `rand::random::<u64>()` on first use. Ruby seeds 128 bits from urandom at start, and daemons reseeds after fork. Rust runs a multi-threaded tokio runtime, so draws from concurrent connections can interleave differently from EventMachine's single thread. Neither difference is observable with random seeds. Each Rust binary hosts one `--server`, so each server keeps its own stream, as each Ruby process does.
3. Outside the theme, noticed in passing: deck.rs:552 `for a in 0..v as usize` (ActionCard curse). A negative `v` would loop about 2^64 times in Rust, where Ruby's `v.times` does nothing. `v` comes from the `ACTION_EVENT_NO` constants, which are positive, so this is unreachable. `discard_foe_random` uses `n.max(0)` correctly.
4. HashMap iteration order (Rust's random `RandomState`) was checked as a possible hidden randomness source. All HashMap uses in services, db and rule are keyed lookups, or iterations whose order does not matter: the keep-alive fan-out, the `sides` find for a unique id, and `duels.keys()`, which is sorted before use. The room list uses `OrderHash` with an explicit key Vec. No finding.

## Coverage stats
- Non-feat Ruby random sites: 56 lines in 22 files (excluding chara_card.rb and comments). All mapped:
  - 52 to a Rust site or a proven no-draw constant path.
  - 2 dead (reissue_request, miller_rabin).
  - 1 timer not ported but gated by a false constant (matching.rb:95).
  - 1 DIFF (F1).
- chara_card.rb random sites: 137 grep lines. All 4 `sort_by{rand}` and the 30 sites whose argument can be 0, empty, negative or out of range were reviewed one by one: 4 data-only differences (F2), the rest the same. The plain `rand(100)` and `shuffle` feat bodies were covered in earlier rounds and are not repeated here.
- Generator equivalence: 2932 of 2932 fuzz outputs identical.
- Coverage: 100% of the sites in scope reviewed; 0 not found apart from the 2 dead ones.
