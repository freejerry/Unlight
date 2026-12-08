# Round 48 A: slow, stalled and half-closed peers, and output backpressure (all 13 servers)

Read only, under the BRIEF blindness rules. I judged code only and ignored Rust comments that claim parity.
- First pass: e8f9407.
- Coordinator update: I re-based the final verdict on **c13df93**. Its net.rs diff against e8f9407 is only the writer change at run_conn ~1038-1064 plus `gone.notify_one()` before `writer.await` (~1289). The only other service change is lobby.rs login_bonus_set (a DbTime type change, not in this theme).
- EM: 1.2.7 C++ source, ed.cpp and em.cpp. I did not build it.

## 1. EventMachine 1.2.7 model (ed.cpp)

**Outbound buffer**
- `_SendRawOutboundData` (ed.cpp:675-705) mallocs one page per `send_data` into `OutboundPages`, with no limit.
  - The source comment says there is "no throttle for runaways".
  - `MaxOutboundBufSize` only applies to proxies.
- Once a close is scheduled (`IsCloseScheduled`), new sends are dropped.

**Writing**
- `_WriteOutboundData` (ed.cpp:1050-1205) does one `writev` of at most 16 pages when EPOLLOUT fires, and keeps any remainder as an offset into the page.
- EAGAIN, EWOULDBLOCK or EINTR: nothing happens.
- Any other error (EPIPE, ECONNRESET, ETIMEDOUT): `Close()`, then unbind at the end of that turn.
- A zero window only means EPOLLOUT never fires. Pages accumulate in user space, and the reactor keeps serving every other descriptor and timer.

**Reading**
- `Read` (ed.cpp:836-900) does up to 10 reads of 16384 bytes. Each one is dispatched (`receive_data`) as its own chunk.
- `r==0` → break. If nothing was read in that turn → `ScheduleClose(false)`. So when data and FIN arrive together, the data turn runs first and the EOF is seen in the next turn.
- `r<0` and not EAGAIN → `Close()` at once, after the data already dispatched in this turn. `_CleanupSockets` unbinds at the end of the same turn.
- EPOLLERR/EPOLLHUP → `HandleError` → `ScheduleClose(false)`.

**Closing**
- `close_connection` sets bCloseNow; `close_connection_after_writing` sets bCloseAfterWriting.
- Deleting the descriptor fires unbind and then `Close()`, which is `shutdown(fd,1); close(fd)` (ed.cpp:200-210).
- Unwritten pages are freed. Bytes already in the kernel still go out.
- There is no SO_LINGER and no inactivity timeout (defaults to 0). TCP_NODELAY is set on accept (ed.cpp:1619), and Rust also sets it (`set_nodelay(true)`).

**What Unlight uses**
- It never calls `close_connection_after_writing`, `get_outbound_data_size`, `comm_inactivity_timeout` or `set_sock_opt`. I grepped app/server.
- `close_connection` is called from ulserver.rb negotiation, login and logout, and from the Lobby and Data `pushout`.
- The only app-level liveness check is CheckSec (Game and Match: once a minute per connection, `s.unbind` after 180 s without cs_keep_alive). Every other server relies on TCP alone.
- Ruby keeps stale connection objects in several lists after unbind, and later `sc_*` calls to them write to a dead signature, which does nothing:
  - Auth, Lobby and Data `pushout` leave the old connection in `@@check_list`;
  - Game keeps a closed side that is still in a duel;
  - Watch keeps a viewer in `@@audience_list`;
  - a second login on one socket leaves a copy in `@@check_list`.

## 2. Rust model (net.rs)

**Output**
- `ConnCtx::send` → `pending` → `flush` → `backlog`.
- `write_pages` moves up to 16 frames into an **unbounded** mpsc channel `out`. The per-connection writer task drains it.
- Handlers, control handlers and timers never wait on the socket, so a slow peer can only block its own writer task. Inside the main loop, a blocked writer does not stop the connection's reads or control messages. That matches EM.

**The R46-B1 shape (e8f9407)**
- After the unbind block, `run_conn` did `drop(ctx); writer.await`, and the writer used `write_all`. With a peer that answers zero-window probes, or a vanished peer whose send buffer was full, `writer.await` could last indefinitely or until ETIMEDOUT (about 15 min).
- `control_rx` lives until `run_conn` returns. So any control message sent to the connection in that window stayed counted in `IN_FLIGHT`. Every `lock_reactor`/`reactor()` waits for `settled()`, so the whole process froze. An acknowledged message (PushOut, CheckSec, DuelTick) also left its sender waiting while it held REACTOR.
- `serve` joins every connection task after a stop signal, so TERM also waited for every stalled writer, with the listening socket still bound.

**c13df93 writer**
- It writes with `try_write`. On WouldBlock it waits on `writable()` or on `gone`.
- `gone.notify_one()` runs right after `drop(ctx)`. A Notify permit is kept if the writer is not waiting yet.
- Once `deleted` is set, the next WouldBlock ends the writer, so what is still queued is dropped as EM drops its pages. `shutdown()` on an OwnedWriteHalf does not block.
- So `writer.await` now ends as soon as the kernel stops taking data. `control_rx` drops right after, and any message stuck in it is released (its Ack resolves).

## 3. Per-server late-message sources: status at c13df93

| Server | Message sent to a connection after its unbind finished | e8f9407 (stalled peer) | c13df93 |
|---|---|---|---|
| Match | unbind `leave` → `sc_channel_exit_success` to own `socks` entry (R46-B1) | process freeze | **FIXED** (released when run_conn returns, immediately) |
| Game | final unbind → `leave` → `do_logout` → `flush(st, me)`, plus the AI-penalty `flush(st, me)` after `duel_energy_use` (game.rs:1177, ~1269) sent to own tx | freeze | **FIXED** |
| Game | closed side kept in `st.sides` while `s.duel.is_some()` (gc game.rs:401); the AI-penalty branch keeps `duel`, so pump and opponent commands `send_to` it | freeze; natural if the vanished client's send buffer was full at CheckSec unbind | **FIXED** |
| Game/Match | a second login on one socket under another player leaves a stale `@@check_list` copy and online entry; CheckSec is acknowledged and the timer holds REACTOR while it waits | freeze (crafted, two accounts) | **FIXED** (`tx.send` fails, or the Ack drops at once) |
| Watch | viewer marked `gone` but still in `audience` (watch.rs:1872-1881) gets `Control::Send` from the 1 s `all_duel_update` (watch.rs:1491) | freeze (crafted re-negotiation) | **FIXED** |
| Auth | `pushout` leaves the old connection in `check` with player nil; its unbind does not delete it; hourly KeepAlive | freeze | **FIXED** |
| Lobby, Data | `pushout` = `close_connection; player=nil` with no `delete_connection` → stale check entry → hourly KeepAlive (also later PushOut to a stale online entry) | freeze, possibly natural (mobile reconnect after a large reply was stuck) | **FIXED** |
| Chat, GlobalChat, RaidChat, RaidData, RaidRank, Quest, Raid | only stale check copies from a same-socket double login; Raid linger loop keeps draining control | freeze (crafted) | **FIXED** |
| all 13 | TERM/INT: `serve` joins tasks that sit in `writer.await` | process did not exit and kept the port while any peer was stalled | **FIXED** (writer gives up at the first WouldBlock after `gone`) |

At c13df93 I found no remaining path where one slow or stalled peer delays another connection's read or any timer. This covers PushOut to a stalled-but-live connection (its task handles control at once, because writes go to an unbounded channel), CheckSec, channel/room/raid broadcasts (`Control::Send` is fire-and-forget into the target's own queue) and the TERM path.

**Parity checks that matched:**
- Unbounded per-connection memory on both sides.
- Write errors: EM closes on EPIPE/ECONNRESET. Rust's writer stops silently, but the same socket error, or the EOF after RST, reaches the reader and unbinds. The timing is effectively the same.
- A vanished peer is detected only by TCP retransmission timeout or by CheckSec on both sides.
- No per-frame reassembly on either side: a partial frame followed by a stall leaves no timer and no state.
- Data followed by FIN: data in one turn, EOF in the next (Rust inner loop ~1172 does not consume the EOF).
- Read buffer size: 16384 on both sides.

## 4. Findings (c13df93)

### A48-1 (low, LIKELY): Rust reads the socket before it holds the reactor, so chunk boundaries differ under load
- **Rust:** net.rs run_conn main loop.
  - `n = rd.read(&mut buf) => ... Ev::Read(n)` runs inside `tokio::select!` as soon as the socket is readable.
  - Only after that does it loop on `lock_reactor` + `read_may_run`.
  - Bytes that arrive while it waits for REACTOR (another callback with DB work, a duel walk, a CheckSec sweep) are read later by the inner `poll_fn` loop as a separate chunk, and each chunk goes through `data2command` independently.
- **Ruby:** ed.cpp:836-860. EM calls `read()` only when the reactor reaches the descriptor, so everything that arrived during a busy callback comes in one 16 KB read.
- **Effect:**
  - A command split across TCP segments with a gap shorter than the reactor's busy time is parsed whole in Ruby and dropped in Rust (ulserver.rb `data2command`: `data[i+len+2] == "\n"` fails).
  - Rust then parses the tail as garbage commands in the next chunk, which can raise invalid command numbers and the error count, and eventually ErrorMAX → logout.
- **Trigger:** a slow or lossy link (mobile) that splits a client write into segments a few ms apart while the server process is busy, or a write larger than the MSS. On an idle reactor both sides split the same way.
- **Confidence:** LIKELY. Not run.

### A48-2 (low, LIKELY): data and RST in one read turn: Rust can run other callbacks between the data and the unbind
- **Rust:** in the inner chunk loop, `std::task::Poll::Ready(Ok(m)) if m > 0 => ..., _ => break` consumes an `Err(ECONNRESET)`.
  - The reactor guard drops at the end of the `Ev::Read` arm.
  - The next main-loop read returns `Ok(0)`, and the unbind then goes through `lock_reactor` (no turn check), so a due timer (0.3 s duel walk, Watch 1 s update, CheckSec) or another connection's read can run first.
- **Ruby:** ed.cpp:876-887. `r<0` → `Close()` in the same `Read`, and `_CleanupSockets` unbinds at the end of that turn, before the next turn's timers.
- **Effect:** for example, in Game or Raid a duel walk can step once with the player still logged in, before the disconnect penalty (`logout_duel`). In Ruby the logout comes first.
- **Trigger:** the client sends a command and closes with unread data in its receive buffer (its kernel sends RST), and both arrive before one read. This is a narrow window and occurs naturally when an app is killed right after sending.

### Fixed at c13df93 (was medium at e8f9407)
- R46-B1 (Match) and every variant in the table in section 3 (Game self-flush, Game closed side in a duel, Watch gone viewer, Auth/Lobby/Data stale pushout entries, same-socket double-login stale entries, and the TERM hang) depended on `writer.await` blocking on `write_all`. The c13df93 writer ends at the first WouldBlock after `gone`, so all of them are **FIXED**.
- One residual difference: frames still in `out` at deletion are written if the kernel accepts them at that moment. EM would have written the same pages in its last turn's `writev` if the socket was writable, so I found nothing observable.

## 5. Gaps
- Not run: no EM build and no socket experiments. Linux zero-window persist behaviour (probes reset on each ACK, so no abort) and the send-buffer autotuning thresholds are from kernel knowledge.
- Ordering of EOF-driven unbinds against timers due in the same EM turn, beyond A48-2, belongs to the r40-series turn model and was not re-audited.

## Counts
- Servers covered: 13/13.
- Late-message and backpressure paths traced: 11 groups (section 3) plus TERM.
- At e8f9407: 1 mechanism with about 9 server variants, all medium. All are FIXED at c13df93.
- New at c13df93: 0 high, 0 medium, 2 low (A48-1, A48-2, both LIKELY).
