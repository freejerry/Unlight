# r52-B: recheck of dc67c18, cbf9c21, b610718, ee0bd62 (wide Ruby Time, Bignum columns, achievement-engine sync)

## Method
- Read `git diff <c>~1 <c>` for the four commits, excluding tests/ and fixtures (not read). Ignored parity comments. Repo untouched; tree extracted with `git archive edc8c40` to `scratchpad/r52b/new`.
- Harness `scratchpad/r52b/h` (built `--release --offline`) links the real `unlight-server` crate at edc8c40 and exposes:
  - `time`: `time::parse_wide` → `format_wide`, `RTime::strftime("%a %b %d %H:%M:%S UTC %Y")`, `yday`, `to_i`, `next_day_utc_italy`+1 s, and `marshal::model_array_size` of a one-Time row;
  - `minus`: `RTime::minus` bits, `float_to_i`, `float_to_i64_wrapped as u32`;
  - `dbtime`: real `db::DbTime` decode;
  - `big`/`readbig`: real `db::bind_big` + `db::DbBig` against SQLite;
  - `bitops` (num-bigint `&`/`>>` as in `get_progress`), `addf` (player.rs total_time arithmetic, `big2dbl` + `float_to_i`).
- Ruby oracle: Ruby 2.7.8, Sequel 4.49, sqlite3 1.3.13 (system SQLite 3.45.1), `scratchpad/gemhome`, with the constants.rb:411-466 patch (verified identical to `app/server/src/constants/constants.rb` at edc8c40). Values via `DB.to_application_timestamp`; Marshal via `Marshal.dump([Unlight::X.new({t: time})])`; next day via `DateTime.new(y,m,d)+1` → `Time.gm(...)+0+1`; integers via `DB[:t].update(v: n)` then `DB[:t].first[:v]`, `typeof`, `quote`.
- Scripts and outputs: `scratchpad/review/r52/w/` (toracle.rb, moracle.rb, boracle.rb, gen.py, fz.py, genm.py, genb.py, mkdb2.py, cmp.py, *_rb_*/*_rs_*).
- Memory not used.

## Claimed fixes

| Item | Verdict | Evidence |
|---|---|---|
| dc67c18 Ruby Time for any year (rtime.rs time.c port, date_parse BigInt years, DbTime INTEGER/REAL, Marshal of Time) | **FIXED** | 0 differences in all 6 columns (value, strftime, yday, to_i, next day, Marshal size) on 7,504 wide strings + 20,000 fuzz strings × UTC / LA / Tokyo (82,512 comparisons per column). 3,420 of the wide results have years > 10^20; fractions up to 30 digits; Julian dates 1582-09-20..10-29, Feb 29 of Julian/Gregorian years ±4..2100; offsets with seconds (`+09:00:30`, ` GMT+9`, ` UTC+05:45`, `+093015`). Marshal sizes cover nano_num/nano_den/submicro and the year-extension bytes. |
| R48D-3 (Ruby-readable strings failing row loads) | **FIXED** | r48's 720 non-standard strings × 6 TZ: 0 diffs (previously 81 Ruby-reads/Rust-raises). |
| R48D-4 (Rust reading strings Ruby rejects / different values) | **FIXED** | r48's DST sets (751,974 strings, 6 TZ, incl. the ` XYZ` cases): 0 diffs. r48 fuzz (30,000 × 2 TZ): 105 diffs, all strings that take hour/min from `Time.now` (the r48 Ruby run was 2 h 21 m earlier); no RAISE/read mismatch. |
| R48D-5 (unchecked datetime columns) | **FIXED** (by code) | `times_ok` now runs on every listed load (players incl. login_bonus_set, avatars, inventories, item_inventories, match_logs, Avatar[] lookups, profound_inventories, data_version) and `model_cache::to_row` decodes declared datetime columns through `DbTime`. Mostly from an earlier commit (4db4d68); unchanged by these four. |
| R48D-6 (INTEGER/REAL datetime edges, write-back form) | **FIXED** | r48's 3,345 stored values × 3 TZ: 0 diffs. New 5,410 values (INTEGER ±2^0..2^63±1, 3,000 random int64, REAL 5e-324..1.8e308, ±1e300, JD around 1721423..2299161) × 3 TZ: 0 diffs. Raw ranking saves now bind `time_literal` (= Sequel literal; checked `DB.literal` == `strftime` form on 21,967 Times). |
| R48D-7 (raid_all_damage_check) | **FIXED** (by code) | achievement.rs:1957-1966 now filters in SQL (`created_at > time_literal(inv.created_at)`) and decodes only the aggregate row's bare created_at/updated_at, like `select_append{sum(damage)}...all.first` (profound_logs has only those two datetime columns). |
| cbf9c21 wide times in every consumer; Time#- "bit-exact" | **PARTIAL** | 30,000 pairs: 15,000 realistic pairs (≤ 30-digit fractions, normal years) all equal; 353 of 15,000 wide/fuzz pairs differ by 1 ULP (R52B-1). Consumers (`secs_trunc`, `float_to_i64_wrapped` → pack 'N', `next_day_utc_italy`, `strftime`, `yday`, `to_i % 10_000_000`, comparisons via `PartialOrd<NaiveDateTime>`) checked by code and by the columns above. |
| b610718 Integer columns past 64 bits (progress, total_time) | **PARTIAL** | Read-back of the same stored REAL is exact (`float_to_i` == Sequel); FloatDomainError on ±Inf matches; num-bigint `&`/`>>` on negative Bignums equals Ruby (3,000 cases, 0 diffs); Integer+Float→`Integer()` (5,000 cases, 0 diffs). The stored REAL differs (R52B-2); TEXT/BLOB cells raise (R52B-3). |
| r43 N4 (reward gems through f64) | **FIXED** | `RewardEffect::Gems(i) => set_gems_i(i as i128)` (live_avatar_duel.rs:303). |
| r43 N5 (coin cost clamped to i64) | **NOT FIXED** (unchanged, unreachable with shipped prices) | live_avatar_items.rs:141-143 still `.clamp(i64::MIN, i64::MAX)`. |
| r43 Bignum gems storage | **PARTIAL** (residual) | R52B-2 (REAL rounding) and R52B-4 (i128 reader saturates). |
| r50 #49 (ach_live sites without sync) | **FIXED** | See below; no site where the sync makes Rust fresher than Ruby. |

### ee0bd62 / r50 #49: every achievement-engine call site
75 `ach_live()` call sites (live_avatar_duel 11, live_avatar_items 14, live_avatar_money 13, live_avatar_quest 8, live_avatar_profound 3, live_avatar 2, player 4, regist 5, scenario 1, game 5, lobby 11, matching 1). Each is now followed by `sync()` before Rust next reads `self.row`, or by another engine call with the sync after it:
- Grouped calls with one sync after: duel 327+330; quest 1270+1273 (sync 1281), 1369 (1372), 1548/1554 (1557); items 280-285 (288), 312, 326 (328), 1038/1043 (1049); money 433-435 (438), 552 (555), 562 (564), 606/610 (615); regist 314 → write_notice (322).
- Not synced on its own: lobby.rs:378 `cleared_achievement_progress_update` (does not call `refresh`); matching.rs:1955 skips the sync on error, but the raise path runs `sync_after_raise`.

**Can the sync make Rust fresher than Ruby?**
- `sync_row` replaces `self.row` only when the engine ran `refresh()` (achievement.rs:996-1002). That call mirrors a Ruby `refresh` on the same `@avatar` object at the same point: every Ruby counterpart is an `Avatar` instance method on `self` (avatar.rb set_result 1551-1582, week_record_clear_check 4215, failed_achievement 4511, draw_lot 2373-2408, real_money_item_to_item 2597-2620, Reward's `@avatar` = the controller's object, game_controller.rb:176-214 `@avatar.…`).
- The row applied is `pending_row`, read at refresh time, plus the engine's only avatar write (gems, achievement.rs:2490-2510). It is not re-read at sync time.
- The DB re-read branch (`refreshed && pending_row == None`, live_avatar.rs:357-361) is unreachable: only `refresh()` sets `refreshed`, and it always sets `pending_row`.
- Ruby's `refresh` drops in-memory unsaved values and association caches. The sync does the same (row, decks, notice, prf_invs, scenario_invs).
- Result: no site was found where Rust is fresher than Ruby. The only state the sync does not reproduce is the in-memory `updated_at` that Ruby's `set_gems` `save_changes` refreshes. Rust does not read it.

## Findings (new or residual)

### R52B-1 (low, new; CONFIRMED by running both): `Time#-` with a sub-nanosecond fraction is off by 1 ULP
- Ruby time.c `time_minus` → `rb_time_unmagnify_to_float`: when timew is a Rational, it returns `rb_Float(quov(v, 1e9))`. `rb_Float` of a Rational is `rat2dbl_without_to_f`, i.e. `num2dbl(num) / num2dbl(den)`, two roundings.
- Rust rtime.rs:912-947 `minus` → `rat_to_f` (rtime.rs:869-888). That ports `Rational#to_f` (`rb_int_fdiv_double`, the correctly rounded `big_fdiv`).
  ```rust
  let den = den * 1_000_000_000i64;
  let g = num.gcd(&den);
  rat_to_f(&(&num / &g), &(&den / &g))
  ```
- Example: `"Jan 1 1900 00:00:00 UTC" - "1566-08-12T00:36:12.3902943599831394067585 A"` → Ruby `420398b00c9ce0ae`, Rust `420398b00c9ce0ad`. Python `float(num)/float(den)` gives ae (Ruby's); the exact quotient gives ad.
- Measured on 15,000 wide/fuzz pairs: 353 differ (117 only in bits, 164 also in `to_i`, 72 also in the packed u32). All 353 have more than 9 fraction digits. 0 of 15,000 realistic pairs differ.
- Reach: needs a stored datetime with more than 9 fraction digits in a form the relaxed_rfc3339 patch does not take (e.g. a zone name), since the patch truncates to µs. Hand-edited data only. Consumers: secs_trunc / quest find time / part end / sale rest / recovery / total_time / created_days_check.

### R52B-2 (low, new for progress/total_time, residual for gems; CONFIRMED by running both): Integers past 64 bits are stored as a differently rounded REAL
- Rust db/mod.rs:503-516 `bind_big` binds `x.to_f64()` (correctly rounded). `big_bind` (mod.rs:450-458) uses `x as f64`.
- Ruby/Sequel writes the decimal literal, and the system SQLite (3.45.1) parses it with `sqlite3AtoF`, which is not correctly rounded (ties and near-ties go down).
- Measured:
  - 4 of 5,000 random Integers in [2^64, 10^60] store a different REAL (Ruby off by 1 ULP from the correct rounding, Rust correct).
  - 875 of 12,912 values in a tie-dense set differ, e.g. `18446744073709565952` → Ruby `18446744073709563904`, Rust `18446744073709568000`.
  - Near DBL_MAX: `17976931348623157081…e308` and the `2^1024−2^970` tie are stored by Ruby as Inf (a later read raises FloatDomainError), by Rust as DBL_MAX (read succeeds).
- Columns: `achievement_inventories.progress`, `players.total_time` (b610718) and `avatars.gems` (big_bind).
- Effects:
  - Different progress strings in achievement info packets (`to_s`).
  - Different `>=` checks at the boundary.
  - The gems packet's low 32 bits differ.
- Reach: needs values ≥ 2^64 (hand-edited created_at far in the past for created_days_check, an absurd total_time or gems). The result depends on the production SQLite version.

### R52B-3 (low, residual; CONFIRMED by running both): a TEXT/BLOB cell in an Integer column raises in Rust
- Sequel's sqlite adapter converts integer columns with `to_i`. Ruby reads `'12abc'` → 12, `'abc'`/`''`/`'0x10'` → 0, BLOB `'7'` → 7.
- `DbBig` (mod.rs:470-499) and `BigInt` accept only INTEGER/REAL storage, so the decode fails. A bad `progress` fails the whole `achievement_inventories` load (achievement.rs:1061), and a bad `total_time` fails `Player::find`.
- Hand-edited data only. The same happened with the previous `Option<i64>` fields, so this is not a regression.

### R52B-4 (informational, residual of r43 Bignum gems; CONFIRMED by code): gems are still bounded to i128
- db/mod.rs:435-438: a REAL gems cell is read as `f as i128`, which saturates. 1e40 → i128::MAX and ±Inf → ±i128::MAX, where Ruby reads 10^40 exactly or raises FloatDomainError.
- `set_gems` arithmetic (`was + n as i128`) can overflow at the bound.
- Needs gems > 1.7e38. Unreachable in practice.

### Residuals unchanged (not in these commits' scope)
- r43 N5: coin clamp.
- N47-1: watch-command Bignum sizes.
- N47-3: marshal typing of INTEGER-declared REAL/TEXT cells (marshal.rs:397).
- R48D-1 and R48D-2: cache limits.

## Coverage stats
- Commits: 4. Non-test files read: dc67c18 8, cbf9c21 14, b610718 3, ee0bd62 9. Every hunk was read, and test modules were skipped.
- Claimed fix items: 12.
  - FIXED: 9 (dc67c18 any-year Time, R48D-3, R48D-4, R48D-5, R48D-6, R48D-7, r43 N4, r50 #49, and the Marshal Time sizes within dc67c18).
  - PARTIAL: 3 (cbf9c21 Time#-, b610718 Bignum columns, r43 Bignum gems storage).
  - NOT FIXED: 1 (r43 N5, unchanged).
- New or residual findings: 0 high, 0 medium, 3 low (R52B-1..3), 1 informational (R52B-4).
- Differential runs:
  - **Time:** 82,512 time strings in the new sets with 6 columns each; r48 sets 751,974 + 4,320 + 60,000 re-run.
  - **DbTime:** 8,755 stored numbers × 3 TZ.
  - **Time#-:** 30,000 pairs.
  - **Literals:** 21,967 Sequel literal checks.
  - **Integer storage:** 17,912.
  - **Integer reads:** 13 TEXT/REAL/BLOB cells.
  - **Integer ops:** 3,000 bit-op and 5,000 Integer+Float cases.
