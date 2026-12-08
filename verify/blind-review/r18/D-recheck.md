# Round 18 D: recheck of r16/r17 and review of fd2d3b3..rb (52236e9)

Read only. Blindness rules followed (no tests/, fixtures, tools/compare, tools/legacy, *.md in the repo, git log, memory). Parity comments in Rust were ignored.

Tools:
- Ruby 2.7.8 (`ruby -e`).
- A new 600k-case fuzz of the shared parsers. The Rust functions were copied verbatim from `rb:db/achievement.rs:164-345` and built standalone.
- Fiddle calls into `rb_num2ull`.

Harness: `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r18parse/` (`fuzz.rb`, `funcs.rs`, `main.rs`, `cmp.rb`, `mism.txt`).

`git diff --stat fd2d3b3 rb -- server-rs` is the same 8 files as the crates-only diff: 132 insertions, 15 deletions. Nothing outside `crates/` changed, so the protocol JSON and Cargo.lock are unchanged.

## Scope / coverage (part B: diff hunks)

| File | Hunks | Reviewed | Result |
|---|---|---|---|
| db/achievement.rs `ruby_to_inum` (`0d` prefix) | 1 | 1 | same (fuzz: 0 mismatches) |
| db/achievement.rs `ruby_hex_float` (new) + `ruby_to_f` hook | 2 | 2 | **N18-1** (underscore inside a signed hex string) |
| db/achievement.rs test module | 2 | 2 | test-only (contents not used as evidence) |
| db/combine.rs `param1_value` | 1 | 1 | range and wrap same; **N18-2** (the new panic is reachable from an unrescued timer); log text differs |
| db/duel_load.rs `cpu_deck_id` regex | 1 | 1 | same as Ruby `/([\d~]+):(\d+)/` |
| db/live_avatar_quest.rs alloc regex | 1 | 1 | same |
| rule/feat.rs `Cond::parse` CALL regex (`\w`→ASCII) | 1 | 1 | same (input is Rust-generated ASCII: gen_check templates use `[1-9]`, `[SAEDM]+` and fixed ActionCard names) |
| rule/feat.rs `COND_PTN` | 1 | 1 | same as chara_card.rb:26321 |
| scripts.rs `[^\d]+` | 1 | 1 | same as import_csv_data.rb:72 |
| services/matching.rs `([\d~]+):([\d+]+)` | 1 | 1 | same as match_controller.rb:515 |
| services/raid.rs `run`/`run_held` | 2 | 2 | same (refactor) |
| services/raid.rs `duel_command` pump-then-resume | 1 | 1 | N16-3 fixed |
| services/raid.rs `cs_debug_code` pump-then-resume | 1 | 1 | N16-3 fixed; the duel-start `run` at raid.rs:841 was not changed: **N18-3** |
| **Total** | **16** | **16 (100%)** | |

No `\d`, `\w` or `\s` is left in any Rust `Regex::new` (`git grep` over crates). The one remaining Unicode-sensitive regex is `scripts.rs:567` `(?i)` singularize rules. That code was not changed in this diff (see C).

---

## (A) Status of earlier findings at 52236e9

### r16 (A-recheck)

| Finding | Status | Evidence |
|---|---|---|
| **N16-1 `to_i` `0d` prefix** | **FIXED** | 600k fuzz: 0 `to_i`/inum mismatches. This includes 100k cases built around `0d`/`0D` with signs, `_`, `d`, `x`, `.` and spaces. The other 67 `ruby_to_i`/`ruby_to_inum` callers were spot-checked: all emulate `String#to_i` (base 10), so none is over-corrected. That includes the client paths live_avatar_money.rs:586/588 and raid.rs:1083 / raid_data.rs:173 (`inv_id_list`). |
| **N16-1 signed-hex `to_f`** | **CHANGED (mostly fixed)** | About 450k signed-hex cases without `_` match bit for bit. Those cases include leading zeros, 1-40-digit mantissas, fractions, `p`/`P` exponents up to ±1200 (Inf), the sign of zero, and malformed `.`/`p` endings. All 20,926 remaining mismatches contain `_`: see N18-1. |
| **N16-2 `combine_param1_str` NUM2ULL range** | **FIXED** (with a side effect, N18-2) | Fiddle `rb_num2ull`: 2^64-1 converts; 2^64 raises "bignum too big to convert into \`unsigned long long'"; -2^63 converts to 2^63; -2^63-1 raises "bignum out of range of unsigned long long"; -1 converts to 2^64-1. Rust combine.rs:135-145 uses the same bounds and wraps the same way. The negative-overflow message is "bignum out of range" without "of unsigned long long", which affects the log only. |
| **N16-3 raid frames before a raise** | **FIXED** for `duel_command` (raid.rs:994-1043) and `cs_debug_code` (:1339-1344) | `run_held` hands the non-listener panic back, then `pump` runs, then `resume_unwind`. The listener path (`ListenerRaised` with `err`) is unchanged. As in game.rs (r16 Note 1), a `pump` error drops the held panic (log only). The duel-start `run` at raid.rs:841 still resumes before pump: N18-3. |
| **N16-4 Unicode `\d`** | **FIXED** | All five sites now use `[0-9]`: duel_load.rs:461, live_avatar_quest.rs:1108, matching.rs:1385, feat.rs:366, scripts.rs:713. |
| **N13-5 residual (log only)** | **STILL OPEN** | main.rs and net.rs are not in the diff. |

### r17

None of the r17 sites is touched by the diff. The only lines of r17 files that changed are the achievement.rs parsers and the duel_load.rs regex line. Each site was re-read at `rb`:

| Finding | Status | Site at rb |
|---|---|---|
| **T1** failed COMMIT without ROLLBACK | **STILL OPEN** | db/mod.rs:123-128 `transaction_end`: `sqlx::query(if r.is_ok() {"COMMIT"} else {"ROLLBACK"}).execute(pool).await?;` |
| **T2** sqlx max_lifetime 30 min | **STILL OPEN** | db/mod.rs:52-63 `SqlitePoolOptions::new().max_connections(max).before_acquire(..).after_connect(..)`: no `max_lifetime(None)` (no `max_lifetime` anywhere in crates) |
| **T3** no-row UPDATE/DELETE | **STILL OPEN** | social.rs:477 / :498, live_avatar.rs deck destroy: no `rows_affected` check |
| **T4** BEGIN IMMEDIATE per model at startup | **STILL OPEN** | db/mod.rs:146-160 |
| **T5** concurrent CPU-deck rebuild | **STILL OPEN** | duel_load.rs:587-588 dataset DELETEs |
| **T6** atomic quest_clear_num | **STILL OPEN** | live_avatar_quest.rs:705 |
| **cache N1** get_friend_prf key | **STILL OPEN** | live_avatar_profound.rs:367 |
| **cache N2** master tables at first duel | **STILL OPEN** | game.rs:360, quest.rs:381, raid.rs:689 `master.get_or_try_init` |
| **time F1** created_days truncation | **STILL OPEN** | achievement.rs:1822 (was :1746; shifted by the new parser code): `num_seconds().div_euclid(..)` |

---

## (B) New findings

### N18-1: signed hexadecimal `to_f` with an underscore (very low, CONFIRMED by execution, operator data only)

**Rust**: `db/achievement.rs:219-285` `ruby_hex_float`. A `_` is accepted between any two **hex** digits and the parse goes on with hex letters. The `p` exponent does not accept `_`.

```rust
None if b[*k] == b'_' && !d.is_empty() && b.get(*k + 1).is_some_and(|c| c.is_ascii_hexdigit()) => *k += 1,
```

**Ruby 2.7.8** (`rb_cstr_to_dbl` underscore pass after `ruby_strtod` stops at the `_`):
- An `_` is dropped only when the characters on both sides are **decimal** digits.
- After the first `_`, only decimal digits, one `.` and one `e/E/p/P` (with a sign) are copied. A hex letter `a`-`f` ends the number.
- If the first strtod pass failed outright (for example a `.` fraction with no `p` before the `_`), the result is 0.0.

Execution (`ruby -e 'p s.to_f'` against the verbatim Rust):

| input | Ruby | Rust |
|---|---|---|
| `-0xf_0` | -15.0 | -240.0 |
| `-0xa_1` | -10.0 | -161.0 |
| `-0x1_f` | -1.0 | -31.0 |
| `-0xe_1` | -14.0 | -225.0 |
| `-0x0_e` | -0.0 | -14.0 |
| `-0x1p1_0` | -1024.0 | -2.0 |
| `-0x1.8p1_0` | -1536.0 | -3.0 |
| `-0x1.8_8p1` | 0.0 | -3.0625 |
| `+0Xea_0.` | 234.0 | 0.0 |
| `-0x1_0`, `-0x1_0.8p1`, `+0x1_0p1` | -16.0, -33.0, 32.0 | same |

The fuzz found 20,926 mismatches in 600k cases. Every one is a `to_f` of a signed `0x` string that contains `_`; there are no `to_i` mismatches.

**Reachability:**
- The only `ruby_to_f` caller is `profound.rs:216` (`profound_datas.ttl` × 3600). A value like `"+0x1_f"` there is operator data.
- No client path reaches it.

**Fix:** after an `_`, follow the `rb_cstr_to_dbl` copy rule rather than a hex-digit rule.

### N18-2: the new `param1_value` panic kills the Match server's 5-second ladder timer for good; Ruby logs and retries (low, CONFIRMED in code, operator data)

**Rust:**
- combine.rs:138-143 now `panic!`s for a `combine_param1_str` outside -2^63..2^64-1. This is correct as an exception.
- The panic is reached through avatar.rs:924-930 `slot_cost` → `combine_cost_of` → `param1_value`, from `deck_current_cost`.
- One caller runs outside any `catch_unwind`. matching.rs:1384 `get_cpu_room` (CPU_MATCHING_TYPE_COST) ← :1331 `cpu_radder_matching_start` ← :1282 `radder_matching_check` ← :1210 `radder_match_update`. That last one runs from the `every(5, ..)` timer task at matching.rs:423-455:
  ```rust
  tokio::spawn(async move { loop { tokio::time::sleep(period).await; ...; let _reactor = crate::net::reactor().await; f(s).await; } });
  ```
  `f(s)` only handles `Err` (`if let Err(e) = s.radder_match_update().await { tracing::error!(...) }`). A panic unwinds out of the spawned task, and tokio ends the task: the loop never runs again.

**Ruby** (matching.rb:85-91):
```ruby
EM::PeriodicTimer.new(5, proc { begin MatchServer.radder_match_update rescue =>e SERVER_LOG.fatal("MatchServer [check_connection:] fatal error #{e}:#{e.backtrace}") end })
```
The chain is match_controller.rb:221 → 300 → 509-517 `avatar.chara_card_decks[...].current_cost` → `combine_cost` → `NUM2ULL` RangeError. The timer rescues it and keeps running every 5 s.

**Effect:**
- **Ruby:** the update aborts each tick while the affected player waits, and ladder matching resumes once they leave the list.
- **Rust:** after the first raise, ladder (radder) matching on that Match server stops for everyone until a restart. The error does not reach the server log, only tokio's panic message on stderr.
- Before this diff Rust truncated the value instead of panicking, which was N16-2.

The other `param1_value` paths are all inside `net::rescued`, so they behave like Ruby's per-command rescue:
- lobby combine/deck handlers;
- matching.rs:915 `cs_add_quickmatch_list`;
- live_avatar_items.rs:682;
- live_avatar_quest.rs:1102;
- `load_deck` at game.rs:891/955, quest.rs:416 and raid.rs:785.

**Trigger:** a ladder channel with `cpu_matching_type` = cost and an operator-edited `combine_param1_str` ≥ 2^64 (or < -2^63) on a weapon in the current deck of a player who is waiting for a CPU ladder match.

**Fix:** wrap timer bodies in `net::rescued`, or return an `Err` here instead of panicking.

### N18-3: a raise in the raid duel-start event still unwinds before `pump` (low, LIKELY; same shape in game and quest)

**Rust**, raid.rs:841-845. This path was not converted to `run_held`:
```rust
let r = run(conn, |w| { w.ev(Obj::Duel, "three_to_three_duel", vec![]); });
self.pump(conn, ctx).await?;
r?;
```
`run` resumes a non-listener panic immediately (raid.rs:623-628), so `pump` is skipped. The frames that `three_to_three_duel` queued before the raise wait for the next DuelTick pump; `start_duel_ticks` was already called at :840.

The same shape exists without any catch in:
- game.rs:1008-1009: `d.w.ev(.., "three_to_three_duel", ..); self.pump(st, id).await?`.
- quest.rs:491-492: `w.ev(...)` runs before `conn.world.replace(w)`. A panic there drops the World and its queued frames entirely, while Ruby's `@duel` (quest_controller.rb:169) is already assigned. I did not trace this further.

**Ruby** (raid_controller.rb:82, game_controller.rb:57/69/81/91, quest_controller.rb:203): each frame is `send_data`'d as its event fires, so the frames go out in the same turn even when the method raises afterwards.

**Trigger:** an engine exception (not a raid listener's) inside a duel-start event handler. N16-3 fixed only the command and debug paths.

---

## (C) Residual gaps / notes (not counted)

1. The N16-2 log text for negative overflow ("bignum out of range" vs Ruby's "bignum out of range of unsigned long long") affects the log only.
2. raid.rs:1039/1340: if `pump` returns Err after a held panic, the panic is dropped and the pump error is returned. Both are rescued, so only the log differs (same as r16 Note 1 for game.rs).
3. scripts.rs:567 `(?i)` singularize regexes (not in this diff):
   - Rust's `$` matches only at the very end; Ruby's `$` also matches before a trailing `\n`.
   - Unicode case folding may differ in corner cases.
   - Only operator table names reach it. Not traced.
4. The quest duel-start World drop in N18-3 was not fully traced against Ruby's tick start.

## Coverage stats

- Diff: 16/16 hunks in 8 files reviewed against Ruby (100%). Parser hunks were verified by execution (600k fuzz plus targeted cases); regex hunks were compared with the Ruby source regexes.
- Earlier findings rechecked:
  - r16: 5 (N16-1 split into its two halves, N16-2, N16-3, N16-4) plus the N13-5 residual.
  - r17: 9 (T1-T6, cache N1/N2, time F1).
- Status:
  - **FIXED:** N16-1 `to_i`, N16-2, N16-3 (command and debug paths), N16-4.
  - **CHANGED (mostly fixed):** N16-1 `to_f`; the residual is N18-1.
  - **STILL OPEN:** N13-5 residual, T1, T2, T3, T4, T5, T6, cache N1, cache N2, time F1.
- New: 0 high, 0 medium, 2 low (N18-2, N18-3), 1 very low (N18-1). None is client-reachable in normal play: N18-1 and N18-2 need operator data, and N18-3 needs an engine exception.
