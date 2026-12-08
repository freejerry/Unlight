# Round 23: recheck at rust-backend 3d7b7bf (`rb`), and review of the diff b590218..rb

Tree: `rb` = 3d7b7bf (checked out). Ruby: app/server/src. EventMachine 1.2.7 behaviour as established in r21 (and re-read here: eventmachine.rb `run` ensure → `release_machine` → `raise @wrapped_exception`; `event_callback` rescues only around `unbind`, so an exception from `receive_data` leaves `EM.run`). Read only; nothing in the repo was modified. BRIEF blindness rules kept (no git log, tests, fixtures, md). Rust comments claiming parity were ignored.

Diff `b590218..rb -- server-rs/crates`: 7 files, 42 hunks (+180/-38): net.rs, game.rs, global_chat.rs, quest.rs, raid.rs, raid_data.rs, watch.rs.

## (A) Status of the 11 items

| Item | Status | Evidence |
|---|---|---|
| **N21-1** TERM deadlock (logged-in client closes during the trap pass) | **FIXED** | net.rs:926-937. A task that left `'conn` with `closing` now calls `lock_reactor(.., Some(&mut stop))` *before* `drop(exit)`. Under TERM `serve` holds `REACTOR` from before `conn_stop.send` until every `exit` is dropped (net.rs:436-456), so that lock is pending and the `stop.changed()` arm returns `None`; the task then runs `exit_logouts` (its trap turn) and joins the ordered teardown. Every interleaving checked in A.1; no remaining wait cycle found |
| **N21-2** conn id / `LIVE` at task start | **FIXED** | net.rs:421-422: `NEXT_CONN_ID.fetch_add` and `LiveGuard::new` run in `serve` right after `accept`, on the single accept task, so ids and `LIVE` follow accept order. `NEXT_CONN_ID` is used nowhere else; one `serve` per process (main.rs) |
| **N21-3** self-closed connection not ordered at stop | **CHANGED (fixed for TERM and crash; residual under SIGINT)** | TERM: see N21-1. Crash: `lock_reactor` returns `None` after taking the lock when `crashed()` (net.rs:570-572), and `None if crashed()` falls into the ordered wait (net.rs:930, 939). **Residual (INT):** `lock_reactor`'s first `select!` is `biased` with the lock arm first (net.rs:566-576). Under INT nobody holds `REACTOR` after the stop (teardown tasks take it one at a time, only after reaching `LIVE.first()`), so a task whose read of EOF won the race against `stop.changed()` in the `'conn` select (net.rs:856-858, both ready → random) takes the free lock, and unbinds at once, ahead of lower-id connections still waiting. Ruby: once `Interrupt` has been raised the descriptor is unbound at its index position. Same effect as before (Game penalty order, r18 F1), now limited to INT |
| **state F3** second login on the same socket | **CHANGED (Game partly fixed; Match unchanged)** | See A.2 |
| **state F4** GlobalChat sending key | **FIXED** | global_chat.rs:433-443: a missing or absent last key now bails with "undefined method `+' for nil:NilClass", logged by the timer (global_chat.rs:169-170) as `GlobalChatServer: [sending_help_list:] fatal error`; index unchanged. Ruby global_chat_controller.rb:125 `recipient_keys.index(@@sending_key_list.last) + 1` raises for both a stale and an empty list; global_chat.rb:46-50 logs it |
| **N20-1** `@no` nil on the first quest/watch duel | **CHANGED (mostly fixed; residuals N23-1 and admin debug code)** | Quest: `no_set` (quest.rs:70), set just before `set_duel_handler` (quest.rs:497; Ruby duel_controller.rb:177 assigns `@no` first thing in `set_duel_handler`). Duel commands bail when `duel_on && !no_set` (quest.rs:746-748 = duel_controller.rb:16-85 `@duel.entrants[@no].x if @duel`). `leave` bails after `delete_connection` and the `[Duel.destruct]` log, before `ERROR_GAME_QUIT`, `@duel = nil`, `@player = nil`, close (quest.rs:924-948 = quest_controller.rb:532-548 + ulserver.rb:204-211). Logout command, is_self pushout and the PushOut ack now propagate it; unbind prints it (quest_server.rb:25-37). Watch: `no_set` (watch.rs:974), set at `set_duel_handler` (watch.rs:1616); `cs_watch_start` raises before `@duel = nil` and before anything is sent (watch.rs:1495-1500 = watch_controller.rb:31-37); `release_object` raises after audience delete and `@watch_duel = nil`, before `@duel = nil` (watch.rs:993-1004 = :1283-1292); `do_logout` propagates (player stays, socket stays). Viewer state is per connection (`entry().or_insert`, watch.rs:1655-1665), like `@no` on the connection object. **Residuals:** (1) the `Service::logout` path (ErrorMAX, TERM trap) swallows the new raise: **N23-1**. (2) Quest `cs_debug_code` (admin only): with the first failed duel `duel_ctrl::debug_code` falls back to `(no, foe) = (0, 1)` because `ctrl` is `None` (duel_ctrl.rs:586-590), so codes 0/1/3/4 act on the unstarted duel; Ruby's `@duel.entrants[@foe]` / `[@no]` with nil raise TypeError (duel_controller.rb:143-159), rescued, nothing happens. Admin-only, not counted separately |
| **N20-2** `sync_after_raise` missing on tick/opponent/RaidData paths | **CHANGED (mostly fixed; residual N23-4)** | Quest DuelTick/AiTick (quest.rs:1251-1256, 1274-1279), Raid DuelTick/AiTick (raid.rs:1411-1416, 1438-1443): sync the single `@avatar` when the timer's rescue fired. Game tick: `sync_sides(id, None)` syncs every handler side of the duel (game.rs:430-433, 441-457); `handlers` is never cleared (only game.rs:1114 assigns), and `gc` runs after the sync. Game `after_error` now also covers the opponent and the duel's handler sides (game.rs:1512-1516). RaidData gained `after_error` (raid_data.rs:274-278). `sync()` is a no-op unless `ach.refreshed` (live_avatar.rs:289-307), so syncing an untouched avatar changes nothing. Residual: Game `after_error` reads `s.duel`/`s.opponent` after the finish handler took them: **N23-4** |
| packet **F2** nil/empty session_key | STILL OPEN (unreachable) | session.rs not in diff |
| packet **F3** Float ≥ 2^63 packed into int | STILL OPEN (unreachable) | rule/num.rs not in diff |
| r19-A **F7** clear_all log after the UPDATE | STILL OPEN | avatar.rs not in diff |
| **N22-1** boot feat check trigger set / admin scripts | STILL OPEN | duel_load.rs, main.rs, bin/unlight-admin.rs not in diff |

Totals: 11 items. **FIXED 3** (N21-1, N21-2, state F4). **CHANGED 4** (N21-3, state F3, N20-1, N20-2). **STILL OPEN 4** (packet F2, packet F3, r19-A F7, N22-1).

### A.1 Shutdown interleavings at 3d7b7bf (net.rs)

Relevant code: `serve` net.rs:395-463; `lock_reactor` :555-588; `exit_logouts` :657-714; `run_conn` tail :922-997.

| # | Interleaving | Rust at 3d7b7bf | Ruby / EM 1.2.7 | Verdict |
|---|---|---|---|---|
| 1 | Peer closes, its close is handled before `serve` queues for `REACTOR` (TERM) | C takes the lock (`held`), unbinds (deletes its online entry), drops `live`; `serve` then takes `REACTOR`, `EXIT_ORDER` snapshot excludes C | EOF turn's `_CleanupSockets` unbinds before the trap | same |
| 2 | C queued for `REACTOR` behind a callback, `serve` queued after C (FIFO) | C unbinds first, then the trap | EOF turn cleaned up before the trap runs | same (a race in both) |
| 3 | `serve` holds `REACTOR` (trap running) when C breaks out of `'conn` with `closing` | C's `lock_reactor` waits; `conn_stop.send` → `stop.changed()` → `None` → `exit_logouts`: C logs out at its `@@online_list` position, then drops `exit`, waits for `LIVE.first()`, unbinds in id order after `serve` drops `REACTOR` | EOF not yet read (or not cleaned up): C still in `@@online_list` and `Descriptors`; trap logs it out, teardown unbinds it at its index | same; the r21 deadlock is gone (C now always takes its turn) |
| 4 | C's EOF read *during* the trap pass (after `conn_stop`) | `'conn` select picks the read (stop unseen) → `closing` → `lock_reactor` (lock held by `serve`) → stop arm → same as #3 | same as #3 | same |
| 5 | C closes during the teardown unbind pass | C is already past `'conn` (Ev::Stop / Read-None path), not reading; unbinds at its id | unbound at its index | same |
| 6 | Connection accepted just before the stop, task not yet run | id + `LIVE` taken at accept; its `stop` receiver was subscribed at accept, so `changed()` fires; not in `EXIT_ORDER` → `exit_logouts` breaks at once → ordered unbind (log only) | in `NewDescriptors`/`Descriptors`, unbound with no `@player` | same (NewDescriptors-first log order not counted, as r21) |
| 7 | No accept after the stop | accept loop exits on `stop.changed()` | the trap runs between callbacks | same |
| 8 | A trap logout that raises ThreadError (DB use in trap) | `trap_raised_wait` cancels it; the front task and each later one leave `EXIT_ORDER` when they reach the front; C (#3) behaves the same | `each_value` ends; unbinds follow | same |
| 9 | A trap logout that raises a StandardError (Quest/Watch `@no` nil) | swallowed by `Service::logout`; the pass continues | the exception ends the trap and, after the unbinds, ends the process | **DIFF: N23-1** |
| 10 | A trap logout that panics (engine raise) | `exit_logouts` is not wrapped in `rescued`: the task unwinds, no unbind for it; `LiveGuard` drop pops it from `LIVE` and wakes `TURN`, so no deadlock, and the remaining trap logouts continue | exception ends the trap; that connection is still unbound in teardown | **DIFF: N23-2** |
| 11 | Crash (uncaught exception) before or during the stop | `reactor_crash` → `request_stop(Interrupt)`; C's `lock_reactor` returns `None` after taking the lock (or on stop), falls into the ordered wait; `held` is dropped if `crashed()` turns true before the unbind (net.rs:939-940) | unbinds in index order | same |
| 12 | SIGINT, C's EOF wins the select race after the stop | C takes the free `REACTOR` and unbinds out of order | ordered | residual of **N21-3** |
| 13 | SIGINT/TERM: timers during the teardown pass | `reactor()` (net.rs:541-550) blocks only on `crashed()`; duel/AI/keep-alive timers queue on `REACTOR` between teardown unbinds, and their control messages are served in the `LIVE` wait loop (net.rs:948-951) | `release_machine` deletes descriptors; no timer fires | **DIFF: N23-3** |
| 14 | A raising unbind | `rescued` → `println`, teardown continues | stored in `@wrapped_exception`, rest of teardown runs, re-raised at the end | same for every reachable case (each server's `unbind` already has `rescue => e; puts`; a Rust panic models a StandardError) |

Deadlock search: the only waits in the tail are (a) `lock_reactor(Some(stop))` — ends on the lock, the stop, or crash; under TERM the stop always comes because `serve` sends it before waiting on `exit_rx`; (b) `exit_logouts` turn waits — the head is always a live task that reaches `exit_logouts` (from Ev::Stop, the Read `None` path, or the new closing path) or is popped once its `LiveGuard` drops; (c) the `LIVE.first()` wait — the head is a task that either reaches its unbind (it never waits on anything held by a later id) or has already dropped `live`. `held` is only ever `Some` when `teardown == false && !crashed()`, so a task never holds `REACTOR` while waiting on `LIVE`. No cycle found.

### A.2 state F3 (second login on the same socket) at 3d7b7bf

**Game, now same as Ruby:**
- `regist_avatar_event` (game_controller.rb:284-296): a second login whose side still has an avatar (`listeners > 0 && avatar.is_some()`, the Rust equivalent of `@avatar` non-nil since `remove_avatar_event` sets `listeners = 0`) keeps the side: avatar A, `duel`, `opponent`, `match_log`, `reward`, `watch` all stay; `listeners += 1` (game.rs:1576-1587).
- Duplicate events: `event_msgs` repeats every packet of a regist listener `listeners` times right after the original, slot-card packets only `slot_listeners` times (game.rs:213-252). Ruby fires each listener list in order, so copy 1 then copy 2 for each event: E1,E1,E2,E2. Same.
- `negotiation` now sets `side.player` at once (game.rs:1548-1552), like the controller's `@player`.

**Game, still different (residual):** Ruby reads `@player.current_avatar` (memoized per Player object, player.rb:350-358) in many places, and after renegotiation that is **B's** avatar, distinct from `@avatar` (A's):
- `cs_match_start` builds the duel and the determine-session strings from `@player.current_avatar.duel_deck` / `.name` (game_controller.rb:48-63, 99-100); the opponent side reads `@opponent_player.player.current_avatar` (B's).
- `@player.current_avatar.duel_energy_use` in the finish handler (game_controller.rb:176) and in the AI-penalty logout (:363).
- winner name `@player.current_avatar.name` (:256, :263).

Rust reads `side.avatar` (A's) for all of these (game.rs:292-302 deck/name, 1251 energy, 730/737 winner). So after a renegotiation from A to B on a live Game socket, Rust plays A's deck, charges A's AP and records A's name; Ruby plays B's deck, charges B's AP, records B's name, and credits exp/gems to A's `@avatar` (Rust credits A too, which now matches).

**Match:** matching.rs not in diff; `ConnShared` keyed by player id, unchanged.

Severity unchanged (low; needs a client that renegotiates).

## (B) Every hunk of `git diff b590218 rb -- server-rs/crates`

| # | Hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1 | net.rs:417 id + `LiveGuard` at accept | EM `Descriptors` accept order | same (N21-2 fixed) |
| 2 | net.rs:777 `run_conn(id, live)` | — | plumbing |
| 3 | net.rs:795 `ctx.id = id` | — | plumbing |
| 4 | net.rs:807 removed `LiveGuard` in task | — | plumbing |
| 5 | net.rs:915 closing tail: `lock_reactor(Some(stop))` before `drop(exit)`; `None` → trap turn + teardown | trap / `Descriptors` | same for TERM and crash (A.1); INT residual (N21-3) |
| 6 | net.rs:931 reuse `held`, else `lock_reactor(None)` | — | same |
| 7 | game.rs:114 `listening` → `listeners` count | `regist_avatar_event` appends listeners | same |
| 8 | game.rs:212 `listeners == 0` early return; `once` setup | — | same |
| 9 | game.rs:230 per-event repetition; slot cards excluded | listener lists | same |
| 10 | game.rs:416 tick: `sync_sides` on raise; new `sync_sides` | game.rb timer rescue, shared `@avatar` | same (N20-2) |
| 11 | game.rs:1125 `listeners = 0` at `remove_avatar_event` | game_controller.rb:299-306 | same |
| 12 | game.rs:1289 use-item gate `listeners > 0` | — | same |
| 13 | game.rs:1476 `after_error` → `sync_sides(duel, Some(c))` | do_command rescue | residual **N23-4** |
| 14 | game.rs:1511 negotiation updates `side.player` | `@player = Player[id]` | same |
| 15 | game.rs:1534 second login keeps the side | `@avatar = ... unless @avatar` | same for `@avatar`/listeners/duel; `current_avatar` residual (A.2) |
| 16 | game.rs:1554 `listeners: 1` | — | same |
| 17 | global_chat.rs:433 nil + 1 raise | global_chat_controller.rb:125 | same (F4 fixed) |
| 18 | quest.rs:65 `no_set` field | `@no` | same |
| 19 | quest.rs:491 `no_set = true` before `set_duel_handler` | duel_controller.rb:177 | same |
| 20 | quest.rs:739 duel commands raise on nil `@no` | duel_controller.rb:16-85 | same (message `no implicit conversion from nil to integer` = TypeError text) |
| 21 | quest.rs:914 `leave` returns `Result` | — | plumbing |
| 22 | quest.rs:924 raise in `[Duel.destruct]` before ERROR_GAME_QUIT | quest_controller.rb:540-547 | same |
| 23 | quest.rs:932 `Ok(())` | — | — |
| 24 | quest.rs:1028 is_self pushout propagates | quest_controller.rb pushout → ulserver.rb:187-190 | same |
| 25 | quest.rs:1056 `Logout` propagates | ulserver.rb:204-211 under do_command rescue | same |
| 26 | quest.rs:1213 PushOut: `leave` raise → `ack.raise` | pushout raise propagates into `login` | same |
| 27 | quest.rs:1231 DuelTick sync on raise | quest.rb timer rescue | same |
| 28 | quest.rs:1248 AiTick sync on raise | same | same |
| 29 | quest.rs:1256 `Service::logout` logs the raise | ErrorMAX `logout` (ulserver.rb:84-86) and trap `o.logout` (:229-233) let it propagate | **DIFF: N23-1** |
| 30 | quest.rs:1271 unbind prints raise | quest_server.rb:25-37 | same (`[LogOut]` log line in `leave` that Ruby's unbind does not print: pre-existing, log only) |
| 31 | raid.rs:1408 DuelTick sync | raid.rb timer rescue | same |
| 32 | raid.rs:1429 AiTick sync | same | same |
| 33 | raid_data.rs:271 `after_error` | do_command rescue, long-lived `@avatar` | same |
| 34 | watch.rs:969 `no_set` field | `@no` | same |
| 35 | watch.rs:993 `release_object` raise | watch_controller.rb:1283-1292 | same |
| 36 | watch.rs:1485 `cs_watch_start` reset raise | watch_controller.rb:31-37 | same |
| 37 | watch.rs:1603 `no_set = true` | watch_controller.rb:221-223 | same |
| 38 | watch.rs:1650 viewer init / `do_logout` → `Result` | ulserver.rb:204-211 | same |
| 39 | watch.rs:1669 `Ok(())` | — | — |
| 40 | watch.rs:1720 is_self pushout propagates | pushout raise into login | same |
| 41 | watch.rs:1741 `Logout` propagates | do_command rescue | same |
| 42 | watch.rs:1811 `Service::logout` logs; unbind prints | ErrorMAX / trap propagate; watchserver.rb:26-37 unbind rescues | logout: **DIFF: N23-1**; unbind same |

Coverage: 42/42 hunks reviewed (100%).

## (C) New findings

### N23-1. Quest and Watch `Service::logout` swallow the newly modelled `@no`-nil raise: ErrorMAX no longer crashes the server, and the TERM trap pass does not stop (low-medium, CONFIRMED in code)

**Ruby.**
- ErrorMAX: `do_command` calls `logout` outside the per-command `begin/rescue` (ulserver.rb:84-86). `logout` → `delete_connection; do_logout` → `@duel.entrants[@no]` TypeError (quest_controller.rb:542; watch `release_object` :1288). The exception leaves `receive_data`; EM 1.2.7 `event_callback` rescues only around `unbind`, so it leaves `EM.run`: every connection is unbound and the process ends with the TypeError.
- TERM trap: `@@online_list.clone.each_value{|o| o.logout if o}` (ulserver.rb:229-233) has no rescue: the TypeError ends the pass (no further trap logouts, no `exit`), then the teardown unbinds, and the process ends with that exception (non-zero) instead of `SystemExit`.

**Rust.**
- quest.rs:1287-1291 and watch.rs:1825-1829: `if let Err(e) = self.leave/do_logout(..) { tracing::error!(..) }`.
- dispatch ErrorMAX (net.rs:733-739) then checks `crashed()`, which is false: the server keeps running; the player stays logged in with the socket open.
- `exit_logouts` (net.rs:695-707): `raised` is false, the next entry is logged out.
- Raid and Game do this right: raid.rs:1451-1456 and game.rs:1685-1690 call `reactor_crash` on the same `Err`.

**Trigger.** A Quest (or Watch) connection whose first duel failed to start (missing Dialogue row/content, empty deck id string, nil card level: the N20-1 data triggers) and then (a) sends more than `COMMAND_ERROR_MAX` invalid command numbers: Ruby's Quest/Watch server process dies, Rust's does not; or (b) is still online when SIGTERM arrives: Ruby stops the trap pass at it (later players are logged out by the teardown unbinds instead, and the process exits with an error), Rust logs out every remaining entry in the trap and exits 0.

**Fix shape.** Call `crate::net::reactor_crash("QuestServer"/"WatchServer", ..)` on `Err` in both `logout` impls, as Raid and Game do.

### N23-2. A panic inside `Service::logout` (ErrorMAX or trap) is not rescued: the connection task dies without its unbind and the trap pass continues (low, LIKELY: needs an engine raise on a logout path)

- **Rust.** net.rs:735 (ErrorMAX) and net.rs:695-701 (trap) call `service.logout` without `rescued` (commands, controls and unbind are wrapped: net.rs:601, 749, 983). An engine panic there, which the port uses to model a Ruby raise (net.rs:201-215), e.g. from `change_player_to_ai` in Game's AI-penalty logout (game.rs:1238-1240, rule/duel.rs:204-209), unwinds the whole task: no unbind, no `after`; `LiveGuard` removes it from `LIVE`, so the other tasks go on, and in the trap the next entry is logged out. Under ErrorMAX the process keeps running.
- **Ruby.** The same raise leaves `EM.run` (ErrorMAX) or ends the trap; in both cases that connection is still unbound in teardown (its unbind runs `logout` again, with `@player` still set), and the process ends.

### N23-3. Timers keep firing during the teardown unbind pass (SIGINT, and SIGTERM after the trap) (low, LIKELY: timing)

- **Rust.** `reactor()` (net.rs:541-550) stops timers only after a crash. After INT, and after `serve` drops `REACTOR` under TERM, the duel/AI ticks (ticks.rs:111-131, game.rs, quest.rs/raid.rs via `ticks::spawn_conn`), keep-alive and other periodic timers queue on `REACTOR` between teardown unbinds. Their control messages are served by connections waiting in the `LIVE` loop (net.rs:948-951). A Quest/Raid/Game duel of a connection not yet unbound (INT has no trap logouts) can advance, and finish with its rewards written, between two unbinds.
- **Ruby.** `release_machine` (`delete EventMachine`) deletes the descriptors one after the other; no timer runs once `run_machine` has been left.
- **Effect.** Extra duel progress / DB writes / log lines that Ruby never does, only when a tick falls inside the (short) teardown window.
- **Fix shape.** Have `reactor()` also park forever once the stop has reached the teardown stage (e.g. when `serve` has sent `conn_stop` and dropped `REACTOR`, or under INT at once).

### N23-4. Game `after_error` misses the other side when the finish ran inside the command and the second finish handler raised (low, LIKELY: needs a finish reached inside a command)

- **Rust.** game.rs:1512-1516 takes `duel` and `opponent` from the commanding side C. `pump` runs `duel_finish_handler` for side 0 then side 1 (game.rs:566-573), and each handler first does `side.opponent.take(); side.duel = None` (game.rs:668-670). If C is side 0 and side 1's handler raises (after its `@avatar.refresh` / grants), C's `duel` is `None` (→ `u64::MAX`, no handlers) and `opponent` is `None`, so only C is synced; side 1's `LiveAvatar.row` stays stale with `pending_row` set (the r18 E1 / r20 N20-2 effects on its next commands).
- **Ruby.** Side 1's single `@avatar` already holds what its handler did before the raise.
- **Fix shape.** Remember the duel id the command acted on (the `id` passed to `pump`) and sync its handlers, as the tick path does.

### Not counted
- Quest `cs_debug_code` on a first failed duel (admin only): see N20-1 residual (2).
- Game: a `Logout` followed in the same chunk by `Negotiation`+`Login` after `remove_avatar_event` inserts a fresh `Side` (game.rs:1600-1620), dropping a `duel` that Ruby's AI-penalty branch keeps (`@duel` not cleared, game_controller.rb:349-366). Needs commands after a close in one read; not traced further.
- Listening socket stays open during teardown (Rust drops `listener` when `serve` returns; EM deletes the acceptor early in `Descriptors`): new connects are queued in the kernel and reset at exit. No server-side effect.
- Quest `leave` still prints `[LogOut]` on unbind (Ruby's quest unbind does not): pre-existing, log only.

## Coverage stats
- Diff: 42/42 hunks reviewed (100%).
- Items rechecked: 11/11. FIXED 3, CHANGED 4, STILL OPEN 4.
- Shutdown interleavings checked: 14 (A.1), including closes before/during/after the trap, during teardown, accept during shutdown, raising (ThreadError, StandardError) and panicking logouts, crash, SIGINT, timers, raising unbind.
- New: 0 high, 0 medium, 1 low-medium (N23-1), 3 low (N23-2, N23-3, N23-4).
- Memory: nothing was read from or used out of the user's memory.
