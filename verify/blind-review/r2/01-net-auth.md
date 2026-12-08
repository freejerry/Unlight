# 01 – Network layer, protocol, SRP, Auth: Round 2 (c2403c8 → rb 38c8a2a)

Ruby is unchanged: `app/server/src/{protocol/ulserver.rb, protocol/authserver.rb, protocol/command/command.rb, net/srp.rb, model/player.rb (auth part), entry files}`.

Rust diff reviewed: `git diff c2403c8 rb` for:
- `unlight-protocol/{build.rs, src/frame.rs, src/wire.rs, src/lib.rs, src/rawstr.rs (new)}`
- `unlight-srp/src/lib.rs`
- `unlight-server/src/{net.rs, session.rs, main.rs, time.rs, ticks.rs (new)}`
- `services/auth.rs`
- `db/{player.rs, regist.rs, mod.rs, model.rs, cache.rs}`
- `bin/unlight-flashpolicy.rs`

No excluded files were read. I skipped `unlight-protocol/src/tests.rs` (tests).

---

## (A) Round-1 finding status

| # | Round-1 finding | Status | Notes |
|---|---|---|---|
| F1 | NULL verifier (or salt) authenticates without a password | **FIXED (verifier) / STILL OPEN (salt, low)** | `auth.rs:148-156` now sets salt/rnd/c_pub/player, leaves `s_pub` unchanged and raises. This matches Ruby `authserver.rb:59-63`. `auth_get_matcher` also raises on a nil verifier (`auth.rs:294`). A NULL `salt` row is still different: Ruby's `auth_on` → `save_changes` runs `length_of :salt, minimum 8`, raises `ValidationFailed` and writes nothing. Rust writes state and sends `auth_return("", B)`. No row the code creates has a NULL salt (prf_owner and CPU carry a salt), so this is practically unreachable. |
| F2 | `total_time` truncated to an integer (Ruby stores a Float) | **STILL OPEN** | `player.rs` (logout): `self.total_time = Some((total as f64 + secs) as i64);`. It now also skips the `total_time` column when the truncated value is unchanged, for sessions under 1 s. Ruby always marks it changed because Integer becomes Float (class change). `total_time: Option<i64>` would still fail to decode a REAL cell written by Ruby. |
| F3 | `save_changes` no-op semantics | **FIXED** | `set_rb_and_save` (`player.rs:181`) for auth_on/auth_off/pass_failed/same_ip_check. `update_played_tutorial` returns early when the value is unchanged. `login`/`logout` write only the changed columns. |
| F4 | `reregist` skipped validations | **FIXED** | Changed-column detection, then `salt_len < 8` → bail, as `ValidationFailed` does. Residual (UNREACHABLE in practice): Ruby treats a non-ASCII binary string as "changed" even when the bytes are equal (encoding mismatch); Rust compares text. |
| F5a/b/d | chunk-based parsing, resync, decrypt with the key of the chunk | **FIXED** | `frame.rs::data2command` matches `ulserver.rb:124-144` line by line: one read of ≤16 KiB is parsed on its own, a 1-byte length is treated as `d_size`, decryption happens before any handler runs. |
| F5c | 1-byte payload crashes the Ruby server | **CHANGED** → see N1 | Rust now calls `reactor_crash` (process exit). Ruby's teardown unbinds are missing. |
| F6 | commands after `close_connection` in the same chunk | **FIXED** | `net.rs:646-679`: every command of the chunk runs. `close()` discards the pending queue and `send` is dropped after close. One residual is in N5. |
| F7a | nil field → handler gets nil (log-only) | FIXED (mechanism) | `Reader` nil mask plus `decode_nils`; Auth passes nil for `server_type`/`type` (`auth.rs:256-262, 263-269, 330-335, 357-360`). |
| F7b | negotiation with <4-byte body | **CHANGED** → see N3 | `net.rs:667-671` closes now, but it does not reset the negotiated player as Ruby does (`@player = Player[nil]`). |
| F7c | register/tuto without trailing int | **FIXED** | NULL `server_type` / `tutorial` are stored, and the logs print "". |
| F8 | accept error ends the process | **FIXED** | `net.rs:296-303` logs and continues. |
| F9 | pushout asynchronous | **FIXED** (ULServer level) | `Ack`/`ack_pair` (`net.rs:24-42`). The new connection waits for the old one's pushout, and an exception in it propagates to the new connection's login (`auth.rs:193-201`). Each service's own pushout body is for the service reviewers. |
| F10 | Auth cert with a dead or player-less entry | **FIXED**, with a remaining hole → N2 | A self entry with no player raises (`push_out` bails). A dead entry raises when it has no orphan. |
| F11 | `@@check_list` bookkeeping | **FIXED for the session-based servers / STILL OPEN for Auth (low)** | `session.rs` now keeps a list with duplicates and `@check_min` deletion semantics. `auth.rs` still uses `HashMap<conn_id,…>`, so a connection that registers twice (re-auth as another player) gets one keep-alive, not two. |
| F12 | unbind/ErrorMAX exception scope | **FIXED (Auth)** / **CHANGED (ErrorMAX)** | Auth unbind error → `delete_connection` skipped, entry kept (`auth.rs:404-411`). ErrorMAX logout raising → `reactor_crash` in Game/Data/Match/Raid (see N1 for the teardown gap, and N6). |
| F13 | randomness sources | **PARTLY FIXED** | `rand_hex` now builds `SHA1(Time.now.to_s + rand(1000) + "takuramakuran")` (`unlight-srp/src/lib.rs:158-162`), but `rand(1000)` comes from `thread_rng`, not the Kernel MT stream, so the shared Ruby RNG is not advanced. Negotiation now uses `kernel_below(10000)` (fixed). `UNLIGHT_SRP_RAND` override remains. |
| F14 | lossy UTF-8; salt chars vs bytes | **CHANGED** | Salt length is now in bytes (fixed). Lossy decoding is replaced by `rawstr` mapping, but Player text is stored and hashed in mapped form → N4. |
| F15 | NULL/empty session key | **FIXED (NULL)** / STILL OPEN (empty; Ruby `crypt.rb` not shipped, unverifiable) | `session.rs:159-164`: NULL key → log, no `nego_cert`, crypt unchanged. |
| F16 | `crypt.rb_orig` does not work | INFO, unchanged | |
| F17 | ports and startup differences | **STILL OPEN** (low) | `constants.rs` unchanged. |
| F18 | flash policy server | **PARTLY FIXED** | The file is now re-read and re-validated per connection, and accept errors are ignored. xinetd `cps = 100 3` rate limiting and IPv4-only binding are still not reproduced. |
| F19 | invite_succeed with an inviter without an avatar | **PARTLY FIXED** → N7 | The `< INVITE_MAX` branch now inserts owner-less items and raises "Record not found", as Ruby does. The `>= INVITE_MAX` branch still `continue`s, while Ruby marks the log invited. |
| F20 | memcached caching of data_version / prf_owner | **FIXED** | `model::cached_data_version` (no expiry) and the `prf_owner` id is cached. Real memcached is now used (Dalli binary protocol). |
| F21 | MatchServer.exit_server channel lookup | **FIXED** | `matching.rs:1627-1634` looks the channel up again. |
| F22 | SIGTERM logout set | **FIXED** | Every service overrides `exit_logouts` (count of online-list entries). The trap's ThreadError on first DB use is modelled (`db::trap_check`). |

---

## (B) New findings

### N1 – MEDIUM: `reactor_crash` exits the process without EventMachine's teardown unbinds. LIKELY
- Rust `net.rs:207-210`:
  ```rust
  pub fn reactor_crash(service: &str, msg: &str) -> ! {
      tracing::error!(...); std::process::exit(1)
  }
  ```
  It is used for a nil command number (`net.rs:651-654`) and for an ErrorMAX `logout` that raises (`game.rs:1508`, `data.rs:434`, `matching.rs:1742`, `raid.rs:1360`).
- Ruby: the exception leaves `run_machine` (there is no `EM.error_handler`). `EM.run`'s `ensure` calls `release_machine`. `~EventMachine_t` deletes every descriptor, and each `EventableDescriptor` destructor fires `EM_CONNECTION_UNBOUND`. Every open connection therefore gets `unbind`, which runs `logout`/`do_logout`, `Player#logout` and the DB writes, before the process ends. Rust's own `Stop::Interrupt` path does model this teardown ("the reactor unbinds every connection", `net.rs:46-53`, `serve`). The crash path does not.
- Scenario: any client sends the 4-byte frame `00 01 XX 0A` to any server. Ruby logs out every connected player: Lobby/Quest/Game `do_logout`, `players.state` cleared and `logout_at`/`total_time` written, duels aborted through unbind. Rust exits at once and leaves all those players logged in, with their in-memory state lost.
- Confidence: medium-high. This relies on EM 1.2.x destructor behaviour, which the port itself assumes for SIGINT.

### N2 – LOW: Auth pushout of a dead connection that still holds a *different* player
- Ruby `authserver.rb:187-191` and `unbind` 198-207: a connection that authenticated as A and then (on the same socket) as B is in `@@online_list` under both A and B. Its `@player` is B. When it closes, `unbind` succeeds and only removes the entry for B. The entry for A keeps pointing at the dead object, whose `@player` is B. A later login as A → `pushout` → `@@online_list[A].player.logout(true)` logs out **B** (refresh, `logout_at`/`total_time` written if B is logged in), sets that player to nil, and A's new connection is registered.
- Rust `auth.rs:186-192`:
  ```rust
  } else if tx.is_closed() {
      let orphan = ...online.get_mut(&id).and_then(|r| r.orphan.take());
      let Some(mut p) = orphan else { anyhow::bail!("undefined method `logout' for nil:NilClass") };
  ```
  `orphan` is only filled when the unbind *raised* (`auth.rs:404-410`), so here Rust raises. B is not logged out, and A's new connection is **not registered**, so it gets no keep-alive and the next double login is not detected.
- Confidence: high on the code. The trigger needs two accounts authenticated on one Auth socket.

### N3 – LOW: the short-body `negotiation` path does not clear the negotiated player
- Ruby `ulserver.rb:156` assigns `@player = Player[id]`, which is nil for a nil id, before it closes. `unbind` then sees `@player == nil` and does not log out.
- Rust `net.rs:667-671`:
  ```rust
  } else if cmd.cmd == 0 && cmd.body.len() < 4 && service.name() != "AuthServer" {
      tracing::error!("<UID:>{}: [negotiatin fail] :0", service.name());
      ctx.close();
  ```
  `conn.session.player` stays set.
- Scenario: a client negotiates successfully (and possibly logs in), then sends `negotiation` with a 0–3 byte body. Ruby closes without `do_logout` (the player stays in the online list and is logged in in the DB). Rust's unbind runs the full logout.
- Confidence: high.

### N4 – LOW/MEDIUM: Player strings are stored and hashed in `rawstr`-mapped form, not as raw bytes
- `text()` now maps invalid UTF-8 bytes to U+10FF00+b (`player.rs:61`, `rawstr.rs`). Avatar names and invite logs are written back as raw bytes (`regist.rs:92,104,206,215`: `CAST(? AS TEXT)` with `db::raw`). `Player::regist`, `find_by_name` and `reregist` bind the **mapped** `String` (`player.rs:164-168, 240-248`). `Player` text columns are plain `Option<String>`, not `RawText`.
- Consequences compared with Ruby, which stores and compares the raw ASCII-8BIT bytes:
  - (a) A name, email, salt or verifier with invalid UTF-8 is stored as 4-byte private-use characters instead of the original bytes.
  - (b) `auth_get_matcher` hashes `player.name.as_bytes()` (`auth.rs:296-298`), which are the mapped bytes, so the matcher never equals the one the client computed from its raw name. Such a player can register but never log in (wrong pass → `pass_failed`, `sc_request_reregist`). In Ruby the login succeeds. The same applies to a mapped `salt` in the matcher, and to `c_pub` in the `u` padding (`ahex.len()`).
  - (c) A `players` row with invalid UTF-8 written by Ruby cannot be decoded (sqlx `String` decode fails), and a lookup by the mapped name does not match the raw bytes. `find`/`find_by_name` fail and auth/negotiation break for that player.
- The Flash client sends valid UTF-8, so only crafted clients and migrated data trigger this. Confidence: high on the code.

### N5 – LOW: frames still queued (not yet written) when the server closes are sent by Rust and discarded by EM
- Rust keeps EM's 16-pages-per-turn backlog (`net.rs:155-167, 616-640`). After `close()` and `break 'conn`, the unbind block calls `ctx.flush_all()` (`net.rs:686-690`). That drains the whole remaining `backlog` to the socket.
- EM `close_connection` (not after writing) sets `bCloseNow`, and the descriptor is deleted with its `OutboundPages` unsent.
- Scenario: a reply of more than 16 frames is still queued when the client's next chunk causes `logout`, a login sign failure or a failed negotiation. Rust delivers the rest; Ruby drops it. Confidence: medium (EM write and delete ordering within one epoll turn).

### N6 – LOW: Data `unbind` uses the crashing `logout`
- Ruby `dataserver.rb:24-34`: `begin logout rescue => e puts e.message end`. An exception in `do_logout` is swallowed.
- Rust `data.rs:445-446`: `else if conn.session.player.is_some() { self.logout(conn, ctx).await; }`, and `DataServer::logout` calls `reactor_crash` on any `leave` error (`data.rs:432-436`). In practice only a DB error can trigger this (the known `remove_all_event_listener` case is handled separately by the `avatar_without_events` branch), so it is close to UNREACHABLE.

### N7 – LOW: `invite_succeed` with a no-avatar inviter after `INVITE_MAX`
- Ruby `player.rb:527-549`: `if pl&&pl.current_avatar&&i.invited == false` is true for a player without an avatar (an unsaved `Avatar.new`). With `item_counter >= INVITE_MAX` (3) the presents are skipped, but `item_counter += 1; i.invited = true; i.save_changes` **persist** the log. Then `achievement_check` runs on the unsaved avatar.
- Rust `regist.rs:129-155`: the no-avatar branch does `continue` when `counter >= INVITE_MAX`. The invite log stays `invited = 0` and the counter is not incremented.
- Scenario: a new avatar whose name was invited by 4 or more players, where a 4th or later inviter has no avatar. Confidence: medium (what `achievement_check` does on an unsaved avatar was not traced; the `invited` write happens before it in any case).

### N8 – LOW: Quest/Raid `MultiDuel.update`/`AI.update` timers start at the first duel, not at server start
- Ruby `quest.rb:39-55` and `raid.rb:39-55` create the 0.3 s and 1 s `EM::PeriodicTimer`s inside `EM.run` at startup.
- Rust `quest.rs:484-496` and `raid.rs:799-805` call `ticks::spawn_conn` from `self.ticker.call_once` when the first duel starts. The tick phase relative to commands and to the other timers (60 s, 7 h) differs. The order of updates within a tick and the reschedule-after-run behaviour are the same (`ticks.rs:105-137`). Only timing is affected.

### N9 – LOW: `Writer::string` decodes every string the server sends through `rawstr`
- `wire.rs:188-191`. A *valid* U+10FF00–U+10FFFF character read from the DB into a plain `String` (not through `RawText`/`text()`) is turned into a single byte on send. Ruby sends its 4 UTF-8 bytes. Strings that come from the client or through `RawText` round-trip correctly (encode maps such characters byte by byte). Only private-use plane-16 characters in DB text are affected.

### N10 – INFO: test-only environment hooks in production paths
- `UNLIGHT_KERNEL_SRAND` reseeds the Kernel RNG before **every** received command (`net.rs:661` → `rng::kernel_reseed`).
- `UNLIGHT_SRP_RAND` fixes the SRP secret `b`.
- `UNLIGHT_CLOCK_FILE` / `UNLIGHT_TIME_SCALE` change `time::now`.
- `UL_CMD_TRACE` writes a command trace file.
- `UNLIGHT_QUEST_TICK_MS` changes the quest tick period.
- None of these has an effect unless the variable is set, but setting any of them in production changes behaviour (fixed SRP secret, repeating RNG).

### Checked and found identical (changed code)
- `data2command` arithmetic.
- `Reader` nil semantics: an int/char short at offset ≤ size reads nil. Offset > size raises for int/char/boolean and for a variable-string prefix, matching Ruby (`nil.unpack` NoMethodError). No receive table has a fixed-size String field, so Ruby's nil-String case cannot occur.
- ErrorMAX counting and `>` with `count`, and continuing after `logout`.
- Negotiation log text and `Player[nil]`.
- SRP `Time#to_s` format with local `%z`.
- `Rb` nil/true/false emulation: with Sequel 4, `raise_on_typecast_failure` is false, so the boolean stays in the object.
- `login`/`logout`/`auth_*` changed-column sets.
- `reregist` validation order.
- `regist` NULL `server_type`, and `save_stamps` order (before_save, then before_create).
- `get_prf_owner_player` cache without expiry.
- `cached_data_version` with an empty table (0 is cached and is truthy).
- `set_rlimit_nofile` matches EM `SetRlimitNofile`.
- Sequel sqlite `busy_timeout` 5000 ms.
- Local `Time.now.min` for the check lists.
- Auth `PushOut` order (error_no, logout(true), keep_alive, player=nil) and propagation of its exception.
- Auth unbind orphan retention.
- `exit_server` trap ThreadError model.
- Dalli namespace key format (`unlight:key`) and TTL passing. Values are JSON instead of Marshal, which only matters if Ruby and Rust processes share one memcached.

---

## (C) Changed code covered
- `unlight-protocol`:
  - `build.rs`: decode/decode_nils generation.
  - `frame.rs`: `data2command`.
  - `wire.rs`: Reader nil mask, Writer rawstr decode.
  - `rawstr.rs`: whole file.
  - `lib.rs`.
- `unlight-srp`: `rand_hex`.
- `net.rs`: whole file (712 lines). Ack/pushout sync, reactor lock and control settling, page backlog, chunk loop, nil-command crash, short negotiation, stop/TERM/exit_logouts, accept errors, unbind/linger.
- `session.rs`: check list with duplicates, negotiation (Kernel RNG, NULL key), login.
- `services/auth.rs`: whole file.
- `db/player.rs`: whole diff (Rb, set_rb_and_save, regist, reregist, prf_owner cache, login/logout changed columns, comeback item lookup via model_cache).
- `db/regist.rs`: whole diff (raw names, invite_succeed no-avatar path, part duration nil, save_stamps).
- `db/mod.rs`: connect_server, trap model, transaction helpers, RawText, literal checks.
- `db/model.rs`: cached_data_version, CharaCardStory via model_cache, name prefix search.
- `db/cache.rs`: memcached client and Dalli failure model.
- `time.rs`: local_now, parse, save_stamps. The float-time helpers were only skimmed and belong to other areas.
- `ticks.rs`: whole file.
- `main.rs`: connect_server, rlimit, `live::set_pool`.
- `bin/unlight-flashpolicy.rs`.
- Not re-read: `constants.rs` (unchanged), `model_cache.rs`/`card_cache.rs`/`live_avatar_parts.rs` internals (other areas), and per-service pushout bodies (service reviewers).

## Counts
- Round-1 findings (22):
  - FIXED: 12 (F3, F4, F5a/b/d, F6, F7a, F7c, F8, F9, F10, F20, F21, F22).
  - Partly fixed or changed: 8 (F1, F5c, F7b, F11, F12, F13, F14, F18, F19; some overlap).
  - Still open: F2, F15 (empty key), F16 (info), F17.
- New findings: 10. Medium: 1 (N1). Low/medium: 1 (N4). Low: 7 (N2, N3, N5, N6, N7, N8, N9). Info: 1 (N10).
