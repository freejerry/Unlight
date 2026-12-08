# Round 4 / Area A: net layer, Auth, small services (Chat, GlobalChat, RaidChat, RaidData, RaidRank, Data), Player/cache DB helpers

Repo: `rb` = fec02d6, diffed against 38c8a2a. Ruby (app/server) is unchanged.

Diff hunks reviewed line by line against Ruby:
- `net.rs` (7 hunks)
- `services/auth.rs` (2)
- `services/chat.rs` (4)
- `services/global_chat.rs` (7)
- `services/raid_chat.rs`, `raid_data.rs`, `raid_rank.rs` (2 each)
- `services/data.rs` (5)
- `db/player.rs` (6)
- `db/cache.rs` (1)
- `db/mod.rs` (1)
- `db/model.rs` (1)
- `db/model_cache.rs` (1)

I also read the `db/regist.rs` and `db/profound.rs` hunks, because they close round-2 findings of this area.

No excluded file was read.

## (A) Status of the round-2 findings in this area

Round 3 had no report dedicated to this area. The r3 friends-combine and scripts-caches reports touch it only in passing and raised no open item here beyond r2 #10, which is covered below.

### r2/01-net-auth.md

| # | Finding | Status | Notes |
|---|---|---|---|
| F1 (residual) | NULL salt: Ruby's `auth_on` raises `ValidationFailed` | **FIXED** | `Player::validate` (player.rs:198) runs in `save_ints`. A nil salt fails as `v && v.size >= 8`. `begin_auth` keeps `@player` and returns the error (auth.rs:141-146), as Ruby does. |
| F2 | `total_time` truncated to an Integer | STILL OPEN | player.rs:648 is unchanged. |
| F11 | Auth `@@check_list` duplicates | STILL OPEN | auth.rs:108 still uses a `HashMap` keyed by connection. |
| F13 | `rand_hex` uses `thread_rng` | STILL OPEN | unlight-srp is unchanged. |
| F15 (empty key), F16, F17, F18 | | unchanged | |
| N1 | `reactor_crash` had no teardown unbinds | **FIXED** | `CRASHED` plus `request_stop(Interrupt)`. Every connection now runs `unbind`, queued pages are dropped (`flush` clears), timers stop (`reactor()` pends), and `serve` exits with status 1 after the joins. Residuals are in R4-4 and R4-7. Unbind order is lock order, not EM descriptor order (log-level difference only). |
| N2 | Auth pushout of a dead connection that holds another player | STILL OPEN | The auth.rs push-out code is unchanged. |
| N3 | Short-body `negotiation` keeps `@player` | **FIXED** | The new `Service::negotiation_nil` is overridden by all 12 non-Auth services. **GlobalChat is incomplete: see R4-1.** |
| N4 | Player strings stored and hashed in mapped form | **CHANGED** | `find_by_name` now compares raw bytes, but `regist` still inserts the mapped string and the matcher still hashes mapped bytes. See R4-3. |
| N5 | Queued frames flushed after close | **CHANGED (over-corrected)** | Unbind now discards `pending` and `backlog`. This also drops the frames that `deliver_on_close` keeps on purpose (R4-2). |
| N6 | Data unbind used the crashing `logout` | **FIXED** | data.rs:449-453 calls `leave` and logs the error, like `rescue => e; puts e.message`. |
| N7 | `invite_succeed`, no-avatar inviter at or beyond `INVITE_MAX` | **FIXED** | regist.rs:155-161 now increments the counter, saves `invited = 1` and runs the achievement check on the unsaved avatar. The internals of `unsaved_avatar_achievement_check` belong to the achievement area and were not re-checked. |
| N8 | Quest/Raid tick timers start lazily | STILL OPEN | Not in the changed files. |
| N9, N10 | | STILL OPEN | Unchanged. |

### r2/02-small-services.md

| # | Finding | Status | Notes |
|---|---|---|---|
| N1 | Chat/GlobalChat pushout acted on the new player's id | **FIXED** | `Control::PushOut` now runs the old connection's own `logout`. GlobalChat runs `delete_recipient(id)` after the ack, as `@@recipient_list.delete(@player.id)` does after `logout`. I checked the re-negotiated P2 case, the dead-connection case and Hash insertion order: all match. |
| N2 | RaidChat comment with a NUL | **FIXED** | profound.rs:1998-2002 adds `sql_literal_check` on the comment and the name. |
| N3 | Data `cs_request_ranking_list` with a nil `server_type` | **FIXED** | It now uses `IS NULL` and the cache key `_`. Only `server_type` can be nil when decoding succeeds: a shorter body raises in `Reader`, as Ruby's `nil.unpack` does. A log residual remains (R4-6). |
| N4 | Invalid-UTF-8 lookups | `search_by_name_prefix` **FIXED** (X'..' literal), `find_by_name` **CHANGED** | See R4-3. |
| N5 | Weekly ranking sort tie order | STILL OPEN | Cross-area, not re-checked. |
| R1 #10 | memcached 1 MB limit | PARTLY | A `guard_max_value` emulation was added; residuals are in R4-5. |
| R1 #16 | Log-only lines | STILL OPEN | |
| R1 #17 | `version_of` reads `updated_at` as UTC | STILL OPEN | model.rs:12-16 is unchanged. |

## (B) New findings

### R4-1: GlobalChat `negotiation_nil` clears `session.player` but not the live player that the help loop reads (MEDIUM-LOW, CONFIRMED)
- Rust, global_chat.rs:453-455:
  ```rust
  fn negotiation_nil(&self, conn: &mut Self::Conn) { conn.session.player = None; }
  ```
  `conn.player` (the `LivePlayer` that the `Recipient` shares) still holds `Some((P1, st))`. Only the full `Negotiation` handler updates it (global_chat.rs:479).
- Ruby: `@player = Player[nil]` sets nil on the connection object itself, and `@@recipient_list[P1]` points at that object.
  - `unbind`: `if @player` is false, so there is no logout and the recipient stays.
  - `sending_help_list` (global_chat_controller.rb:114-115): `recipient&&recipient.player.server_type` raises NoMethodError. The timer's rescue logs it. The rest of the slice is not sent, the `had sent num` log is skipped, and `@@sending_idx` is not advanced.
- Rust: unbind also skips the logout (session.player is None), so the recipient stays. But global_chat.rs:400 reads `Some((P1, st))` and does not raise. It "sends" to the dead connection, counts it, finishes the slice and advances `sending_idx`.
- Scenario: a client logged in as P1 sends `negotiation` with a 0-3 byte body. On every later help tick whose slice contains P1, Ruby aborts the broadcast, until P1 logs in again (pushout, then `recipient_list.delete`). Rust broadcasts normally.
- Fix direction: also set `*conn.player.lock() = None` in `negotiation_nil`.

### R4-2: unbind now discards the frames that `deliver_on_close` was meant to deliver (LOW, CONFIRMED in Rust; Ruby side LIKELY)
- Rust, net.rs:740-743: after `service.unbind` it runs `ctx.pending.clear(); ctx.backlog.clear();`. Before this change it called `flush_all()`.
- On the `deliver_on_close` path, Game `CheckSec` (game.rs:1500) and Match `CheckSec` (matching.rs:1736):
  1. `sc_keep_alive` is queued and the stale connection is unbound (`close`).
  2. `run_control` moves the kept frames into `backlog`.
  3. The `'conn` loop condition `!ctx.closing` ends the loop before any `write_pages()`.
  4. The new unbind block clears `backlog`.
- So the keep-alive (and anything else sent in that timer callback) is never written. The port's own model, given in the comments on `deliver_on_close`, says EventMachine writes these in its next poll before it drops the socket. That holds for EM 1.2: `ScheduleClose(false)` only sets `bCloseNow`, a write event still fires `Write()`, and `_CleanupSockets` runs afterwards.
- Scenario: in Ruby `check_connection_sec`, a connection idle for more than `GAME_CHECK_CONNECT_TIME_INTERVAL` gets one last `sc_keep_alive` before being dropped. In Rust it now gets nothing.
- Fix direction: write the backlog in the unbind block when the close came from a `keep_pending` callback.

### R4-3: `find_by_name` now compares raw bytes, but `Player::regist` still inserts the mapped string (LOW, CONFIRMED in code; needs a non-UTF-8 name)
- Rust, player.rs:164-170 (`name = CAST(? AS TEXT)` bound to `raw(name)`) against player.rs:266-279 (`INSERT ... .bind(name)`, which binds the rawstr-mapped `String`). `validate` (player.rs:202) also binds the mapped name.
- Effects for a name with invalid UTF-8 that a Rust server registered (stored with U+10FFxx code points):
  - (a) `regist`'s uniqueness check (`find_by_name(...).is_some()`) never finds the earlier row. The same name registers again, producing duplicate `players` rows. Ruby's check compares the raw bytes and answers RG_NG_NAME.
  - (b) `auth_start` and `cs_os_auth_start` find nothing and send `auth_fail` ("no registration"). In Ruby the player is found, then `auth_on` → `save_changes` → `uniqueness_of` writes the UTF-8-tagged invalid name into SQL, and the quote/gsub raises: nothing is sent. (Rust's own `avatar_name_check` models this same raise for avatars.)
  - (c) `reregist` and `cs_check_exist_player` find nothing.
- For rows that Ruby wrote with raw invalid bytes, `find_by_name` now matches, but `Player.name: Option<String>` fails to decode, so the handler errors. For Auth this happens to equal Ruby (Ruby raises in `auth_on` too). For Data `cs_check_exist_player`, Ruby sends `sc_exist_player_info` and Rust sends nothing.
- The matcher still hashes `name.as_bytes()` (mapped), as in r2 N4(b).

### R4-4: after a crash, other connections keep writing their queued pages (LOW, LIKELY)
- In the net.rs `'conn` loop top (net.rs:646-668), `write_pages()` runs with no `crashed()` check and without the reactor lock. A connection whose backlog holds more than 16 pages keeps looping write_pages / poll / yield until the backlog is empty. Only then does it reach the `select!` that sees `Ev::Stop`.
- In Ruby nothing is written once the exception leaves `run_machine`: `~EventMachine_t` deletes the descriptors with their pages.
- Scenario: a nil-command frame (`00 01 XX 0A`) arrives while another client still has a large reply queued. Rust delivers the rest of that reply; Ruby drops it.

### R4-5: the memcached `value_max_bytes` guard differs in where it applies and what it measures (LOW, LIKELY)
- cache.rs:222-228 checks the JSON body length on the memcached path only. Three residual differences:
  - (a) The SQLite fallback (`rs_cache`, used when `UNLIGHT_MEMCACHE` is unset) stores values over 1 MB that Dalli would skip.
  - (b) Dalli measures the Marshal dump. Rust measures JSON, which also expands invalid bytes to 4-byte U+10FFxx characters. Values near 1 MB therefore cross the threshold at different sizes.
  - (c) The log key is un-namespaced. Dalli logs the namespaced key (log-only).
- I could not confirm whether Dalli 2.0.5 warns or raises here from the code in this repo.

### R4-6: Data `cs_request_ranking_list` log prints `0` for a nil `server_type` (LOW, log-only, CONFIRMED)
- data.rs:363 interpolates the decoded `server_type` (0). Ruby's `#{server_type}` prints "" for nil.

### R4-7: with lingering Raid connections, a crash can hang instead of exiting (LOW, LIKELY, cross-area)
- `reactor_crash` no longer exits. It relies on `serve` joining every connection before `exit(1)` (net.rs:410-416).
- A Raid connection that left the main loop through `Ev::Stop` has already consumed the stop change. If its unbind leaves it lingering (raid.rs:1169, a logout that raised), the loop at net.rs:745-752 waits on `stop.changed()` (which never fires again) or on control messages. Ticks stop, because `reactor()` pends after the crash.
- The join never finishes and the process never exits. The same holds for SIGINT, but before this change the crash path exited at once.
- Ruby ends the process after teardown.

### Checked and matching (changed code)
- `reactor_crash` callers:
  - nil command: earlier commands of the chunk ran, then the break.
  - ErrorMAX logout raising (Data, Game, Match, Raid): the second unbind at teardown runs `logout` again, as Ruby's destructor unbind does.
- `lock_reactor` refuses read callbacks after the crash. Unbinds (`stop=None`) still run.
- `exit_logouts` stops after a crash.
- `flush` clears everything after a crash, which matches teardown dropping queued pages.
- Timers in all six services and Auth: `sleep(period)` after each run matches EM 1.2 `PeriodicTimer#fire` → `add_timer(@interval)` measured from `GetRealTime()` after the callback. The first run is at +interval.
- Chat pushout:
  - the old connection's `logout` deletes its own `@player` from both online lists and from channels/audience with its own `@watch_room_id`;
  - Hash position is kept on re-register (`hash_set` / delete then append);
  - the `is_self` path matches;
  - a dead connection matches (`send` fails, no effect, like `logout` on a dead object with nil `@player`).
- GlobalChat pushout order: old `logout`, then `recipient_list.delete(id)`, then `regist`.
- Raid*/Data `negotiation_nil`: their unbinds key on `session.player`. `@avatar` stays, as in Ruby.
- Auth `auth_on` failure: `@player` keeps the in-memory ST_AUTH; `@salt`/`@rnd`/`@pub` are untouched; nothing is sent.
- `Player::validate` matches Sequel 4 `validation_class_methods`:
  - uniqueness: count 0 → ok; more than 1 → fail; 1 → `ds.first === o`; a nil name is skipped;
  - `length_of :salt, minimum 8` with a nil salt failing; character count equals Ruby `String#size`, including invalid bytes.
- Validation placement matches `save_changes`, which validates only when something changed:
  - `save_ints` (auth_on, auth_off, pass_failed, same_ip_check, tutorial);
  - `login` (before the comeback UPDATE and the final UPDATE);
  - `logout` (`logout_at` always changes);
  - `reregist` (only when columns changed; the salt is checked in bytes afterwards; nothing is written on failure).
- `avatar_validate`: the UTF-8 check comes first, then `name = CAST(raw AS TEXT)`; `:minimum` is ignored by uniqueness, as in Sequel.
- `search_by_name_prefix`: the X'..' literal for non-UTF-8 patterns is equivalent to the raw literal; the NUL check comes first.
- `model_cache::to_row`: TEXT/BLOB now go through `RawText`. This fixes the r3 decode failure on non-UTF-8 cached rows, and NULL is still handled before the type match.
- Data unbind `leave` path: the error is swallowed after `delete_connection`, as in Ruby.

## Coverage
- Changed hunks in scope: 43. Reviewed: 43 (100%).
- Round-2 items in this area: 37 (r2-01: 22 R1 rows plus N1-N10; r2-02: N1-N5 plus the open R1 rows).
  - FIXED this round: 9 (F1 residual, N1, N3, N6, N7; 02-N1, 02-N2, 02-N3, 02-N4 prefix).
  - CHANGED: 3 (01-N4, 01-N5, 02-N4 `find_by_name`).
  - The rest are unchanged or still open.
- New findings: 7. Medium-low: 1 (R4-1). Low: 6 (R4-2, R4-3, R4-4, R4-5, R4-7, and R4-6, which is log-only).
