# r47-D: recheck of 958e7bd..e8f9407 (3 commits, 23 files, +984/-195)

## Method
- I read every hunk of `git diff 958e7bd e8f9407` next to the Ruby original (app/server/src).
- I extracted the e8f9407 tree with `git archive` into scratch (r47/new). The repo was not modified and no branch was moved.
- I built a scratch harness crate (r47/h) that links the real `unlight-server` lib at e8f9407. It calls `db::marshal::json_size`, `load_rows` + `model_array_size`, and `time::parse`. Note: `fixtures/schema.sql` was extracted only because the lib embeds it with `include_str!`. I did not read it.
- Ruby oracles used Ruby 2.7.8 with Sequel 4.49 and sqlite3 1.3.13 (gemhome):
  - The time oracle loads the constants.rb:412-465 patch verbatim and calls `DB.to_application_timestamp(s)`.
  - The ranking oracle uses the real ProfoundInventory `set_schema`, the same plugins and the `.filter(...).exclude(...).order(Sequel.desc(:score)).all` call.
  - Marshal sizes come from `Marshal.dump(...).bytesize`.
- I also used Dalli 2.0.5 against a scratch memcached 1.6.24 on port 11297, which is stopped now.
- Blindness rules were followed (no tests/ directories, fixtures, compare/legacy tools, .md files or commit messages). Parity comments were ignored.

## Scope and coverage table

| Claimed fix | Rust @e8f9407 | Ruby | Verdict |
|---|---|---|---|
| r43 D-N1 casablanca `rand(0)` Float; status values become `Num` | chara.rs:72-834, feats.rs:441-480, feats1/2/3.rs, passives.rs, feats1.rs:1856-1866 (`rand_num`), 1889 (`/ 3`) | chara_card.rb:10599-10613, 26168-26178 | FIXED (side note N47-4) |
| r43 D-N2 `cs_quest_next_land` uses `@player.current_avatar` | quest.rs:86-125, 365-378, 473, 498 | quest_controller.rb:141-185; player.rb:350-361; cpu_card_data.rb:95-113 | FIXED |
| r43 D-N3 listener-less `energy_use` | live_avatar.rs:215-217; live_avatar_quest.rs:607-609; quest.rs:98, 256; lobby.rs:873 | avatar.rb:1653 `@event.use_energy_event(false) if @event` | FIXED |
| r43 D-N4 reward gems through f64 | live_avatar_duel.rs:113-124, 297 (`set_gems_i`) | avatar.rb:1533-1539; reward.rb:217 | FIXED |
| r43 D-N5 coin clamp | live_avatar_items.rs:139-143 (unchanged) | avatar.rb:2453-2472 | Not changed, but no observable difference (see below) |
| r43 N6 `Slot::setn` stores an equal Float | combine.rs:318-325 | combine/slot setters `@x != n` | FIXED |
| r43 R43A-1 `room_friend_check` rawstr | matching.rs:1723, 1819 | match_controller (`sc_room_friend_info(room_id, ...)`) | FIXED |
| r43 R43B-1 raid ranking Marshal size | profound.rs:42-44, 1535-1548; marshal.rs (whole file); cache.rs:252-315 | profound_inventory.rb:503-510, 467-469; Dalli server.rb:272-293 | FIXED for real data (residual N47-3) |
| r44 A44-1 watch command list size | watch_duel.rs:72-77 + marshal::json_size | watch_duel.rb:82-120; duel_controller.rb:1636-1644 | PARTIAL (N47-1) |
| r44 A44-2 raid comment cache size | profound.rs:2007-2022, 2063, 2098 | profound_comment.rb:46-85 | FIXED |
| r44 F1 `all_equiped_parts_check` columns | avatar.rs:853-882 | avatar.rb:888-892 + setters + save_changes | FIXED |
| r44 F2 `send_avatar` columns, xmas full `save` | live_avatar_quest.rs:180-207 (`save_full`), 1529, 1551-1565 | avatar.rb:4816-4818, 4848; avatar_quest_inventory.rb schema | FIXED |
| r44 F3 detach clamp back to the old value still writes | avatar.rs:716-760 | avatar_part.rb:177-228 | FIXED |
| r44 F4 vanish/`quest_all_out` column sets | avatar.rs:574-598, 669-712 | part_inventory.rb:76-115; avatar_quest_inventory.rb:57-67; avatar.rb:3456-3460 | FIXED |
| r45 R45A-1 DST-gap reading | time.rs:70-104 (`local_wall`, `local_instant`), 138-187 | constants.rb:412-465; sequel timezones.rb:131-146 | PARTIAL (N47-2) |
| r45 R45A-2 non-standard strings | time.rs:106-187 | same | PARTIAL (N47-5) |
| r45 R45B-1 debug role from negotiation | quest.rs:1242, raid.rs:1352; session.rs:168-195 | duel_controller.rb:136; ulserver.rb:156; player.rb (no refresh in Quest/Raid) | FIXED |

## Claimed fixes: evidence

### Casablanca / Float status: FIXED
- Rust feats1.rs:1861 is now `let up = self.rand_num(p) + 1;`. With pow 0 this gives `Num::F(float + 1)`, drawn from the same generator as Kernel `rand(0)`.
- `set_state` clamps with `Num::min(9)`, which matches Ruby `state[0] = 9 if power > 9`:
  - 9.5 becomes the Integer 9.
  - A Float 9.0 stays 9.0.
- I checked that integer behaviour is unchanged. For `Num::I` operands, `Num` gives the same results as the old i64 code:
  - `+ - *` and comparisons with i64 are the same.
  - `/` floors, as Ruby does. The only `/` on a status value is madripool `status[MOVE_UP][0] / 3`. It used `div_euclid(3)`, which equals floor for divisor 3.
- I checked every `.to_i()` added on a status value. They are all on turn values (`[1]`): curse cap (chara.rs:597), bless (609), BLESS add (feats2:507), dead-count `upd` (feats2:1136), `buff_foe(...,9,t)` (feats2:1600), sacrifice (feats2:1860), evil eye (feats2:1996/2006), black arts (feats3:517). Nothing writes a Float into a turn, so these are exact.
- Packets: event args now carry `v.v()`, which is `V::F` for a Float.
  - `val()` packs a Float with `float_to_i` (duel_ctrl.rs:123-135), as `pack('N')` does.
  - Watch JSON records the Float (`jv` → `J::from(f64)`), as Ruby records the Float.
- No status value reaches a `to_s` path. The services touch status only via events (grep: data.rs:351 is unrelated; ai.rs:513 reads a turn).

### D-N2: FIXED
- `current_avatar_info` (quest.rs:107-125) takes the deck cost from `@player.current_avatar`, which is either the same object (`avatar_is_current`) or the Player's own cached avatar (`ensure_player_avatar`, ORDER BY id).
- With `session.player == None`, Rust skips the allocation (`cpu_deck_id(..., None)`). It then bails `undefined method 'current_avatar'` in `start_quest_duel`. That happens after the `CpuCardData` lookup and `floor_count_check`, and before the decks are read, which is the order Ruby evaluates `MultiDuel.new(@player.current_avatar, ...)`.
- The duel name now comes from the same source.

### D-N3: FIXED
- `energy_use` skips `use_energy_event` when `no_event` is set.
- `no_event` is set for the Player's own quest avatar (quest.rs:98) and cleared when that object becomes `@avatar` (quest.rs:256).

### D-N4: FIXED
- `RewardEffect::Gems(i)` now calls `set_gems_i`, which refreshes and then does exact i128 `g + i`. It saves only on a change, which matches Sequel `save_changes`, where Integer + Integer keeps the class.

### D-N5: unchanged, and not a difference
- The clamped value is used only by `use_coin`'s `0..u` loop.
- A negative Bignum spends nothing in both: Ruby `n.times` does nothing; Rust clamps to i64::MIN and the range is empty.
- A positive Bignum cannot pass the earlier `<= coins.len()` check.
- So the clamp cannot be observed.

### R43A-1: FIXED
- `sc_room_friend_info(rawstr::encode(&room_id), ...)`. `Writer::string` decodes it back to the original bytes.

### R43B-1: FIXED for data Ruby or Rust actually writes
- From 2000 ranked rows up, Rust reloads `SELECT *` with the same filter and computes `Marshal.dump(Array<ProfoundInventory>)`. It raises Dalli's "Value too large" before `rank_cache_set(all)`.
  - Ruby raises at the same point: after `.all`, before `all_id`/`create_arrow`.
  - A nil key skips the check, as Ruby's `if key` does.
- Marshal emulator vs real Ruby:
  - Sizes matched exactly for 300- and 400-row tables. The data mixed:
    - nil avatar_id;
    - Fixnum/Bignum boundaries: ±2^30, 2^31, 2^62-1, 2^63-1, -2^63;
    - true/false/nil booleans;
    - UTC Times with microseconds, and a NULL created_at.
  - It also matched under TZ=UTC, America/Los_Angeles and Asia/Tokyo, and for stored `...Z`, `+09:00`, no-fraction and `.5` strings. Example: 29270 = 29270, and 14456 = 14456 in every TZ.
- `json_size`:
  - 0 mismatches against Ruby on 12,000 random nested values: Hashes with Symbol keys, Arrays, UTF-8, multibyte, invalid-UTF-8 (rawstr), `"`, control-character and 130-byte strings, Integers ±1..2^63, and 25 Floats including -0.0, subnormals, 1e300, 1e15/1e16, 1/3 and repeated flonums (links).
  - It also matched a 70,000-entry list (4,858,854 bytes), so large link indices are handled.
  - My harness gave one Float mismatch (3.0e-308), but that came from serde_json's re-parse of the literal, not from `json_size`. The production paths size in-memory values, and comments carry no Floats.

### A44-2: FIXED
- `comments_ruby_size` sizes `[{:id,:a_id,:comment,:a_name}, ...]`.
- In Ruby every String in the list is a fresh object:
  - DB rows are fresh.
  - `set_comment` uses `ret.comment`/`ret.name` after Sequel's `_save_refresh`.
  - The cached part comes from `Marshal.load` of a dump without links.
  - So there are no links, and the strings are UTF-8 (`E true`), which matches `json_size`.
- Hash key order only reorders the symbol table: every index stays below 123, so it is 1 byte.

### F1-F4: FIXED
- **F1:** a per-column UPDATE for only the changed columns.
- **F2:** `send_avatar` writes only the changed columns among before_avatar_id/avatar_id/status. The xmas replacement uses `save_full`, which writes all 12 non-pk columns of avatar_quest_inventory.rb's schema plus `updated_at = now`, as Ruby's `ai.save` does.
- **F3:** the condition `*slot != Some(raw) || raw != val` reproduces Sequel's change flag for the `+=` and then the clamp.
- **F4:** `clear_all(false)` and `vanish_part` write exactly the columns whose in-memory value changes. If none change, they write nothing (and no `updated_at`).

### R45B-1: FIXED
- Both Quest and Raid read `p.role` from the Player loaded in `Session::negotiation`.
- Ruby's Quest/Raid controllers never refresh `@player`. The `refresh` in `login_bonus_set`/`logout` is not on this path.

## Findings (new or residual)

### N47-1 (low, PARTIAL A44-1; CONFIRMED): the watch command size still differs from Ruby's Marshal size
`json_size` assumes every value is a fresh object built from JSON. Ruby's `@act_command` differs in three ways:
1. **Constant strings are linked.**
   - Ruby duel_controller.rb:1155/1158/1170/1173 passes the constants `DUEL_NAME_PL` / `DUEL_NAME_FOE`, which are the same String object every time. Marshal writes the string once and then a 2-4 byte link.
   - Rust duel_ctrl.rs writes the string each time.
   - Measured: 3,000 `duel_message` commands give Ruby 165,029 bytes and Rust 207,015.
2. **Negative Integers are wrapped to u32.**
   - In Rust, `jvals` (duel_ctrl.rs:303-315) is built from packet `Value::Int(v as u32)` (duel_ctrl.rs:114-116).
   - The determine-move args `ret[@no+2]` / `ret[@foe+2]` are `get_direction * move_point.abs`, which is negative when moving forward (entrant.rb:1196-1208). In Rust they become 4294967295 etc.
   - Marshal size is 7 bytes (Bignum) against Ruby's 2. One record measured Ruby 130 bytes and Rust 135.
   - This happens on almost every turn.
   - Float move points are truncated in the same way, and `jvals` strings go through `from_utf8_lossy`.
3. **The net effect is that Rust's size is always at or above Ruby's.**
   - Rust raises "Value too large" (and the duel engine stops) a few dozen to hundreds of commands before Ruby would.
   - It still needs a watched duel with roughly 15k recorded commands, as in r44.
- Triggering scenario: a watched PvP duel lasting many turns, plus a scripted client spamming `cs_card_rotate`.
- Confidence: high.

### N47-2 (medium where the server TZ has DST; PARTIAL R45A-1; CONFIRMED): the DST-gap correction only works for whole-minute values
- `local_wall` (time.rs:74-90) steps the wall time forward in whole minutes. It then reads the offset "before" at `t.naive_utc() - 1s` for the first valid minute.
- When the stored value has non-zero seconds, that point is already past the transition, so `after - before == 0` and the value is returned unchanged.
- The exact gap start (e.g. LA `02:00:00`) is not seen as a gap by chrono, so it is also returned unchanged.
- Ruby `Time.local` + `getutc + utc_offset` moves every gap value forward.
- Dense test (every minute × seconds {0,1,30,59}, on the 2026 transition days):

| TZ | gap samples | Rust wrong |
|---|---|---|
| America/Los_Angeles | 240 | 181 |
| Europe/London | 240 | 181 |
| America/Santiago | 240 | 181 |
| Australia/Lord_Howe (30-min gap) | 120 | 91 |

- Overlap (fall-back) samples all match.
- Examples, as Ruby / Rust:
  - LA `2026-03-08 02:29:59`: 03:29:59 / 02:29:59
  - LA `02:00:00.123456`: 03:00:00.123456 / 02:00:00.123456
  - Lord_Howe `2026-10-04 02:29:59`: 02:59:59 / 02:29:59
- Stored values almost always carry seconds and microseconds (`Time.now`), so most of r45's effects remain:
  - recovery time
  - quest find time
  - part and sale end
  - raid end strings
  - achievement end_at
  - ranges
  - `save_full` re-writing a shifted find_at
- Only minute-aligned operator values (e.g. `2026-03-08 02:30:00`) are now correct.
- `local_to_utc` callers use fixed dates outside any gap, so they are unaffected.

### N47-3 (low, UNREACHABLE with data either side writes; CONFIRMED in code): the ranking Marshal emulator types columns by storage class, not by Sequel's conversion
- marshal.rs:315-345: an INTEGER-declared column holding REAL/TEXT becomes Float/String in Rust. Sequel's sqlite adapter (adapters/sqlite.rb:35-37) calls `to_i`.
- Measured differences, Ruby / Rust:
  - `deck_idx = 1e300` (Ruby: a huge Bignum): 31429 / 29355
  - `reward_state='abc'`: 29270 / 29430
  - `btl_count=1.5`: 29270 / 29273
  - datetime with a 7-digit fraction (Rust adds nano ivars; the patch truncates to µs): 14456 / 15425
- Numeric/date/time declared types are not modelled either.
- Ruby typecasts on assignment, so neither server writes such values. They need hand-edited rows, and only matter at 2000 rows or more.

### N47-4 (informational, UNREACHABLE): a Float status reaching a raid boss buff is truncated
- raid.rs:550 takes `at(&ret,3).i()`, and `BossBuff.value` is i64.
- Ruby `set_boss_buff` caches the Float value, and later `set_state_raid` restores it as a Float.
- This needs a Float status (casablanca pow 0) copied onto the boss by an `on_buff_event(false, ...)`. MOVE_UP is not in renovate's bad-status list, and shipped pow is at least 1.
- This is a new consequence of the fix: before it, status was never a Float.

### N47-5 (low, PARTIAL R45A-2; CONFIRMED): many non-standard strings still parse differently
- Rust now matches Ruby for `+09`, `+0900`, `+09:00`, ` +0900`, `-00`, `Z`, ` UTC`, ` GMT`, ` UT`, non-host abbreviations such as JST/CET/AEDT, `dd/mm/yyyy`, `yyyy/mm/dd`, minute and date-only forms, compact `yyyymmddThhmmss`, 7-9 fraction digits, padding, and `t...z` (raise).
- Still different. Ruby result / Rust result in TZ=UTC unless noted:
  - **Out-of-range components that the relaxed regex accepts:** Ruby normalises them through `Time.local`/`Time.utc`, Rust gives None (nil):
    - `2026-02-30 00:00:00` → 03-02 / None
    - `2026-02-29 00:00:00` (2026 is not a leap year) → 03-01 / None
    - `2026-04-31 10:00:00` (also with `Z` and `+09:00`) → 05-01 / None
    - `2026-12-05 24:00:00` → next day / None
    - `23:59:60` → next day / None
  - **Time::ZoneOffset abbreviations:** Rust treats them as host-local time.
    - `09:00 EST` → 14:00 / 09:00
    - `09:00 PST` → 17:00 / 09:00
    - `09:00 PDT` → 16:00 / 09:00
    - EDT: under LA, `12-05 09:00 EDT` → 13:00 / 17:00
    - Lowercase `cst` → 15:00 / None
    - `utc` → 09:00 / None
  - **Host DST abbreviation:** London `09:00 BST` → 08:00 / 09:00.
  - **Military letters:** ` A` → 08:00 / None; ` M` → 12-04 21:00 / None; ` Y` → 21:00 / None.
  - **Offset variants:** Rust gives None for all of these. Ruby (one example per form):
    - `+9` → 09:00 (offset ignored)
    - `+09:3` → 09:00
    - ` +09` → 00:00
    - `+09:00:00` → 00:00
    - ` GMT+9` / ` UTC+09:00` / ` JST+1` → 09:00
    - ` -05:00 EST` → 14:00
    - `... +0900 extra` → 00:00
    - `+09:00 JST` → 00:00
  - **Other forms:** Rust gives None for all of these. Ruby:
    - `20261205` → 12-05
    - `...09.` (trailing dot) → 09:00:09
    - `09:00 PM` → 21:00
    - `Dec 5 2026 09:00`, `5 Dec 2026` → 12-05
    - RFC 2822 `Sat, 05 Dec 2026 09:00:00 GMT`, ctime `Sat Dec 05 09:00:00 2026` → 12-05 09:00
    - `2026-12-05 09` → 09:00
    - `2026-339` → 12-05
    - `H30.01.01` → 2018-01-01
    - `09:00:00,5` → 09:00:00.5
    - `2026.12.05 09:00:00` → 12-05 09:00
    - `09:00:00` → today 09:00
- Strings Ruby rejects with Sequel::InvalidValue (`garbage`, `""`, `2026-12-32`, `24:30`, `23:60`) still give `None`. Callers treat that as nil instead of raising (e.g. achievement.rs:1247 `is_none_or`).
- Only hand-edited data is affected.

### N47-6 (low, new from the deflate change; CONFIRMED): memcached's own item-size refusal is gone
- Dalli 2.0.5 checks only the 1 MiB `value_max_bytes`.
- memcached 1.6.24 (default `-I 1m`) also refuses values a little below that once the key and item header are counted. With key `unlight:watch_duel_command:abc`:
  - Marshal sizes 1,048,519, 1,048,549 and 1,048,571 raised `Dalli::DalliError: Response error 3: Value too large`.
  - 1,048,479 was stored.
- Rust `set_sized` passes the 1 MiB guard and then deflates the JSON (cache.rs:263-288 `pack_body` once the body reaches 1e6 bytes), or stores a short JSON body as is. memcached accepts it.
- So for a Ruby size in roughly (1,048,48x, 1,048,576] Ruby raises and Rust stores. That applies to the watch command list, the comment list and the ranking `all` entry.
- The window is about 100 bytes wide, so this is reachable only at the exact boundary.

## Coverage stats
- Diff hunks: all 23 files read. Claimed fix items: 17 (r43: 7 + N6; r44: 2 + F1-F4; r45: 3).
- Verdicts: 13 FIXED (one of them, R43B-1, with an unreachable residual), 3 PARTIAL (A44-1, R45A-1, R45A-2), 0 NOT FIXED. D-N5 is unchanged but not an observable difference.
- New or residual findings: 0 high, 1 medium (N47-2), 4 low (N47-1, N47-3, N47-5, N47-6), 1 informational (N47-4).
- Ruby comparison runs:
  - 12,000 fuzz values plus 2 large lists for `json_size`;
  - 8 ProfoundInventory tables for the ranking size;
  - 642 strings × 6 TZ plus 8,748 transition samples × 4 TZ for time parsing;
  - 5 Dalli/memcached boundary sets.
