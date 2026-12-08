# Round 25: recheck at rust-backend cbdb7d6 (`rb`), and review of the diff 8cbb0c5..rb

Tree: `rb` = cbdb7d6 (= HEAD). Ruby: app/server/src. EventMachine 1.2.7 source read again from the local gem copy (scratchpad/gems/src/eventmachine-1.2.7). Read only; nothing in the repo was modified. BRIEF blindness rules kept: no git log, tests, fixtures or md files. Rust comments that claim parity were ignored.

Diff `8cbb0c5..rb -- server-rs/crates`: 5 files, 40 hunks (+170/-57): net.rs (7), services/game.rs (5), services/matching.rs (26), services/quest.rs (1), services/watch.rs (1). Not in the diff: duel_load.rs, frame.rs, session.rs, duel_ctrl.rs, bin/unlight-admin.rs, `lock_reactor`, `run_conn`.

## EventMachine 1.2.7 shutdown, re-derived

- `EM.run` (lib/eventmachine.rb:149-210): `run_machine` sits inside `begin … ensure`. The ensure block runs the tails, then `release_machine` (→ `evma_release_library` → `delete EventMachine` → `~EventMachine_t`, em.cpp:163-175, which deletes NewDescriptors and then Descriptors in index order; each descriptor's destructor fires `ConnectionUnbound` → Ruby `unbind`). After that it runs `raise @wrapped_exception if @wrapped_exception`.
- `event_callback` (eventmachine.rb:1463-1520) rescues only around `unbind`. When no `EM.error_handler` is set (none of the 13 servers sets one), `event_callback_wrapper` (rubymain.cpp:209-221) calls it with no protection. A Ruby exception from `receive_data` or a timer therefore unwinds straight out of `run_machine`.
- **When timers stop.** `_RunTimers` is called only from `RunOnce` (em.cpp:571-600). Once `run_machine` has been left (exception, or `exit` raising SystemExit from the TERM trap, or Interrupt on SIGINT), only `release_machine` runs, and it fires no timers. **No timer fires between the teardown unbinds.**
- **ErrorMAX with a raising logout.** `do_command` calls `logout` outside its per-command `begin/rescue` (ulserver.rb:84-86). The exception leaves `receive_data` and then `EM.run`. Teardown follows: every connection is unbound in index order, the raising one included. Its `@player` is still set, so its own `unbind` runs logout again and rescues/puts it (quest_server.rb:25-37). The process then ends with the exception.
- **TERM trap with a raising logout.** `Signal.trap(:TERM){exit_server}` (ulserver.rb:32). `@@online_list.clone.each_value{|o| o.logout if o}` (:230) has no rescue. The exception ends the pass: no further logouts, no `[ShutDown!]`, no `exit`. It then propagates from the point the trap interrupted. In the usual case that point is `run_machine`'s wait, so it reaches the `EM.run` ensure → teardown unbinds → the process ends non-zero.

## (A) Status of the open items

| Item | Status at cbdb7d6 | Evidence |
|---|---|---|
| **N23-1** Quest/Watch `Service::logout` swallows the `@no`-nil raise | **FIXED** | quest.rs:1287-1293 and watch.rs:1825-1831 now call `reactor_crash` on `Err`. ErrorMAX: `dispatch` (net.rs:763-769) → `logout_rescued` → crash → `ctx.flush()` (cleared because crashed) → `return true` → the ordered teardown. `QuestServer::leave` leaves `session.player` set on the raise (quest.rs:934-939), so its unbind (quest.rs:1306-1313) runs `leave` again and `println`s, as Ruby's unbind does. TERM: see A.1 |
| **N23-2** panic in `Service::logout` not rescued | **FIXED** | `logout_rescued` (net.rs:727-736) wraps `logout` in `rescued` (catch_unwind) and turns a panic or error into `reactor_crash`. It is used at both call sites: ErrorMAX (net.rs:765) and the trap (net.rs:707). The connection is no longer lost: it goes on to its ordered unbind (A.1) |
| **N23-3** timers fire during the teardown unbind pass | **FIXED** | `STOPPING` (net.rs:185-187) is set in `serve` as soon as the stop is seen (net.rs:443), before the trap takes `REACTOR`. `reactor()` (net.rs:551-560) parks for good once it gets the lock with `STOPPING` set. All 18 timer loops go through `crate::net::reactor()` (ticks.rs:114, lobby, raid_chat, raid, raid_data, matching, data, auth, global_chat ×4, chat, quest, game, raid_rank, watch ×2). No other `tokio::time::sleep`-driven callback exists in the services. A timer that already held `REACTOR` finishes its walk first; that is the same race as a signal landing during a Ruby timer callback |
| **N23-4** Game `after_error` misses the other side after the finish handlers ran | **STILL OPEN (fix ineffective on the command path)** | See A.2 |
| **N21-3 residual** SIGINT: a self-closed connection takes the free `REACTOR` and unbinds out of order | **STILL OPEN** | `lock_reactor` (net.rs:565-597) is unchanged: `biased`, lock arm first. Under INT nobody holds `REACTOR`. A task whose EOF read won the `'conn` select against `stop.changed()` takes the free lock in the tail (net.rs:950-958) and unbinds at once. The same race also applies to **data**: an `Ev::Read` that won the race gets the free lock (net.rs:893) and runs its commands after the stop. Ruby runs no `receive_data` after Interrupt. `STOPPING` does not touch connection callbacks |
| **state F3** Game `@player.current_avatar`; Match `ConnShared` | **CHANGED.** Game still open. Match is reworked, with a new regression (**N25-1**) and a residual (**N25-2**) | See A.3. game.rs still reads `side.avatar` for deck, name and AP |
| **N20-1 residual** Quest `cs_debug_code` on a first failed duel (admin) | **STILL OPEN** | duel_ctrl.rs not in the diff |
| **N24-1** non-TEXT feat storage classes | **STILL OPEN** | duel_load.rs not in the diff |
| **N24-2** NULL feat_no carried as 0 | **STILL OPEN** | duel_load.rs not in the diff |
| **N24-3** zero-length key sends plaintext | **STILL OPEN** | frame.rs:42-44 and `ConnCtx::send` (net.rs:247-253) unchanged |
| **unlight-admin feat check** (N22-1 residual 4) | **STILL OPEN** | bin/unlight-admin.rs not in the diff; it still never calls `boot_feat_check` |

Totals: 11 items. **FIXED 3** (N23-1, N23-2, N23-3). **CHANGED 1** (state F3). **STILL OPEN 7** (N23-4, N21-3 SIGINT, N20-1 cs_debug_code, N24-1, N24-2, N24-3, unlight-admin).

### A.1 Every shutdown path at cbdb7d6

| Path | Rust | Ruby / EM 1.2.7 | Verdict |
|---|---|---|---|
| TERM, no raise | `serve`: `STOPPING` → `REACTOR` → `exit_server` → `conn_stop` → `exit_logouts` in `@@online_list` order (each `logout_rescued` + `after`) → `drop(exit)` → `serve` drops `REACTOR` → `LIVE`-ordered unbinds; timers park | trap logouts, `exit`, teardown unbinds by index, no timers | same |
| TERM, a logout raises an Err (Quest/Watch `@no` nil, Game/Raid) | The service's `logout` calls `reactor_crash` (CRASHED + `request_stop(Interrupt)`). The crasher pops `EXIT_ORDER`. Each later front task sees `crashed()` → `exit_order_leave` → break (net.rs:700-703). Then every task drops `exit` and runs the `LIVE`-ordered unbinds. The crasher's unbind runs `leave` again. `serve` → `exit(1)` before the `[ShutDown!]` log in main.rs | pass ends at that entry, no `[ShutDown!]`, teardown unbinds, non-zero exit | same |
| TERM, a logout panics | `logout_rescued` → `reactor_crash`; then as above | as above | same (N23-2 fixed) |
| TERM, a logout raises ThreadError (DB in trap) | `trap_raised_wait` arm (unchanged) | `each_value` ends; unbinds follow | same |
| SIGINT | `STOPPING`, no `REACTOR` taken, `conn_stop` → every task reaches the `LIVE` wait → ordered unbinds; timers park | Interrupt leaves `run_machine` → teardown | same, except the N21-3 race (EOF or data read winning the select) |
| Crash (uncaught exception in a callback) | `reactor_crash` → stop → `STOPPING`; `crashed()` already parks timers; ordered unbinds | teardown | same |
| ErrorMAX, logout raises or panics | `logout_rescued` → crash → `dispatch` returns true → the task breaks `'conn` (its `_reactor` guard dropped) → `LIVE` wait → `lock_reactor(None)` → unbind | exception leaves `EM.run` → teardown | same |

Deadlock search for the new code:
- `logout_rescued` adds no wait.
- `reactor()` parking holds no lock: it drops the guard before `pending()`.
- A timer walk that holds `REACTOR` when the stop arrives still waits for ack/control replies. Every connection task serves controls in `lock_reactor`, in the `LIVE` wait loop (net.rs:968-971) and in the main select. Under TERM, `serve` queues behind that timer (FIFO), so the trap waits for the walk, as before.
- Under TERM after a crash in the trap: every task in `exit_logouts` is woken by the `TURN` notify from the crasher's `pop_front`. Every task drops `exit` before its `LIVE` wait. `serve` then gets `None` from `exit_rx` and drops `REACTOR`, so the head of `LIVE` can lock.
- No cycle found, and no skipped unbind: the crasher continues to its unbind, because `logout_rescued` returns normally.

Not counted (pre-existing pattern, now with one more trigger): an ErrorMAX that crashes **inside the `write_before_close` tail loop** (net.rs:988-1000) breaks out while the task already holds `REACTOR`, so that connection unbinds before lower-id connections. Ruby tears down in index order. The same applied before to the "divided by 0" and nil-command crashes, and to Game/Raid logout raises.

Not counted (timing): Ruby runs a trap at an interrupt check. If that check falls inside a `begin … rescue => e` (a timer proc, or `do_command`), a StandardError from a trap logout is rescued there and the reactor keeps running. Rust models the trap between callbacks, as accepted since r21.

### A.2 N23-4 at cbdb7d6: `touched` is cleared by the other side's `after` before `after_error` reads it

- **New code.** `pump` records both handler sides in `st.touched` before it sends (game.rs:499). `sync_sides` appends `touched` (game.rs:449). `after()` clears it (game.rs:1699-1702). `tick` syncs while still holding `st` and then clears it (game.rs:435-439). **The tick path is fixed.**
- **Command path.** `command()` holds `st` for the whole command (game.rs:1304). Inside it, `pump` → `send_to(st, D, …)` (game.rs:259-266) queues `Control::Send` for the other side D before the finish handlers run. D's task takes the message in its main select (`Ev::Control`, net.rs:937), with no `REACTOR` needed. `run_control` → `service.after(D)` (net.rs:620) → `self.st.lock().await`, which waits behind C's command.
- **The race.** C's command fails (side D's `duel_finish_handler` raised). `command()` returns and drops `st`, then `dispatch` calls `after_error(C)` (net.rs:784), which queues for `st` after D. `tokio::sync::Mutex` is FIFO, so D's `after` runs first and empties `touched`. `after_error(C)` then finds `duel` = None (u64::MAX, no handlers), `opponent` = None and `touched` empty, and syncs C only.
- **Why D is normally queued in time.** The side-1 finish handler does DB work (refresh, grants) before it raises, which gives D's task time to queue.
- **Result.** D's `LiveAvatar.row` stays stale with `pending_row` set, which is exactly the N23-4 effect. The fix works only when D got no `Control::Send` in that callback, i.e. D had no message queued before `MSG_FINISH`.
- **Fix shape.** Keep the touched set per callback, not in shared state cleared by any connection's `after`. For example, return it from `pump` to the command, or remember the duel id the command acted on and sync its `handlers`, which are never cleared.

### A.3 Match after the rework

What the diff does:
- `ConnShared` gains `player` (`@player.id`). `MatchConn.key` is the socket's `conns` key.
- `own_key` brings the entry's `player`, `uid` and `server_type` up to date on every command, keep-alive and logout.
- `ensure_key` gives a socket that only negotiated an entry of its own under key `-(conn id)`, with empty `@match` and `@opponent_player`.
- `do_login` moves an existing entry (its `match_room`, `opponent`, `match_log`) to the new player id and remaps other entries' `opponent`.
- Every `@player.id` use (room create and join, waiting list, friend checks, `exit_room`, logs) now reads `me()` = the entry's `player`, while the per-socket state (`@match`, `@opponent_player`, `@match_log`, replies) stays on the key.

Checked against match_controller.rb and the same as Ruby:
- `add_quickmatch_list` / `cs_quickmatch_cancel` keyed by `@player.id` (:84-101, :159-162).
- `create_room` / `create_quickmatch_room` / `room_join` with `@player.id` (:357, :389, :483, :587, :679, :736).
- `@player.friend?` (:568, :662, :854-855).
- `cs_room_exit` → `Match.exit_room(server_channel, @player.id)` with the socket's `@match` (:795-812). This keeps the "negotiated-only socket empties another socket's room → `@match.id` on nil raises" path: `match_id(-id)` is None → bail.
- `do_logout` opponent first, then own exit, `exit_player`/waiting delete by `@player.id`, `sc_channel_exit_success` on self (:917-931). Before this diff, a negotiated-only socket's `sc_channel_exit_success` and keep-alive went to the *other* socket registered under the same player id. That is now fixed.
- `do_login` when `rule == CRULE_EVENT` → logout with the kept `@match`/`@opponent_player`.
- `take_avatar_refresh`: the refresh lands on the socket's entry and is applied only to the same avatar row. After login, `@avatar = @player.avatars[0]` is the same object as `@player.current_avatar`, because the association is cached (player.rb:350-362).

## (B) Every hunk of `git diff 8cbb0c5 rb -- server-rs/crates`

| # | Hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1 | net.rs:10 `AtomicBool` import | — | plumbing |
| 2 | net.rs:185 `STOPPING` | EM teardown | — |
| 3 | net.rs:443 `STOPPING.store` before the trap | trap / Interrupt leave `run_machine` | same (N23-3 fixed) |
| 4 | net.rs:553 `reactor()` parks on `STOPPING` | no `_RunTimers` after `run_machine` | same |
| 5 | net.rs:707 trap logout via `logout_rescued` | ulserver.rb:230 (no rescue) | same (A.1) |
| 6 | net.rs:726 `logout_rescued` | exception leaves `EM.run` | same |
| 7 | net.rs:765 ErrorMAX via `logout_rescued` | ulserver.rb:84-86 | same |
| 8 | game.rs:168 `State.touched` | single `@avatar` object | see 10 |
| 9 | game.rs:439 tick clears `touched` after the sync | game.rb timer rescue | same |
| 10 | game.rs:449 `sync_sides` appends `touched` | — | ineffective on the command path (A.2, N23-4) |
| 11 | game.rs:499 `pump` records handler sides | — | as 10 |
| 12 | game.rs:1699 `after` clears `touched` | — | cause of A.2 |
| 13 | matching.rs:251 `ConnShared.player` + doc | `@player` | same |
| 14 | matching.rs:306 `MatchConn.key` | — | plumbing |
| 15 | matching.rs:809 `me` / `own_key` / `ensure_key` | per-connection ivars | same, except N25-2 (stale `player` between negotiation and the next command) |
| 16 | matching.rs:860 `room_exit` uses entry `player` | :795-812 | same |
| 17 | matching.rs:917 `take_avatar_refresh` by key, same row only | `@player.current_avatar.refresh` vs `@avatar` | same after login (A→A renegotiation window: see Not counted) |
| 18 | matching.rs:966 `cs_add_quickmatch_list` avatar of `me` | :93, :121 | same |
| 19 | matching.rs:989 waiting "already" check by `me` | :84-91 | same |
| 20 | matching.rs:1001 waiting push `me` | :101 | same |
| 21 | matching.rs:1033 `cs_create_room` avatar of `me` | :458 | same |
| 22 | matching.rs:1056 `create_room(me)` | :483 | same |
| 23 | matching.rs:1068 `join_checks` avatar of `me` | :556-583 | same |
| 24 | matching.rs:1092 friend check with `me` | :568 | same |
| 25 | matching.rs:1126 `normal_join` avatar of `me` | :556 | same |
| 26 | matching.rs:1137 `room_join(me)`, log | :587-591 | same; the host lookup `ok[0]` → **N25-1** |
| 27 | matching.rs:1185 `cpu_join` avatar of `me` | :648 | same |
| 28 | matching.rs:1196 `cpu_join` `room_join(me)`, log | :679-692 | same |
| 29 | matching.rs:1218 `cpu_quickmatch_join` `room_join(me)` | :736-753 | same |
| 30 | matching.rs:1236 `create_quickmatch_room(me)` | :357 | same |
| 31 | matching.rs:1252 `join_quickmatch_room` `room_join(me)` | :389 | same; host lookup → **N25-1** |
| 32 | matching.rs:1513 `do_login` moves the entry, remaps opponents, drops the old key | `regist_connection` adds `@@online_list[B] = self` and **keeps** `[A] = self` | **N25-1** |
| 33 | matching.rs:1626 `command` uses `ensure_key` | — | same |
| 34 | matching.rs:1643 `cs_quickmatch_cancel` by `player.id` | :159 | same |
| 35 | matching.rs:1691 friend-check `me` | :854 | same |
| 36 | matching.rs:1699 is_friend(me) | :854-855 | same |
| 37 | matching.rs:1821 keep-alive via `own_key` | ulserver.rb:236-240 (self) | same; the old code sent it to another socket that held the same player |
| 38 | matching.rs:1908 `leave` on the socket's key | :917-931 | same |
| 39 | quest.rs:1287 logout → `reactor_crash` | ulserver.rb:84-86, :230 | same (N23-1) |
| 40 | watch.rs:1825 logout → `reactor_crash` | same | same (N23-1) |

Coverage: 40/40 hunks reviewed (100%).

## (C) New findings

### N25-1. Match re-login on the same socket drops the old player-id key; Ruby's `@@online_list` keeps `A => self` (low, CONFIRMED in code; needs a renegotiation from A to B followed by a Login)

**Ruby.**
- `login` → `regist_connection` (ulserver.rb:219-225) does `@@online_list[@player.id] = self`. Nothing removes the earlier `@@online_list[A]`, because `delete_connection` runs only on logout, so after the re-login both A and B map to the same connection object.
- `server_channel.player_list` still holds A (`join_player(A)` at the first login; `exit_player` only ever gets the current `@player.id`).
- Every `online_list[p]` lookup by A therefore reaches this socket:
  1. `player_list.each{|p| online_list[p].sc_matching_info_update(info) if online_list[p]}` (:398, :488, :596, :684, :741) and `sc_delete_room_id` (:800) are delivered twice to the socket, once via A and once via B.
  2. A room this socket created as A (`room.players[0] = A`, kept in `@match`): a guest's `normal_join`/`join_quickmatch_room` finds `online_list[ok[0]]` = this socket. The match starts with this socket as `@opponent_player`, `@match_log` is created, `sc_match_join_ok` is sent, and the achievement checks run (:600-615, :402-411).
  3. A quickmatch entry registered as A (still in `@@radder_match_waiting_list`, since `do_login` deletes only B): `radder_matching_start`'s `match_list[A]` (:234-238) is this socket, which creates or joins the room as `@player` B.

**Rust.**
- matching.rs:1514-1546 removes `conns[A]` and inserts the moved entry under B only. `st.player_list` keeps A (same as Ruby), but:
  1. `broadcast_info` (matching.rs:775-779) and `room_exit`'s `sc_delete_room_id` loop (:871-875) skip A (`st.conns.contains_key(&A)` false), so the socket gets each broadcast once.
  2. `normal_join` (matching.rs:1145-1167) / `join_quickmatch_room` (:1257-1274): `st.conns.contains_key(&host=A)` is false, so the guest gets `ERROR_DUEL_ALREADY_START` and its `@match` is cleared. The opponent links are not set and no MatchLog is created.
  3. `radder_matching_start` (matching.rs:1375-1378) skips `k = A`.
- Before this diff, `conns[A]` stayed (with the same `tx`), so (1) matched Ruby.

**Trigger.** On a Match socket logged in as A, the client sends Negotiation(B) + Login. Then: any room broadcast on the channel (1); or a guest joins the room the socket had created as A (2); or the quickmatch timer pairs A's old waiting entry (3).

**Fix shape.** When the entry moves, keep A as an alias key that resolves to the same entry (for lookups and delivery). Remove the alias only when Ruby would: never on this socket's logout, which deletes only `@@online_list[@player.id]`; Ruby's stale A then points at a closed connection.

### N25-2. The Match entry's `player` is refreshed only by the socket's own commands, so other sockets act on its previous `@player` after a renegotiation (low, LIKELY; residual of state F3)

**Rust.**
- `c.player` is set by `own_key`/`ensure_key` (command, keep-alive, leave) and by `do_login`. The Negotiation handler (matching.rs:1785-1789) does not touch the entry, and neither does the Login pushout that runs before `do_login` (:1790-1806).
- `room_exit(o)` for an opponent `o` (from another socket's `cs_room_exit`/`cs_match_finish`/logout/pushout) calls `exit_room(st, c.player)` (matching.rs:860-866) with that stale id.

**Ruby.** `@opponent_player.cs_room_exit` uses the opponent's current `@player` (:795):
- after `negotiation(B)`, that is B;
- after a failed negotiation (`Player[id]` nil), it is nil, so `cs_room_exit` skips `exit_room` and only clears `@match`/`@match_log`.

**Scenarios.**
- (a) Socket X (in a room with H as A) negotiates with a nonexistent id. Ruby closes X; its unbind does nothing (`@player` nil). Later H leaves: Ruby's `X.cs_room_exit` does nothing. Rust's `room_exit(A-entry)` runs `exit_room(A)`, which removes A from the room. If that empties the room, it also deletes the MatchLog cache and broadcasts `sc_delete_room_id`.
- (b) X negotiates as B and, before its Login, H's logout reaches X. Ruby's `exit_room(B)`; Rust's `exit_room(A)`.
- (c) X(A) and Y(B) are matched, and X re-logs in as B. The pushout of Y runs `room_exit(X)` with A in Rust, B in Ruby.

This was pre-existing (the old code used the key as `@player.id`), but the new `player` field is still not kept current.

**Fix shape.** Update the entry's `player`/`uid`/`server_type` in the Negotiation handler, including the failed case (None), and before the Login pushout.

### Not counted
- `take_avatar_refresh` compares avatar row ids. After a renegotiation A→A (same player, new `Player` object), commands sent before the Login refresh a new `current_avatar` object in Ruby, while `@avatar` (the old object) stays stale. Rust applies the refresh to `conn.avatar`. The window ends at Login (is_self pushout → logout). Admin/edge only, with no visible packet difference found.
- Negative keys `-(conn id)` stay in `conns` when the socket closes with `@player` nil, which happens after a failed renegotiation. The effect only shows through N25-2(a). Ruby's stale `@opponent_player` object is the counterpart.
- The two pre-existing shutdown notes in A.1: the `write_before_close` crash order, and a trap running inside a rescue.

## Coverage stats
- Diff: 40/40 hunks reviewed (100%).
- Items rechecked: 11/11. FIXED 3, CHANGED 1, STILL OPEN 7.
- Shutdown paths re-derived from EM 1.2.7 source and checked against the Rust code: TERM (no raise, Err, panic, ThreadError), SIGINT, crash, ErrorMAX (Err, panic).
- New: 0 high, 0 medium, 2 low (N25-1 CONFIRMED, N25-2 LIKELY). N23-4 stays open with a new mechanism (A.2).
- Memory: nothing was read from or used out of the user's memory.
