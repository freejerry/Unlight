# Round 21: recheck of r20 at rust-backend b49eeeb, and review of the diff 5a9a27b..rb

Tree: `rb` = b49eeeb (the working tree is at that commit). Ruby: app/server/src. EventMachine source: the unpacked eventmachine-1.2.7 under scratchpad/gems/src. app/server has a Gemfile with an unversioned `gem 'eventmachine'` and no Gemfile.lock, so 1.2.7 is assumed.

Read only. Nothing in the repo was modified. Rust comments that claim parity were ignored.

Blindness note: `git log --oneline -1 rb`, which I ran to confirm the tree, printed the subject line of the tip commit. Nothing else from git log was read.

## 1. What EventMachine does at teardown (needed for state F1)

### Ruby / EM 1.2.7 facts

- **Where the teardown runs.** `EM.run` (lib/eventmachine.rb:~150-209) runs `run_machine` inside `begin … ensure`. The ensure pops `@tails`, then calls `release_machine`. That is `evma_release_library` (cmain.cpp:69), which runs `delete EventMachine`. After the ensure, `raise @wrapped_exception if @wrapped_exception`.
- **All exits take that path.** INT, USR1, USR2 and ALRM raise SignalException or Interrupt. An uncaught exception in a callback, the TERM trap's `exit` (SystemExit) and the trap's ThreadError all propagate out of `run_machine`. So the trap's `@@online_list.clone.each_value{|o| o.logout if o}` (ulserver.rb:229-233) always finishes first, or is cut short by its exception. Only then do the unbinds run.
- **Order of the unbinds.** `~EventMachine_t` (em.cpp:163-170) deletes every descriptor:
  ```cpp
  for (i = 0; i < NewDescriptors.size(); i++) delete NewDescriptors[i];
  for (i = 0; i < Descriptors.size(); i++)    delete Descriptors[i];
  ```
  - The order is forward index order, not reverse.
  - `NewDescriptors` (connections accepted in the last turn, not yet added) come first.
  - `Descriptors` follow. They are in accept order: `_AddNewDescriptors` (em.cpp:1768-1805) does `push_back` in NewDescriptors order, and `AcceptorDescriptor::Read` accepts up to `accept_count` sockets per turn in kernel-queue order. `_CleanupSockets` (em.cpp:837-864) compacts with `Descriptors[j++] = ed`, which keeps the relative order. No other code reorders the list.
  - The listening acceptor is also in `Descriptors`, ahead of every connection. Its unbind has no Ruby connection.
- **Every descriptor gets its unbind.** `~EventableDescriptor` (ed.cpp:129-134) fires `EM_CONNECTION_UNBOUND` whenever `bCallbackUnbind` is set. rubymain.cpp:124-126 passes that to `EventMachine.event_callback`, which does `c = @conns.delete(sig); c.unbind`. This also covers connections that already had `close_connection` scheduled, for example by the trap's `o.logout`, but were not yet cleaned up.
- **A raising unbind does not stop the teardown.** It is caught by `rescue Exception => error` (eventmachine.rb:1498-1508), which sets `@wrapped_exception` and calls `stop`. The loop goes on with the next descriptor, and the last stored exception is re-raised after `release_machine`.
- **Connections in `NewDescriptors`** were never registered with epoll, so they have read nothing and have no `@player`. Their unbind only logs.

### Consequences

- **TERM:**
  1. The trap's logouts run in `@@online_list` insertion order. Re-assigning a key keeps its position; delete followed by insert moves it to the end.
  2. A logout that raises (ThreadError on the first DB or memcache use in trap context) ends the `each_value`.
  3. Then come the unbinds, all of them in accept order.
- **INT / crash:** the unbinds alone, in accept order.
- **Ghost entries:** for an `@@online_list` entry whose connection object already unbound, `o.logout` runs on a dead object with `@player` nil. That is `close_connection` on an unknown signature, so nothing happens.

### Rust at b49eeeb

| Point | Code | Result |
|---|---|---|
| Trap logout order | serve snapshots `EXIT_ORDER = online.exit_order()` (net.rs:445-447, taken after `exit_server()`, as Ruby clones after Match's `shut_down`). Each task waits until it is at the front (net.rs:662-704). `OnlineList.regist` gives a new key `max(seq)+1` and keeps `seq` for an existing key (session.rs:105-110) | same as the Ruby Hash order |
| A raise ends `each_value` | The front task sees `trap_raised()` and leaves. Every later one leaves when it reaches the front | same |
| Ghost or unbound entries skipped | `q.front()` not in `LIVE` → popped | same (Ruby's ghost `logout` is a no-op) |
| Same connection under 2 keys | It is processed twice in sequence | same |
| Teardown unbind order | After stop or crash, each task waits for `LIVE.first() == id` (net.rs:919-932), then unbinds and drops its `LiveGuard` (net.rs:973) | same, *if* ids are in accept order and all live connections are in teardown. Residuals: N21-2 and N21-3 |
| Unbinds after all trap logouts | serve keeps `REACTOR` until every `exit` sender is dropped (net.rs:449-454) | same |
| Unbind raise continues the teardown | `rescued(unbind)` → `println` | same as before (not in the diff) |

## 2. (A) Status at b49eeeb

The diff touches only net.rs, session.rs and the one-line `exit_order` hook in each service. That is why most items cannot have changed.

| Finding | Status | Evidence |
|---|---|---|
| **state F1**, teardown logout order (r18 C) | **CHANGED: fixed in the designed path, new residuals** | The trap logouts follow `@@online_list` order and the teardown unbinds follow `LIVE` (id) order, matching EM's `Descriptors`. Residuals: N21-1 (TERM hang, new), N21-2 (ids are not strictly accept order), N21-3 (a connection that closes on its own during the stop is not ordered) |
| **state F2**, quest/raid/watch pushout uses the new player | STILL OPEN | quest.rs:1028 `conn.session.player…logout(…, true)` and :1034 `delete_player(id)` with the new id. raid.rs:1283 and watch.rs:1727 are unchanged |
| **state F3**, second login on the same socket (Game/Match) | STILL OPEN | game.rs `sides.insert` and the matching.rs `ConnShared` keyed by player id are not in the diff |
| **state F4**, GlobalChat sending key (log only) | STILL OPEN | Only `exit_order` changed in global_chat.rs |
| **N20-1**, `@no` nil on the first quest/watch duel | STILL OPEN | Only `exit_order` changed in quest.rs and watch.rs |
| **N20-2**, `sync_after_raise` missing on tick, opponent and RaidData paths | STILL OPEN | Only `exit_order` changed in quest.rs, raid.rs, game.rs and raid_data.rs; RaidData still has no `after_error` |
| packet F2, nil/empty session_key | STILL OPEN (unreachable) | The session.rs hunks touch only `Registered`, `exit_order` and `regist` |
| packet F3, Float ≥ 2^63 packed into an int | STILL OPEN (unreachable) | rule/num.rs is not in the diff |
| r19-A F1 to F7 | STILL OPEN (7) | player.rs, match_log.rs, achievement.rs, live_avatar*.rs and the scripts are not in the diff |
| B19-1, boot master load | STILL OPEN | main.rs is not in the diff |
| B19-2, ROLLBACK error | STILL OPEN | db/mod.rs is not in the diff |

Totals: 17 items checked (N20-1, N20-2 and the 15 that r20 listed as open). 0 FIXED, 1 CHANGED (state F1), 16 STILL OPEN.

## 3. (B) Every hunk of `git diff 5a9a27b rb -- server-rs/crates`

24 hunks in 14 files (132 insertions, 34 deletions).

| # | Hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1 | net.rs:366 trait `exit_logouts(conn_id)->usize` → `exit_order()->Vec<u64>`, default empty | ulserver.rb:229-233 | OK. Auth keeps `exit_logs_out=false` (authserver.rb:212, no `super`), so the empty default is unused |
| 2 | net.rs:442 snapshot `EXIT_ORDER` after `exit_server`, only when logging out | `@@online_list.clone` after `super` | same |
| 3 | net.rs:613 statics `LIVE`, `EXIT_ORDER`, `TURN`, `LiveGuard`, `exit_order_leave` | EM `Descriptors` / trap loop | see N21-1 to N21-3 |
| 4 | net.rs:625 turn loop in `exit_logouts` (skip non-live heads, wait for own turn) | `each_value{o.logout if o}` | order same. Waiting on a live connection that never takes its turn: **N21-1** |
| 5 | net.rs:638 pop and notify after each logout; leave on raise | `each_value` ends on raise | same |
| 6 | net.rs:746 `LiveGuard::new(ctx.id)` in `run_conn`; `teardown` flag | EM accept order | id and `LIVE` insert happen at task start, not at accept: **N21-2** |
| 7 | net.rs:793 `teardown = true` on the Read path's stop | — | OK |
| 8 | net.rs:844 `teardown = true` on `Ev::Stop`; ordered wait for `LIVE.first()`, serving control messages meanwhile | `~EventMachine_t` index order; synchronous calls from other unbinds | same for connections in teardown. A connection that closes on its own is not ordered: **N21-3** |
| 9 | net.rs:890 `drop(live)` after unbind, before lingering | — | OK (Ruby: the object is gone from `Descriptors` after its delete) |
| 10-21 | chat, data, game, global_chat, lobby, matching, quest, raid, raid_chat, raid_data, raid_rank, watch: `exit_order → self.online.exit_order()` | ULServer `@@online_list` | same. All 12 use `OnlineList::regist`, `delete` and `delete_player` |
| 22 | session.rs:33 `Registered.seq` | Hash insertion position | OK |
| 23 | session.rs:78 `exit_order()` sorts by `seq` | `Hash#each_value` order | same |
| 24 | session.rs:90 `regist` seq: keep for an existing key, else `max+1` | `@@online_list[id] = self` (existing key keeps its place; deleted then re-added goes last) | same. Pushout `delete_player` then `regist` → last, as Ruby's `delete_connection` then `regist_connection` |

Coverage: 24/24 hunks reviewed (100%).

## 4. New findings

### N21-1. TERM can hang the process forever when a logged-in client disconnects during shutdown (medium, LIKELY: race, deadlock confirmed by reading the code)

**Ruby.**
- The trap runs atomically between callbacks. At that moment, a connection whose peer closed has either:
  - already been cleaned up and unbound (EM runs `_CleanupSockets`, and so unbind, at the end of the turn in which the EOF was read; the entry is gone from `@@online_list`), or
  - not been read yet, in which case it is still in `@@online_list` and `o.logout` runs for it in the trap.
- Either way `exit_server` finishes and the process exits.

**Rust.** The relevant code paths:
- net.rs:852 `Ok(0) | Err(_) => { ctx.closing = true; break }`. The same happens in the backlog branch at net.rs:833-838.
  - The task leaves `'conn` with `teardown = false`.
  - It drops `exit`.
  - It waits in `lock_reactor(None)` (net.rs:934) for `REACTOR`.
- During TERM, `serve` holds `REACTOR` (net.rs:432) until `exit_rx` is drained (net.rs:451-454).
- That connection is still in the online list, because its unbind has not run, and it is in `LIVE`.
- So it is in `EXIT_ORDER`, but it never calls `exit_logouts`.
- Every connection whose entry comes after it waits at net.rs:681-684 (`Some(false) => turn.await`) for a turn that never comes, while still holding `exit`.

The result:
- `serve` never drops `REACTOR`.
- The closing connection never unbinds.
- Nothing ever calls `TURN.notify_waiters`.

That is a deadlock. Further TERMs do nothing, because the stop is already `Term`; only SIGKILL ends the process.

This also happens when an earlier logout raised (`trap_raised`). The waiters leave only when they reach the front, and the stuck connection is at the front.

**Trigger.**
1. Quest (or any of the 12 services). Players A (conn 1) and B (conn 2) are logged in, so the online order is A, B.
2. SIGTERM arrives. `serve` queues for or takes `REACTOR`.
3. A's client closes its socket before conn 1's task handles `Ev::Stop`. Any of these is enough:
   - the EOF arrives in the window between `serve` requesting `REACTOR` and conn 1 seeing the stop;
   - `select!` picks the ready read branch over the ready `stop.changed()` branch (each is 50% when both are ready);
   - the EOF is read while another callback holds `REACTOR` and `serve` is already queued ahead (tokio's Mutex is FIFO).
4. Conn 2 waits for conn 1's turn. The process never exits.

Ruby logs A and B out and exits.

The previous code (`EXITING` mutex plus `entries_of`) did not wait on other connections, so this is new in b49eeeb.

**Fix shape.**
- In `exit_logouts`, treat a head whose task has left its loop (closing, not teardown) as gone.
- Or have such a task, when `stop.borrow().1` is set, run its own trap logout turn before `lock_reactor(None)`.

### N21-2. Teardown order follows the task-start id, not the accept order (low, LIKELY)

- **Ruby:** `Descriptors` holds connections in the kernel accept-queue order, so the unbinds run in that order.
- **Rust:**
  - `ctx.id = NEXT_CONN_ID.fetch_add` (net.rs:797) and `LiveGuard::new` (net.rs:810) run inside the spawned task (`conns.spawn(async move { run_conn(..) })`, net.rs:419).
  - The runtime is multi-thread (`#[tokio::main]`, main.rs:67).
  - When two connections are ready in the same accept burst, `serve` spawns A and then B without yielding. B takes the worker's LIFO slot and A is pushed to the run queue, where another worker may steal it. B can therefore get the smaller id.
- **Effect:** in the r18 F1 scenario, two Game duel players whose connections were accepted back to back, the penalised player (the first to unbind runs `do_logout` with `@duel`, `change_player_to_ai` and the AP deduction) can differ from Ruby's.
- **Fix shape:** take the id in `serve` right after `accept`, and pass it in.

### N21-3. A connection that closes on its own during an INT/crash/TERM stop is not ordered (low, LIKELY: race)

**Rust.**
- Only tasks with `teardown || crashed()` wait for `LIVE.first()` (net.rs:919).
- A task that left `'conn` because `ctx.closing` was set (peer EOF, or a close scheduled by its own last callback) just before it noticed the stop goes straight to `lock_reactor(None)`. Under INT `REACTOR` is free, so it unbinds at once, ahead of lower-id connections that are still in teardown.
- **Under TERM:**
  - such a connection is also not logged out in the trap;
  - when no later entry follows it, it does not hit N21-1, but it unbinds as soon as `serve` drops `REACTOR`, again out of order.

**Ruby.** Such a connection is still in `Descriptors` (EM has not read the EOF yet, or `_CleanupSockets` has not run for it). It is unbound at its index position, and under TERM it is first logged out in the trap.

**Effect.** The same Game penalty mix-up as r18 F1, limited to this race.

### Not counted

- `NewDescriptors` first: connections accepted in EM's last turn unbind before all others. They have no `@player`, so the difference is the order of the "[Connection close]" log lines only.
- Control messages during the trap-logout wait: a task waiting at net.rs:681-684 does not serve its control channel, so effects that another connection's trap logout sends it are applied after its own logout.
  - Ruby applies them synchronously, before.
  - This is pre-existing: the old `EXITING.lock().await` behaved the same.
  - No `Ack`/oneshot wait in a logout path was found, so there is no deadlock from it.
  - The order effect was not traced per service.

## 5. Coverage stats

- Diff: 24/24 hunks reviewed (100%).
- r20 items rechecked: 17/17. 0 FIXED, 1 CHANGED (state F1), 16 STILL OPEN.
- EM teardown semantics checked in source: em.cpp `~EventMachine_t`, `_AddNewDescriptors`, `_CleanupSockets` and `RunOnce`; ed.cpp `~EventableDescriptor`; rubymain.cpp `event_callback`; eventmachine.rb `run` and `event_callback`; cmain.cpp `evma_release_library`.
- New: 0 high, 1 medium (N21-1), 2 low (N21-2, N21-3).
- Memory: nothing was read from or used out of the user's memory.
