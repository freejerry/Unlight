# r48-D: recheck of e8f9407..c13df93 (7de99c1, c13df93), excluding net.rs

## Method
- I read every hunk of `git diff e8f9407 c13df93 -- server-rs/crates/unlight-server/src` except:
  - `net.rs`, which another reviewer covers;
  - `bin/unlight-probe.rs`, which the brief forbids.
- I extracted the c13df93 tree with `git archive` into scratch (r48/d/new).
  - The repo was not modified, no branch was moved, and `git status` is clean.
  - `fixtures/schema.sql` was extracted only because the lib embeds it. I did not read it.
- I rebuilt r47's harness against c13df93 (r48/d/h). It now has three more modes:
  - `dbtime`: decodes a sqlite column through the real `db::DbTime`.
  - `mcset`: real `cache::set` / `set_sized` / `get` against memcached.
  - `time`: the existing `time::parse` mode.
- Ruby oracle:
  - Ruby 2.7.8 with Sequel 4.49, sqlite3 1.3.13 and Dalli 2.0.5 (gemhome).
  - It loads the constants.rb:410-466 patch, checked verbatim by diff, and calls `DB.to_application_timestamp`.
  - Row loads go through a real `Sequel.sqlite` dataset on a `datetime` column.
- Scratch memcached 1.6.24 ran on port 11296 and is stopped now.
- Blindness rules were followed:
  - I did not read tests/ directories, fixtures (including tests/fixtures/dst), compare/legacy tools, .md files or commit messages. `git log` was refused, and I did not retry it.
  - I ignored the `#[cfg(test)]` modules in the diff and all parity comments.

## Scope and coverage table

| Diff hunk | Ruby | Verdict |
|---|---|---|
| time.rs:74-87 `local_wall` (N47-2) | constants.rb patch `Time.local`; sequel timezones.rb | **FIXED** |
| cache.rs:264-276 `item_size_ok`, 317 (N47-6) | Dalli server.rb:163-168, 272-298; memcached `item_size_ok` | **PARTIAL**: R48D-1, R48D-2 |
| db/mod.rs:237-290 `DbTime` + annotations in achievement.rs, avatar.rs, live_avatar*.rs, model.rs, player.rs, profound.rs, ranking_update.rs, lobby.rs (N47-5 "fail row loads") | adapters/sqlite.rb:163-181, 336-352 (`to_application_timestamp` per declared `datetime`/`timestamp` column) | **PARTIAL**: R48D-3 … R48D-7 |
| client.rs `connect_small_rcvbuf`, `shutdown_write` | – | Test client only; no server behaviour |
| net.rs, bin/unlight-probe.rs | – | Out of scope |

## Claimed fixes: evidence

### N47-2 (DST-gap wall times with seconds): FIXED
- New `local_wall`:
  - `before = off(w-1d)`;
  - `after = off(w-before)`;
  - it shifts when `after>before && off(w-after)==before`.
- Dense comparison against real Ruby+Sequel+patch, run per TZ with the system tzdata:
  - **Every second** from 90 minutes before to 90 minutes after every 2026 transition. That includes the gap start (e.g. LA 02:00:00) and the fall overlaps.
  - About 15% of seconds also got a random 6-digit fraction, and 3% a random 1-9 digit fraction.
  - Every 1970-2037 transition was sampled per minute with seconds {0,1,59}.
  - Each 2026 gap also had alternative forms (`T`, minute-only, `yyyy/mm/dd`, `dd/mm/yyyy`, compact, `.25` fraction, ` JST`, ` XYZ`).

| TZ | strings | differ |
|---|---|---|
| America/Los_Angeles | 131,257 | 64 (all ` XYZ`, see R48D-4) |
| Europe/London | 129,088 | 64 (` XYZ`) |
| America/Santiago | 129,811 | 64 (` XYZ`) |
| Australia/Lord_Howe | 101,473 | 34 (` XYZ`) |
| UTC (LA set) / Asia/Tokyo (London set) | 131,257 / 129,088 | 64 / 64 (` XYZ`) |

- Examples now equal, Ruby = Rust:
  - LA `02:00:00` → 03:00:00; `02:29:59` → 03:29:59; `01:59:59.374631` is unchanged.
  - Lord_Howe `2026-10-04 02:29:59` → 02:59:59.
  - Santiago `2026-09-06 00:59:59` → 01:59:59.
  - Overlap values are unchanged.
- Zone-abbreviation forms (` JST/ CET/ AEDT`) in the four zones' fall overlaps: 594 × 4 TZ, 0 differ.
- Extra sanity on irregular zones, all transitions 1970-2037, 0 differ (excluding ` XYZ`):
  - Pacific/Apia, including the skipped 2011-12-30;
  - Pacific/Kiritimati, Antarctica/Troll (2-hour DST), Africa/Casablanca, Europe/Dublin (negative DST), Europe/Moscow, America/Caracas.

### N47-6 (memcached item limit): PARTIAL
- The limit is exactly memcached 1.6 `item_size_ok` with `-I 1m`, CAS on, and Dalli flags ≠ 0:
  - `48 (item header) + (len("unlight:"+key)+1) + 4 (flags) + (marshal+2) + 8 (CAS) <= 1,048,576`.
  - So the largest stored Marshal size is `1,048,513 − len(ns_key)`.
- Real Dalli 2.0.5 + memcached 1.6.24, at formula max −2..+2:

| namespaced key length | max stored (Ruby) | first "Response error 3" | Rust `set_sized` refuses from |
|---|---|---|---|
| 9 (`unlight:a`) | 1,048,504 | 1,048,505 | 1,048,505 |
| 30 (`unlight:watch_duel_command:abc`) | 1,048,483 | 1,048,484 | 1,048,484 |
| 108 | 1,048,405 | 1,048,406 | (formula) 1,048,406 |
| 250 (max key) | 1,048,263 | 1,048,264 | (formula) 1,048,264 |

- Rust's refuse point equals real memcached for every key length, given the same Ruby size.
  - It covers `set_sized` callers: the watch command list (watch_duel.rs:72-77) and the raid comment list (profound.rs:2066, 2101).
  - For watch commands, the size fed in is still `json_size`, which is ≥ Ruby's (N47-1 is unchanged and out of this scope). Rust can therefore hit the limit earlier than Ruby.
- It is not applied to the raid ranking `all` entry (R48D-1).
- A refusal leaves memcached in a different state (R48D-2).

### N47-5 "fail row loads on unreadable datetimes": PARTIAL
- The `DbTime` decoder vs real Sequel sqlite `to_application_timestamp` on a `datetime` column (3,345 values; TZ = UTC, America/Los_Angeles, Asia/Tokyo):
  - **TEXT:**
    - 'garbage' and '' raise in both.
    - Valid strings read the same.
    - A BLOB holding a date reads the same.
  - **INTEGER:**
    - `Time.at(i).to_s` vs `from_timestamp`: equal for 1901..9999 and for years to ±32,768 in UTC/Tokyo.
    - Differences: R48D-6.
  - **REAL:**
    - `DateTime.jd(f).to_s` vs `floor((f−2440588)·86400)`: equal on 3,000 random JD floats with 1-10 decimals. There were no rounding mismatches.
    - ±Infinity raise in both (Ruby FloatDomainError).
    - Differences: R48D-6.
    - Note: SQLite's NUMERIC affinity of a `datetime` column turns integral REALs into INTEGER. Both sides then take the Integer path, which is consistent.
- Strings Ruby rejects now fail the whole fetch in Rust as well (16/16 both-raise in the 720-string list). That part is fixed.
- Remaining gaps: Ruby-readable strings now abort loads (R48D-3), Rust still parses some strings Ruby rejects (R48D-4), many datetime columns and the cached-model path are not checked (R48D-5), and one caller fails where Ruby does not (R48D-7).

## Findings (new or residual)

### R48D-1 (low, N47-6 residual; CONFIRMED by code): the raid ranking `all` entry has no item-limit check
- Rust profound.rs:1548-1551:
  ```rust
  cache::guard_max_value(&k, crate::db::marshal::model_array_size("Unlight::ProfoundInventory", &rows))?;
  ...
  self.rank_cache_set(pool, &self.rkey("all"), &pairs_json(&r), PRF_RANKING_CACHE_TTL).await?;
  ```
  - `rank_cache_set` → `cache::set`, which runs `item_size_ok` on the small JSON pairs body, not on the Marshal size.
- Ruby profound_inventory.rb:503-506 is `rank_cache_set(@ranking_all, ret, ...)`, with `ret` = an Array of ProfoundInventory.
- Scenario: at 2000 or more ranked rows, with Marshal size in (1,048,513−len("unlight:prf_N_ranking:all"), 1,048,576]. For profound 1 that is 1,048,488..1,048,576:
  - Ruby raises "Response error 3" before `all_id` and `create_arrow`.
  - Rust stores the entry and continues.
- Confidence: high. It is only reachable at the exact boundary.

### R48D-2 (low, new; CONFIRMED by running both): a refused item keeps the old cached value in Rust, but memcached deletes it for Ruby
- memcached, on E2BIG for a binary SET, unlinks the existing item before answering status 3.
- Dalli's own 1 MiB guard never reaches the server.
- Measured with Dalli: `set(k,[1,2,3])` followed by an in-window set gives Ruby `get(k)` → **nil**. After a >1 MiB set (client guard), `get` → `[1,2,3]`.
- Rust `item_size_ok` (cache.rs:270-276) bails before contacting memcached. The harness against the same memcached:
  - `set(k,[1,2,3])`, then `set_sized(k, …, 1,048,484)` → Err("Response error 3 …");
  - `get(k)` → `[1,2,3]`.
- Effects:
  - Watchers polling `watch_duel_command:<key>` after the refusal get nil in Ruby and the previous command list in Rust.
  - The raid comment list cache stays filled in Rust and is empty in Ruby. Rust's next read uses the stale list where Ruby re-reads the DB.
- Confidence: high.

### R48D-3 (low impact but more severe than before; CONFIRMED): strings Ruby reads now make the whole Rust row load fail
- Before this change, these gave `None`. Now `DbTime` returns `Err` and the entire `fetch_*` fails.
  - Examples: a Player at login, the avatar, inventories, ranking update.
  - Ruby loads the row normally.
- 720-string list (r47's list + tc3 + 66 extra), per TZ:
  - 81 are Ruby-reads / Rust-raises;
  - 10 to 12 read with a different value;
  - 0 are Ruby-raises / Rust-reads;
  - 16 raise in both.
- Ruby-reads / Rust-raises:
  - `2026-02-29 00:00:00`, `2026-02-30`, `2026-04-31 10:00:00` (also with `Z`/`+09:00`), `24:00:00`, `24:00`, `23:59:60`, `2026/02/30 00:00:00`;
  - `20261205`, trailing `.`, `09:00:00,5`, `2026.12.05 …`, `2026-12-05 09`, `2026-339`, `H30.01.01`, `09:00:00`;
  - `… PM`, `Dec 5 2026 09:00`, `5 Dec 2026`, RFC 2822, ctime;
  - lowercase `utc/gmt/ut/jst/z/cst`;
  - military `A/M/N/Y/a`;
  - `+9`, `+09:3`, ` +09`, ` +9:00`, `+09:00:00`, `+09:00Z`, ` GMT+9`, ` UTC+09:00`, ` JST+1`, ` GMT-5`, ` EST5EDT`, ` -05:00 EST`, `+0900 extra`, `+09:00 JST`;
  - any token ending in `Z` (R48D-4);
  - year 262144.
- Value differences, Ruby / Rust (UTC):
  - `09:00 EST` → 14:00 / 09:00;
  - `PST` → 17:00 / 09:00;
  - `PDT` → 16:00 / 09:00;
  - `EDT` → 13:00 / 09:00;
  - London `BST` → 08:00 / 09:00;
  - LA `EST` → 14:00 / 17:00.
- Random mutation fuzz (30,000 strings, UTC and LA):
  - 13,448 same;
  - **16,092 Ruby-reads / Rust-raises**;
  - 175 Ruby-raises / Rust-reads;
  - 285 different values.
- Scenario: a hand-edited `players.login_at = '2026-02-29 00:00:00'`. Ruby logs in and reads 03-01. Rust fails `Player::find`, and the player cannot authenticate.
- Hand-edited data only.

### R48D-4 (low, residual; CONFIRMED): Rust still parses strings Ruby rejects, and some values differ
- Fuzz: 175/30,000 strings that Ruby raises on are read by Rust, so the load succeeds where Ruby raises. Causes:
  - chrono accepts whitespace inside numeric fields: `2026- 12-05`, `2026-\t12-05 09:00:00`, `2026-12-\t05`.
  - Missing date/time separator: `2026-12-0509:00:00`, `2026-12-059:0`.
  - `replacen('T',' ',1)` replaces the first `T` anywhere: `2026-12-T05 09:00:00 JST`.
  - Any ≥3-letter upper-case last token counts as a host-local abbreviation: `… UGC`.
- Different values (Ruby / Rust):
  - Two-digit years: `02-12-05` → 2002 / 0002; `05/12/20 09:00` → 2005-12-20 / 0005-12-20.
  - Leading `/`: `/2026-12-05` → 2026 / −2026.
  - `2026-12-05 09:T0` → 00:00 / 09:00.
  - `026-12- 5 0:00` → 2026-01-26 12:00 / 0026-12-05.
- A token ending in `Z` that is not a zone: `strip_suffix('Z')` (time.rs:155) cuts it.
  - `… XYZ`, `…XYZ`, ` ABZ`, `2026-12-05 XYZ` all give Ruby local time and Rust raise.
  - This is the only difference in the dense DST runs.
- Confidence: high. Hand-edited data only.

### R48D-5 (low, PARTIAL coverage; CONFIRMED by code): Rust checks only some datetime columns
Ruby's sqlite adapter converts **every** column whose declared type is `datetime`/`timestamp` in **every** row a dataset returns. `Model.all`, `Model[pk]` on a cache miss, `refresh`, associations and `order(...).last` all use `SELECT *`. Every model table has `created_at`/`updated_at` (set_schema), and some also have use_at, send_at, start_at/finish_at, limit_at, end_at, event_*_at. Rust validates only the annotated struct fields and the two tuple columns.

- **Cached models are not checked at all.** `model_cache::to_row` (model_cache.rs:162-180) stores TEXT as is.
  - `Achievement` and `CharaCardStory` are built from those rows (`from_row` / `find`). Their new `#[sqlx(try_from="DbTime")]` attributes have no effect.
  - Ruby `Achievement.all` (`get_new_list`) or `CharaCardStory[id]` on a cache miss raises on a bad `event_end_at`/`updated_at`. Rust treats the value as nil.
- **Missing columns.** No Rust struct reads `updated_at`, except `Player` and `data_version`, so a bad `updated_at` never fails in Rust. Examples:
  - `avatars`, `part_inventories`, `avatar_quest_inventories`, `achievement_inventories` (`INV_COLS`), `profounds`, `weekly_duel_rankings`, `total_*_rankings`.
  - `created_at` is not read on `AvatarRow` (avatar.rs), `PartInv` or `QuestInv` (avatar.rs).
  - `item_inventories.use_at` and `updated_at` (`item_count_later`, achievement.rs:2146; Ruby avatar.rb:586-588 loads full rows).
  - `full_item_count` uses `COUNT(*)`, while Ruby loads all rows.
  - `match_logs.*_at` (ranking_update.rs:122, where Ruby `MatchLog.filter(...).all`).
  - `Avatar[id]` name lookups (ranking_update.rs:149, where Ruby `Avatar[...]` loads the whole row).
  - `players` read via `SELECT server_type` (achievement.rs:2181).
  - `profound_inventories` in the ranking `score_list`, where Ruby `get_score_filter(...).all` loads the whole rows.
  - `data_version` (model.rs:21) checks only `updated_at`. Ruby `order(:updated_at).last` converts the whole row, so a bad `created_at` raises too.
  - `login_bonus_set` (lobby.rs:323) checks only `login_at`. Ruby `refresh` converts all four player datetimes.
- Scenario: a bad `avatars.updated_at`. Ruby fails the avatar load at lobby login. Rust logs in normally.

### R48D-6 (low, new; CONFIRMED): INTEGER/REAL datetime edge cases in `DbTime`
- **REAL before the Gregorian switch.**
  - Ruby `DateTime.jd` uses the Julian calendar before JD 2299161; Rust uses proleptic Gregorian.
  - JD 2299160.5 → 1582-10-04 / 1582-10-14.
  - JD 1721425.5 → 0001-01-02 / 0000-12-31.
- **INTEGER in a zone whose LMT offset has seconds.**
  - `Time.at(i).to_s` prints `-0752`, dropping the seconds.
  - LA, i < about −2.7e9 (pre-1883): Ruby is 58 s earlier. Examples:
    - −62135596800 → 0000-12-31 23:59:02 / 0001-01-01 00:00:00.
    - 280 of 3,345 values differ in LA/Tokyo, against 123 in UTC (all in the year-range class below).
- **|year| > 262143.**
  - INTEGER ≥ 2^46 and JD ≥ ~1e15: Ruby reads, Rust fails the load.
- **Write-back form.**
  - These values are now kept as `"YYYY-MM-DD HH:MM:SS+00:00"`. Raw row saves write that text back, while Ruby `save` writes Sequel's `'YYYY-MM-DD HH:MM:SS.000000'`.
  - Raw saves: `WeeklyRow::save` ranking_update.rs:80-91, `TotalRow::save` live_avatar_items.rs:774-787.
  - Before this change these rows failed to decode in Rust.
  - Ruby reads both forms as the same instant.

### R48D-7 (low, new; CONFIRMED with Ruby): `raid_all_damage_check` fails where Ruby does not
- Rust achievement.rs:1940-1944 decodes `created_at` of **all** of the avatar's `profound_logs` through `DbTime`, then filters in memory.
- Ruby achievement.rb:2098:
  ```ruby
  ProfoundLog.filter(avatar_id).select_append{sum(damage)}.filter{created_at > inv.created_at}.all.first
  ```
  - The filter runs in SQL.
  - It returns one aggregate row, and only that row's bare `created_at`/`updated_at` are converted.
- Measured: one old log with `created_at='2026-01-01 00:00:00 XYZ!'` plus two valid later logs. Ruby gives sum 18, and the progress is saved. Rust's fetch fails, so the achievement check errors.
- The same holds for a bad `updated_at` on a non-selected row: Ruby is fine, Rust does not read `updated_at`.
- The failure point relative to side effects is the same in both (before `inv.progress` is saved).
- Residual, not new: Ruby `i.created_at > check_at` with a NULL `created_at` raises NoMethodError (avatar.rb:391/403). Rust `is_some_and` gives false (achievement.rs:2155).

### Callers of the failing load: same point and side effects
For the annotated loads, the point of failure matches Ruby's model load:
- **Players:** `Player::find`/`find_by_name`/`auth_off_all`/`logout_all`.
  - All rows are fetched before any save, as Sequel `all{}` (`_all`) does.
- **Avatars:** `LiveAvatar` `Row`/`refreshed_row`.
- **Inventories:** `inventories`/`reload_inv`, and the post-insert re-read, which is Ruby's `_save_refresh`.
- **Profounds:** `profounds` by id / hash / list.
- **Rankings:** weekly and total ranking rows.
  - The ranking update does `get_order_ranking_id` + `cache::set` before the load in both.
  - Ruby can raise earlier on `match_logs`, which Rust does not check (R48D-5).
- **Exceptions:** R48D-5 (Rust does not fail where Ruby does) and R48D-7 (Rust fails where Ruby does not).

## Coverage stats
- Diff: 17 files, 15 in scope (net.rs and bin/unlight-probe.rs excluded). All in-scope hunks were read.
- Claimed fixes: 3. Verdicts: 1 FIXED (N47-2), 2 PARTIAL (N47-6, N47-5 row-load), 0 NOT FIXED.
- New or residual findings: 0 high, 0 medium, 7 low (R48D-1 … R48D-7).
- Ruby comparison runs:
  - **DST:** 751,974 strings across 6 main TZ, plus 7 irregular zones (~396k strings) and 2,376 overlap abbreviation samples.
  - **Non-standard strings:** 720 × 6 TZ.
  - **Fuzz:** 30,000 × 2 TZ.
  - **`DbTime`:** 3,345 stored values × 3 TZ.
  - **memcached limit:** 4 key lengths × 5 sizes with Ruby, 10 Rust `set_sized` runs, and 2 stale-value runs.
- Memory: nothing from memory was used.
