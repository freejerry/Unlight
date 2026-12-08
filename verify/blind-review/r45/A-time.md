# R45-A: time and date arithmetic (second pass, after r17/A-time.md)

Code at 958e7bd (exported to scratchpad/r45a/rs). Ruby 2.7.8 with real Sequel 4.49.0 and sqlite3 1.3.13, using the app's own monkey patch (constants.rb:412-465, copied verbatim to r45a/patch.rb). Rust behaviour was checked by compiling `time::parse` / `time::local_to_utc` verbatim against chrono 0.4.45 (scratchpad/r45a/chk). Experiments: r45a/t1.rb (DST read-back), r45a/t2.rb (non-canonical strings), `chk now` (local zone).

r17/A-time.md already traced about 95 sites. This round re-checked those sites against the code changes since fd2d3b3, and went deeper into three areas: the zone and DST semantics of the read path, local-zone resolution, and parsing of non-canonical strings.

## (A) Sites traced

### Machinery (re-derived with real libraries)
| Item | Ruby | Rust | Status |
|---|---|---|---|
| Application, database and typecast timezone | `Sequel.default_timezone = :utc` (constants.rb:395) | UTC everywhere | same |
| Write literal | `getutc`, then `'%Y-%m-%d %H:%M:%S.%06d'` with no offset (sqlite `supports_timestamp_timezones?` is false). Verified under UTC, LA, Tokyo and London: `Time.local(2026,3,8,3,30)` gives `'2026-03-08 10:30:00.000000'` under LA. | `time::format` `%Y-%m-%d %H:%M:%S%.6f` of UTC | same |
| Read: string with no offset | Patched `relaxed_rfc3339` calls `Time.local(fields)`, then `convert_input_timestamp` does `v2.getutc + v2.utc_offset` (timezones.rb:140-144) | Fields taken as UTC (`NaiveDateTime`) | **DIFF in DST-gap hours, see F1** |
| Read: string with an offset, "Z" or " UTC" | offset applied, `Date._parse` has `:offset`, so v2 is used as-is and then `getutc` | offset applied, or " UTC"/"Z" stripped | same |
| Read: non-canonical or garbage string | `Time.parse` fallback, or `Sequel::InvalidValue` raised | several chrono formats, otherwise `None` | DIFF, operator data only, see F2 |
| Local zone (`Time.now.to_s`, `Date.today`, `Time.now.min`, `Time.local`) | glibc via TZ / /etc/localtime | `chrono::Local` | same. Checked TZ=UTC, Asia/Tokyo, Asia/Kolkata (+0530), `JST-9`, `:Asia/Tokyo`, `<+09>-9`, EST5EDT, `UTC0`, an empty TZ, an unset TZ, a bogus zone and a trailing space: identical offset strings and dates in every case. |
| `Time.local` in a DST overlap | the later (standard-time) instant | `.earliest()` in chrono 0.4.45 also returned the standard-time instant for LA 2026-11-01 01:30 and London 2026-10-25 01:30 | same (observed) |
| `Time.local` in a DST gap | moves forward (LA 2026-03-08 02:30 → 10:30 UTC) | `local_to_utc` returns the naive value as UTC (02:30 UTC) | DIFF, unreachable: callers pass only constants, and none of them fall in a gap (see N1) |
| `Time - Time` Float, `to_i` truncation, Float `divmod` floor | | `secs`, `secs_trunc` (truncates toward zero), `float_divmod`, and `created_days_check` now `div_euclid` on microseconds | same. r17 F1 is fixed at achievement.rs:1958-1961. |

### Sites re-checked at 958e7bd (everything r17 listed, plus the following)
| Ruby | Rust | Status |
|---|---|---|
| player.rb:253 `login_bonus_set` (UTC yday plus `+86400 <`, LOGIN_BONUS_OFFSET_TIME = 0) | lobby.rs:321-342 | same. Year change and leap day behave the same, because chrono `ordinal()` equals Ruby `yday`. |
| lobby_controller.rb:887/961 local constants | lobby.rs:366/375 `local_to_utc` | same (constants are not in a gap) |
| lobby_controller.rb:931 tag init, :948 xmas part | — | dead (TAG/XMAS flags false) |
| item_inventory.rb:63/66 `use_at`, then before_save `updated_at` | live_avatar_items.rs:425-432 (two clock reads in the same order) | same |
| lot_log.rb:59 (single `t` for both stamps) | live_avatar_items.rs:950-959 | same |
| quest_clear_log.rb:104 (single `t`) | live_avatar_quest.rs:1362, avatar.rs:614 | same |
| ulserver.rb:294 `@db_connect_prev_check_time` | — | log only |
| avatar.rb:2070/2084 `start_at`/`fin_at` in `send_profound_friends` | — | unused locals |
| profound.rb:74 / srp.rb:65 `Time.now.to_s` (local `%Y-%m-%d %H:%M:%S %z`, never "UTC", because `Time.now` is not utc? even under TZ=UTC) | profound.rs:437-445, unlight-srp lib.rs:193 | same (verified the strings byte-for-byte under 6 zones) |
| `%a %b %d %H:%M:%S %Z %Y` packet strings | achievement.rs:444, live_avatar_profound.rs:86-90 (literal "UTC") | same for values read from the DB or created in memory. Both are UTC Times in Ruby. The value differs under F1. |
| avatar.rb:2978 `quest_time_go` / aqi.rb:130 `shorten_find_time` (reads find_at, then writes back `find_at - min*60`) | live_avatar_quest.rs:1683-1700 | same, except under F1 (the shifted value is persisted) |
| `*::data_version` (`updated_at.to_i % MODEL_CACHE_INT`) | model.rs:12-26 (`rem_euclid`) | same, except under F1 |
| avatar_apology.rb:79 `Time.new(y,m,d)` keys | achievement.rs:751-800 | same (only date ordering and merging, which a midnight gap does not change) |
| achievement.rb:221 `get_end_at` (`split(":")`, DateTime + n, `Time.gm`) | achievement.rs:523-537 (`splitn(2)` + `ruby_to_i`) | same ("1:2:3" gives 2 in both, "" gives type 0) |
| match.rb:19 `Time.now.to_i + rand(1024)` | matching.rs:765 | same |
| avatar.rb:128/141 Clamps (`((now-lct)/I).to_i`) | live_avatar_money.rs:516 (ms then integer `/`) | same for both signs (both truncate toward zero) |
| `quest_log.created_at.to_i` | live_avatar_quest.rs:518 `timestamp()` (floor) | same (`Time#to_i` floors) |
| schema: 168 `datetime` columns, none with a default except profound.finish_at (nil) (r16/schema.tsv) | | no NULL-default surprises |

## (B) Findings

### F1. Ruby misreads every stored timestamp whose UTC wall-clock digits fall in the host zone's DST spring-forward gap: it reads them one hour late. Rust reads them exactly. Medium, CONFIRMED with real Sequel; whether it is reachable depends on the deployment zone.
(This is the "R1 residual" that r17 noted only for constants. It also applies to every DB read, which makes it reachable in normal play.)

- Ruby read path, constants.rb:447 (`self.local(year, mon, day, hour, min, sec, usec)` for a string with no zone), then Sequel timezones.rb:142:
  ```ruby
  v2 = v2.getutc + v2.utc_offset if input_timezone == :utc
  ```
  For a wall time in the local gap, `Time.local` normalises it forward to the post-transition offset, so `getutc + utc_offset` lands one hour later.
- Rust time.rs `parse`: `NaiveDateTime::parse_from_str(...)`, which takes the fields as UTC with no zone involved.
- Verified (r45a/t1.rb). The value `'2026-03-08 02:30:00.123456'` is stored and read back through the model:
  - TZ=America/Los_Angeles: `2026-03-08 03:30:00.123456 UTC`
  - TZ=Europe/London, `'2026-03-29 01:30:00'`: `02:30:00 UTC`
  - TZ=UTC or Asia/Tokyo: exact
  - Fall-back (overlap) values are exact in every zone.
- Affected window: stored UTC strings whose date and hour equal the local gap. Examples:
  - LA: `YYYY-03-<2nd Sun> 02:xx`, the instants Saturday 18:00–18:59 PST.
  - London: last Sunday of March `01:xx`.
  - Berlin/Paris: last Sunday of March `02:xx`.
  - Sydney: first Sunday of October `02:xx`.
  - Zones whose gap is at midnight, such as America/Santiago in September: `00:00:00`, which is exactly where every DAY-type achievement `end_at` is stored.
  - UTC, JST, CST (China) and KST: never.

  The window covers both values written during that hour and future values (now + duration) that land in it.
- Reachable consequences, all in normal play in a DST host zone, about one hour per year:
  1. **Energy**, avatar.rb:1611-1630 and :1699-1709, against live_avatar.rs:563-640. `last_recovery_at` is read one hour late.
     - `get_next_recovery_time` treats it as being in the future: it rewrites `last_recovery_at = now` and sends a full interval. Rust sends interval minus the elapsed time.
     - `energy_recovery_check` computes `t` 3600 s too small, so it recovers fewer points, then persists `now - rem` from that wrong `t`. The loss is permanent.
  2. **Quest find time**, aqi.rb:121 `Time.now.utc > find_at`. A quest whose `find_at` lands in the window is found one hour later in Ruby. `quest_find_time_list_str` and `quest_time_go` packets carry +3600. `shorten_find_time` writes the shifted value back, which makes it permanent.
  3. **Parts**, part_inventory.rb:101 `work_end?` and :117 `get_end_at`. A part whose `end_at` falls in the window expires one hour later in Ruby, and the remaining seconds in `parts_end_at_list_str` / equip packets are +3600.
  4. **Sale**, avatar.rb:4860-4902 `sale_limit_at`. The sale runs one hour longer, and the rest time is +3600.
  5. **Profounds**:
     - `close_at`: `is_vanished?` and the losstime are one hour late.
     - `finish_at <= now` (`is_finished?`) is one hour late.
     - `send_prf_info` `close_at_str`/`created_at_str` packet strings show the shifted hour.
     - SQL filters that compare against `now` are unaffected.
  6. **Achievements**:
     - `achievement_inventories.end_at`: `is_end` and `check_time_over?`, and the end_at strings in packets (avatar.rb:3984/4204/4343/4353/4415).
     - `week_record_check` (`records[-1].end_at`): with midnight-gap zones, daily chains roll over one hour late.
     - `raid_all_damage_check` / `get_rare_card_check` literalise `inv.created_at` read from the DB, so their SQL lower bound moves one hour later and drops logs or cards from that hour.
     - `created_days_check` (`avatar.created_at`).
  7. **Players**: `logout`/`count_total_time` uses `logout_at - login_at`, so a login in the window adds 3600 s less to `total_time`. The `login_at + 86400 < now` test in `login_bonus_set` moves by one hour. The yday test is unaffected, because the date never changes.
  8. **Master data**: `data_version` (`updated_at.to_i % 10_000_000`) is +3600 when the newest row was updated in the window, so the client cache version differs.
- Confidence: the library behaviour is CONFIRMED by experiment. The game consequences are traced from code. Not reachable if the deployment runs in UTC or Asia/Tokyo (the likely production setting). Reachable once a year otherwise.

### F2. Non-canonical stored strings: Rust `time::parse` diverges from Sequel. Low, CONFIRMED, operator data or manual edits only.
- Verified with r45a/t2.rb and the compiled `parse`. Each row gives the Ruby result, then the Rust result:

  | Stored string | Ruby | Rust |
  |---|---|---|
  | `"…09:00:00+09"` (hour-only offset, accepted by the relaxed regex `[+-]\d\d(?::?\d\d)?`) | `00:00 UTC` | `None` |
  | `"… JST"`, `"… GMT"`, `"…-00"` | a Time | `None` |
  | `"12/05/2026 09:00"` | 2026-05-12 09:00 | `None` |
  | `"…00.1234567"` (7 digits) | usec truncated to 123456 | keeps 123456700 ns, so comparisons and `secs` differ by under 1 µs |
  | `"garbage"` / `""` | raises `Sequel::InvalidValue` when the row loads, so the request fails | `None` (treated as nil and the request continues) |
- Rust and Sequel never write these forms. An operator would have to insert one: hand-edited master data, `event_start_at`/`event_end_at` of achievements, or scenarios.

### Notes (no reachable difference)
- **N1.** `time::local_to_utc` in a DST gap returns the naive value as UTC, while Ruby moves it forward (LA 2026-03-08 02:30: Ruby 10:30Z, Rust 02:30Z). Its only callers pass fixed constants: 2012-12-20 15:00, 2006-09-14 13:15, 2116-09-14 17:00, 2115-09-16 13:00, 2016-09-14 17:00 and 2016-09-28 13:00. None of them falls in any zone's gap, so this is UNREACHABLE.
- **N2.** `created_days_check` uses `num_microseconds()`, which truncates toward zero, while Ruby's `now` has nanosecond precision. A future `created_at` less than 1 µs ahead gives day 0 in Rust and -1 in Ruby. That is sub-microsecond, so not reachable in practice.
- **N3.** Ruby keeps nanosecond Times in memory after assignment until `refresh`, while Rust re-parses µs strings. This is the same sub-µs class as r17 N4.
- **N4.** `matching.rs:632` / `game.rs:370` use `time::now().second()` (UTC), while Ruby uses `Time.now.sec` (local). These are equal for every current zone, since all offsets are whole minutes.

## (C) Gaps
- I did not run either server. F1's game-level consequences come from code tracing on top of the verified Sequel read behaviour.
- I compared chrono and glibc local-zone resolution only on this host, whose /etc/localtime is UTC. A host with a non-UTC /etc/localtime and an empty TZ was not tested.
- I did not test a DST overlap or gap in zones with non-hour transitions (Lord_Howe) or historical LMT offsets with seconds.
- `import_csv_data` timestamps were not re-derived (as in r17).

## Counts
- Findings: 0 high, 1 medium (F1, deployment-zone dependent, CONFIRMED), 1 low (F2, operator data).
- 4 notes are unreachable or sub-µs. r17 F1 is fixed.
- About 110 time sites checked (r17's 95 plus about 15 more), with 0 reachable unported.
