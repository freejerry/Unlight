# Round 61 / A: removal of extreme-case emulation (5bda131..origin/rust-backend)

Scope: c91b766, 9e48852a, cfa520fa, a5fe92eb (46 non-test files). Only game-logic differences on normal data and normal traffic are listed. Things the user has excluded (races, signals, malformed packets, NULL or corrupt DB values, odd time strings, bignums, 1 MB limits, empty session keys) are left out.

Checked with a scratch chrono 0.4.45 program, built from the same regex as the new `time::parse`.
- The standard Sequel strings `YYYY-MM-DD HH:MM:SS` and `.ffffff` (0, 1, 6 or 7 fraction digits) parse to the same UTC instant as before.
- They are written back as `%Y-%m-%d %H:%M:%S.%6N`.
- `strftime("%a %b %d %H:%M:%S UTC %Y")` gives Ruby's output, for example `Mon Jan 05 03:04:05 UTC 2026`.

## Findings

### 1. A watcher's name text no longer gets Ruby's `String#gsub` replacement escapes. LIKELY, low (medium for `\k<..>`)
- Ruby: `controller/duel_controller.rb:506,639,1187-1213,1313` and `controller/watch_controller.rb:930,940` call `DUEL_NAME_WATCH.gsub("__NAME__", avatar_name)`. Ruby reads the replacement string's escapes: `\0`/`\&` give the match, `` \` `` and `\'` give the pre- and post-match, `\\` gives `\`, `\1`-`\9` give "", and `\k<x>` raises IndexError.
- Rust now: `duel_ctrl.rs:310` `watch_name` is `js(DUEL_NAME_WATCH.replace("__NAME__", &name))`, and `services/watch.rs:1247` is `DUEL_NAME_WATCH.replace(...)`. The old code called `rule::num::ruby_gsub_str` (removed from num.rs) and panicked on `\k<`.
- Trigger: the client's avatar-name field (`view/scene/regist/NameInput.as:129`, restrict `^ 　",`) allows `\`, and the server does no character check (`Avatar.name_check`). Say an avatar is named `a\\b` or `x\0`. In any PvP duel, the initiative, battle-result, trap and state messages recorded for Watch (in the `watch_duel_command` cache) say `a\\bさん` where Ruby says `a\bさん` (or `x__NAME__さん`). Watchers see different text.
- With a name containing `\k<y>`: in Ruby, `gsub` raises inside the duel handler on every such phase, which also runs when nobody is watching because it only needs `avatar_names`. So the rest of that handler is skipped (for example `sc_entrant_trap_action_event` and `set_cache_act_command` at :1196). Rust now carries on and sends everything.
- Whether this counts as "normal" data depends on accepting backslash names. The client permits them.

### 2. A host time zone with DST changes how stored times inside the spring-forward hour are read. CONFIRMED in DST zones; NOT A DIFF under JST or UTC
- Ruby: Sequel 4.49 with `Sequel.default_timezone = :utc` and the `relaxed_rfc3339` patch (`constants/constants.rb:395,415-441`). A zoneless string goes through `Time.local(...)`, then `getutc + utc_offset`. When the UTC wall clock falls in the local DST gap, `Time.local` moves it forward one hour. So on an America/Los_Angeles host, `"2026-03-08 02:30:00"` reads as 03:30 UTC. The removed Rust code matched this; its own table had that row.
- Rust now: `time.rs::parse` reads the wall clock as UTC with no local step, so it gets 02:30.
- Trigger: the server runs with a DST zone (the repo pins no TZ), and any `*_at` value (end_at, sale_limit_at, login_at, last_recovery_at, ...) holds a UTC time in that one yearly hour. Ruby sees it one hour later. The difference reaches remaining-time values sent to the client and sale or event checks. `db::time_literal` writes such a value back on a model save, so Ruby also persists the shifted value and Rust does not.
- Asia/Tokyo (the original deployment) and UTC have no gaps, so there is no difference there. Fall-back (ambiguous) hours give the same result either way, because `getutc + utc_offset` returns the wall clock.

## Checked and NOT A DIFF (normal paths)
- **Time formatting:** `time::format`/`format_wide`/`cache::time_text` use chrono `%.6f`, which truncates like `%6N`. Old `time_text` kept nanosecond digits, but every reader re-parses and the old parse also truncated to µs.
- **Marshal of Time:** `rmarshal` Time dump and load are unchanged for normal years and for nanosecond precision.
- **Time arithmetic:** `RTime::minus` gives the same results (exact-second branch, then ns/1e9). `to_i`, `yday` and `next_day_utc` (it replaces `next_day_utc_italy`; they differ only before 1582) also match.
- **`local_to_utc` / `local_offset`:** chrono `Local` agrees with glibc for a normal TZ. In a gap, chrono now gives the hour after it, as Ruby `Time.local` does. In an ambiguous hour it takes the earliest (DST) offset, as Ruby does.
- **Watch cache:** the Marshal bytes lose the US-ASCII and BINARY string tags. The only reader is the Rust Watch server, through `cache::get` → JSON (`services/watch.rs:894`), so what it reads is the same.
- **`percent_cash_key()`** is now `"percent_cash"` instead of the path-derived key. The Rust writer and reader use the same function, so nothing changes in logic; only a memcached shared with Ruby servers would miss.
- **SRP:** an ASCII salt takes the same `matcher` path. Only non-ASCII salts changed.
- **Net, commands in one chunk:** they are still parsed as a whole and dispatched in order, including after a close.
- **Net, reply order:** replies are flushed after each chunk and each control message. The removed `run_own` ran the connection's self-queued messages (for example MatchServer `deliver` to the caller) inside the same callback. They now run on the next loop iteration, but `IN_FLIGHT`/`settled()` holds every other callback and timer back until they are handled, and `lock_reactor` handles them before the next chunk. So the frame order is unchanged. In a closing chunk, `Control::Send` frames were dropped before as well (`closing`, no `pre_close` outside races).
- **Net, close and unbind:** `close()` drops the current callback's frames, as before. Frames from earlier callbacks are still written. On a client EOF right after its last command, the replies are written, then unbind runs. A timer close with `deliver_on_close` is still delivered. Normal logout and unbind order is unchanged.
- **Timers:** duel and AI walks still run on one task with the duel first on ties (`ticks.rs`). Periodic timers still reschedule after the callback ends. Only the EventMachine turn ordering between different timers and reads is gone, which is a race.
- **Scripts:** `bp_ranking_reward` with a normal decimal id looks up and grants the same card. `extend_rows` with Sequel strings works as before.
- **Bindings:** `big_bind`/`bind_big` with 64-bit values are unchanged.
- **Removed checks:** the NUL and UTF-8 literal checks, the keep-alive `send_raises`, the trap and crash paths, and the INTEGER/REAL datetime decoding are all in the excluded classes.

## Coverage
I read every non-test file in the diff (46). Ruby counterparts checked: constants.rb (Sequel time patch), duel_controller.rb and watch_controller.rb (gsub sites), avatar.rb (week record end_at, name_check), achievement.rb `get_end_at`, and the client NameInput restrict.
