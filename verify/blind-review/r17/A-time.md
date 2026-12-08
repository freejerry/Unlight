# R17-A: TIME (clock, stored timestamps, day boundaries, time zones)

Ruby: app/server (src, script, constants). Rust: server-rs/crates/unlight-server/src (time.rs and every caller).
Library behaviour was checked against the unpacked Sequel 4.49.0 and Dalli 2.0.5, with Ruby 2.7.8.

## (A) Sites traced

### Global machinery
| Ruby | Rust | Status |
|---|---|---|
| `Sequel.default_timezone = :utc` (constants.rb:395) plus the `Time.relaxed_rfc3339` / `Sequel.string_to_datetime` monkey patch (constants.rb:413-463). Strings without an offset are parsed with `Time.local`, then corrected by `getutc + utc_offset` (timezones.rb:133-148). | `time::parse` reads them as UTC, applies any offset, and strips " UTC"/"Z" | same, except in DST zones (residual R1) |
| Sequel literal for a Time: `'%Y-%m-%d %H:%M:%S.%06d'` after converting to UTC (verified: under TZ=Asia/Tokyo, `Time.local(2026,1,2,3,4,5)` gives `'2026-01-01 18:04:05.000000'`). `usec` truncates. | `time::format` `%Y-%m-%d %H:%M:%S%.6f` (chrono truncates nanoseconds) | same |
| `Time ± Float` (exact binary rational, then `usec` truncates) | `add_float_secs` / `sub_float_secs` (`float_micros_floor`) | same. Verified: `(t+1.9).usec == 899999`, `(t-1.1).usec == 899999`. At most 1 µs off when `now` carries nanoseconds (floor(a)+floor(b) vs floor(a+b)). |
| before_save `updated_at`, then before_create `created_at` (two clock reads) | `save_stamps` | same. Checked every model's hooks: chara_card_slot_inventory sets only `updated_at` in before_create (created_at stays NULL); Rust inserts only `updated_at` (duel_load.rs:699, achievement.rs:2340/2486). chara_record (unused) sets created_at. |
| `Float#divmod` | `time::float_divmod` | same |
| memcached TTL as a Float (`[ttl].pack('N')` truncates) | `cache::set(.., ttl as i64)`, sent to real memcached | same |

### Per-site
| Ruby site | Rust | Status |
|---|---|---|
| player.rb:251 `login_bonus_set` (`(A && B) \|\| C`, yday, `+86400 <`, nil login_at raises) | lobby.rs:319-341 | same (ordinal is 1-based in both, strict `<`, bail on nil before update) |
| player.rb:263 `update_login_at` | lobby.rs:327-340 | same |
| player.rb:225-273 `logout` / `count_total_time` (`logout_at = Time.now`, Float diff) | player.rs:627-700 | same. See S1: the earlier "Ruby stores a Float" finding is refuted. |
| player.rb:204 random sale yday (RANDOM_SALE_FLAG false) | player.rs:574-587 | dead in both, same |
| player.rb:556 `comebacked?` (COMEBACK_EVENT false) | player.rs:445 | dead, same |
| avatar.rb:1611 `energy_recovery_check` (Float t, divmod, second clock read for `now - rem`, Float remain sent as int) | live_avatar.rs:535-565 | same (truncation, `q > 0`, two clock reads) |
| avatar.rb:1645 `energy_use` (timer reset when at max) | live_avatar_quest.rs:563 | same |
| avatar.rb:1699 `get_next_recovery_time` (fix a future last_recovery_at, `.to_i`) | live_avatar.rs:477, avatar.rs:832 | same |
| avatar_quest_inventory.rb:110 `set_find_time` (`QFT_SET[t]` nil→[10], negative index, `*pow/100` integer) | live_avatar_quest.rs:799-803 (`ruby_index`) | same (pow ≥ 1, so `/` truncation equals floor) |
| avatar_quest_inventory.rb:121 `quest_find?` (strict `>`, nil raises) | live_avatar_quest.rs:911-914, avatar.rs:1010-1016 | same |
| avatar_quest_inventory.rb:130 `shorten_find_time` and avatar.rb:2978 `quest_time_go` (`.to_i`) | live_avatar_quest.rs:1631-1652 | same |
| avatar.rb:757 `quest_find_time_list_str` | avatar.rs:1026-1035 (`secs_trunc`) | same |
| part_inventory.rb:88 `activate`, :98 `work_end?` (strict `>`), :117 `get_end_at` (`.to_i`) | live_avatar_parts.rs:108-207, avatar.rs:648-650, regist.rs:56-68 | same |
| avatar.rb:788 `parts_end_at_list_str`, :865 equip `get_end_at` | live_avatar_parts.rs:362 | same |
| avatar.rb:4860 `get_sale_limit_rest_time` (`<=`, `.to_i`), :4875 `set_sale_limit`, :4887 `is_sale_time`, :4898 `can_sale_start` (`<=`) | live_avatar.rs:613-648, achievement.rs:1979-1986 | same |
| avatar.rb:4684 `clear_notice` SALE_START parse | live_avatar.rs:772-787 | same |
| avatar.rb:5087 `set_one_day_sale_start_check` (ONE_DAY_SALE_FLAG false) | data.rs:109, regist.rs:274 comments | dead, same |
| achievement.rb:221 `get_end_at` (DAY: UTC midnight + n days + offset 0; HOUR: n*60 s; split(":")) | achievement.rs:362-375 | same |
| achievement.rb:262 `check_expiration` (strict both ends) | achievement.rs:378-389 | same |
| achievement_inventory.rb:89 `is_end` (nil → true, strict `<`), :97 `check_time_over?` | achievement.rs:1366-1372, 1024-1042 | same (Rust reads the clock once; Ruby reads it twice, sub-µs) |
| avatar.rb:4094 `check_set_end_at_records`, :4113 `week_record_check` (DateTime+1, `Time.gm`, `+1` second, `check_end_at > next_end_at`, last index of the id) | achievement.rs:1376-1462 | same |
| achievement.rb:2111 `created_days_check` | achievement.rs:1742-1749 | DIFF, see F1 (unreachable in practice) |
| achievement.rb:2095 `raid_all_damage_check` (SQL string compare `created_at > literal`) | achievement.rs:1717-1741 (parsed-time compare in Rust) | same for every format Sequel/Rust write. A NULL on either side gives no rows in both. |
| achievement.rb:1904 `get_rare_card_check` (`CAST(created_at) >= literal`, nil → `>= NULL`) | achievement.rs:1793-1810 | same |
| avatar.rb:387/399 `item_count_later` | achievement.rs:1920-1937 | same for non-NULL values (L-note N2) |
| achievement.rb:1882 `get_data_csv_str` / avatar.rb:3984, 4204, 4343, 4353, 4415 `strftime("%a %b %d %H:%M:%S %Z %Y")` (UTC → "UTC") | achievement.rs:280-283, live_avatar_profound.rs:86-90 | same |
| avatar.rb:4030 `achievement_inventories_end_at_list_str` (precedence bug `ret << (x) ? .. : ""`) | — | dead (no caller) |
| avatar.rb:1868-1872 `send_prf_info` close_at / created_at strings | live_avatar_profound.rs:131-134 | same |
| profound.rb:68 `get_playing_prf` (`close_at > now` SQL) | profound.rs:386-395 | same |
| profound.rb:73 `make_profound_hash` (`Time.now.to_s` local "+hhmm") | profound.rs:433-449 | same |
| profound.rb:85/107 `close_at = now + ttl.to_f*3600` (fresh clock read after the hash) | profound.rs:446-449, 500-511 | same |
| profound.rb:177 `finish`, :189 `is_finished?` (`finish_at <= now`), :197 `is_vanished?` (`now > close_at + lt`), :226 `set_losstime` | profound.rs:536-614 | same |
| profound.rb:264 `set_boss_buff` (limit = now + turn*60, cache TTL ttl*3600 Float, reset TTL 1) | profound.rs:651-673 | same |
| raid_controller.rb:415/500/520 buff limits (`now <= limit`, `(limit-now).to_i`, packed as int) | raid.rs:259-285, 556-558 | same in every reachable case (N3) |
| profound_data.rb:87 `get_max_ttl` (string ORDER BY ttl DESC, Float, 30-day TTL) | profound.rs:220-230 | same |
| avatar.rb:2688 friend login border (`strftime('%Y-%m-%d %H:%M:%S')`, no fraction) | live_avatar_profound.rs:535-545 | same |
| profound_comment.rb:72 (`now - 300`, `created_at >`) | profound.rs:2025 | same |
| match_log.rb:157/180/216 start_at / finish_at / abort | match_log.rs:216-318 | same (Ruby assigns finish_at twice; the last read wins, sub-µs) |
| match_controller.rb:101/214 radder `time_limit` (`< 0`) | matching.rs:927, 1273 | same |
| matching.rb:57 hourly CPU spawn (`Time.now.utc.hour`, CPU_POP_TABLE all false) | — | dead, same |
| match.rb:19 room id `MD5((Time.now.to_i + rand(1024)).to_s)[0..10]` | matching.rs:692-693 | same |
| ulserver.rb:219 `regist_connection` (local `Time.now.min`), :253 `check_connection`, :263 `check_connection_sec` (`.sec`, `last_connect < now - 180`) | session.rs:87/124, auth.rs:76/107, game.rs:344-349/1603-1608, matching.rs:571-576/1760 | same |
| global_chat_controller.rb:211 `auto_create_prf` (`Time.now.utc.wday`) | global_chat.rs:206 | same |
| data_controller.rb:122 TV ranking gate `< Time.gm(2014,4,28)` | data.rs:371-373 | same (dead today) |
| lobby_controller.rb:887 `Time.local(2012,12,20,15)`, :961 EVENT_START_ITEM_SEND_CHECK_AT (local), TAG / XMAS (flags false) | lobby.rs:359-378 (`local_to_utc`) | same |
| avatar.rb:128/136 Clamps `get_last_check_time` / `get_num_of_retries` (local Time, `.to_i`) | live_avatar_money.rs:515-527 | same (truncation toward zero in both, ms vs ns irrelevant) |
| scenario.rb:162 `get_scenarios` (`start < t && end > t`, nil start → open) | scenario.rs:551-568 | same (Ruby reads the clock per row; sub-µs) |
| avatar_apology.rb:79 `Time.new(y,m,d)` (local) | achievement.rs:591-636 | same (keys only order and merge dates) |
| quest_log.rb:67 `created_at.to_i` | live_avatar_quest.rs:512-518 | same |
| `*.data_version` (`order(:updated_at).last`, `to_i % MODEL_CACHE_INT`) | model.rs:12-26 | same |
| weekly_duel_ranking.rb:130/211, weekly_quest_ranking.rb:130/214 (`Date.today - wday`, `Time.utc`), total_*_ranking.rb:89/107 (`Date.today - 30`) | ranking_update.rs:34-39, 118-120, 320 | same (local date, UTC midnight literal) |
| total_event_ranking.rb:180 (2116 local), avatar.rb:1592 (2115 local) | ranking_update.rs:34, achievement.rs:1828 | same |
| rule/event/event.rb:620/633 `:sec` durations | rule/event.rs:462-466, 538-542 | same formula. Known residual: the `w.now` snapshot (12-duel-core F9) |
| chara_card.rb:1182/1220 Harden/Absorp `Time.now.min` | passives.rs (local minute of `w.now`) | known (r2/14) |
| quest.rb / game.rb / raid.rb / watch.rb timers (0.3 s / 1 s / 60 s, EM PeriodicTimer re-arms after the callback) | ticks.rs, quest.rs:501-514, matching.rs:423-433 | same |
| Cache TTLs: penalty 600, abort cnt 7 d, cnt penalty 3 d, quickmatch 8 h, prf notice 3 d, playing hash 2 h, rank arrow 1 d, rank 5 min, prf ranking 60 s, help 10 d, quest IP 8 h | game.rs:68-71, matching.rs:75, profound.rs:65-71, ranking*.rs, global_chat.rs:29, live_avatar_quest.rs:411 | same values |
| reissue_request.rb (limit_at) | — | dead (no caller) |
| avatar_notice.rb:90 `get_massage_notice` | — | dead (no caller) |
| scripts: extend_limit / extend_parts_limit / extend_sale_limit (`Date.today - 1`), ranking_event_reward (2016 local), backup_db (`%y%m%d` local, Time#to_s "UTC" in the CSV) | scripts.rs:30-60, 293-311, 815, 862 | same |
| import_csv_data.rb:119 (`%Y-%m-%d %H:%M:%S %Z` stamps) | scripts.rs:648-790 | stops at `suffix.blank?` before that line in both (per the Rust note; not re-derived here) |
| debug_item_ins.rb:23 | — | operator debug script, not ported |

## (B) Findings

### F1. `created_days_check` uses truncation instead of floor for a negative age. Low, CONFIRMED code difference, practically unreachable.
- Ruby achievement.rb:2113-2115:
  ```ruby
  now = Time.now.utc
  days = (now - avatar.created_at).divmod(24*60*60).first
  ```
  This is `Float#divmod`, which floors: -0.5 s gives -1.0.
- Rust achievement.rs:1746:
  ```rust
  let days = (time::now() - created).num_seconds().div_euclid(24 * 60 * 60);
  ```
  `num_seconds()` truncates toward zero first, so -0.5 s gives 0 and -86400.5 s gives -1 (Ruby gives -2).
- When it triggers: only if `avatars.created_at` is later than the server clock. That happens if the clock is stepped back, or if another host with a fast clock wrote the row. Progress then becomes 0 instead of -1 (the record is stored as an Integer in both). For success_cond ≥ 1, the clear decision is the same. Positive ages give identical results.

### S1 (status change). The `total_time` Float/Integer finding is refuted: Rust's truncation matches Ruby.
- Earlier reports (01-net-auth F2, r2/01 and r4/A "STILL OPEN", SUMMARY M16) say that Ruby stores `total_time` as a Float, while Rust (player.rs:651) truncates it.
- Sequel 4.49 typecasts on assignment for an `integer` column: `typecast_value_integer` calls `Integer(value)`, which truncates a Float (misc.rb:512). `Model#[]=` then marks the column changed only if the value or class differs (base.rb:1460-1469), and the typecast value is an Integer.
- Checked by running real Sequel 4.49.0 + sqlite3 1.3.13 on Ruby 2.7.8: `p0.total_time += 3.7…` gives `3`, and `typeof(total_time)` is `integer`. The app does not set `typecast_on_assignment` anywhere.
- So Ruby stores the truncated Integer, as Rust does. Rust also skips the column when the truncated value is unchanged, which matches Ruby's change detection. Close that sub-item of M16.

### Notes (no behaviour difference, or unreachable)
- **N1.** Rust usually reads the clock once where Ruby reads it two or more times: `check_time_over?` (achievement.rs:1030), scenarios, finish_at being assigned twice, `get_scenarios` reading per row. These differ only within microseconds.
- **N2.** `item_count_later` / `raid_all_damage_check` with a NULL `created_at` on an item or the inventory: Ruby `nil > Time` raises (item path) or SQL `> NULL` (raid path). Rust treats the row as not later. The hooks always set `created_at`, so this is unreachable.
- **N3.** Raid buffs whose `:limit` is nil: Ruby would still run `set_state_raid` and `sc_buff_on_event` for a non-limit buff before raising on `nil - now`. Rust (raid.rs:268) raises before both. That is a real ordering difference, but `:limit` is only ever dropped by `update_boss_buff`, which has no caller. Unreachable.
- **N4.** Sub-microsecond: Ruby `Time.now` carries nanoseconds, while Rust differences go through microseconds (`secs`, `num_microseconds`). Truncating `.to_i` results cannot change from sub-µs truncation. Stored `now ± float` values can differ by at most 1 µs.
- **N5.** `TtlCache` (social.rs:326) is defined but no longer used.

## (C) Residual gaps
- **R1. DST host zones.** Rust treats a timezone-less stored string as UTC. Ruby builds `Time.local` and then corrects with `getutc + utc_offset`, which is off by one hour for wall times in a DST gap or overlap. `time::local_to_utc` returns the naive value as UTC when the local time does not exist, while Ruby's `Time.new` moves it forward. None of the shipped constants fall in a DST transition, and JST/UTC hosts have no DST.
- The duel `:sec` timer snapshot (`w.now`) and per-connection tick phase are already-known, low-severity items. They were not re-litigated here.
- `import_csv_data` was not re-derived beyond the Rust note that both stop before the stamp line.
- I did not run either server. The conclusions above come from code plus targeted Sequel/Ruby experiments.

## Coverage stats
About 95 distinct time sites in Ruby, all traced (the timestamp hooks of the roughly 70 models are counted as one site). 0 time sites are reachable and unported. Dead in both: reissue_request, get_massage_notice, achievement_inventories_end_at_list_str, cpu_room_update, the one-day sale, random sale, comeback, and tag/xmas. Findings: 0 high, 0 medium, 1 low (F1, practically unreachable), plus 1 status change (S1, the earlier total_time Float finding refuted).
