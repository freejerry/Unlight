# Round 52 A: network turn model, 93f83fa / edc8c40 / 6a3c97e / 2a67c76 (status at 2a67c76 = af8cf5f for this scope)

BRIEF rules followed: no tests/, fixtures, tools/compare, tools/legacy, *.md, READMEs, commit messages or memory were read. Rust comments claiming parity were ignored. The repo was not modified.

## Code read
- `git diff 6b8ee76 edc8c40`, `edc8c40 2a67c76` and `2a67c76 af8cf5f`. In 6b8ee76..af8cf5f, net.rs changed only in 93f83fa, edc8c40 and 6a3c97e.
- af8cf5f touches no net.rs, quest.rs, raid.rs or lobby.rs. Its matching.rs change (do_login order when `server_channel` fails; do_logout raising) and its local-minute helper (session.rs/auth.rs) do not reach the paths these experiments exercise: the channel exists, do_logout does not raise, and the container TZ is UTC. So the runs at 2a67c76 stand for af8cf5f, and no rebuild was done.
- Ruby: ulserver.rb, chat.rb, matchserver.rb, match_controller.rb, quest_controller.rb `duel_finish_handler`, quest_server.rb / raid_server.rb `unbind`, raid_controller.rb `duel_finish_handler`, crypt.rb_orig.
- EM 1.2.7 (`scratchpad/gems/src/eventmachine-1.2.7/ext`): em.cpp `RunOnce`, `_RunTimers`, `_ModifyDescriptors`, `_RunEpollOnce`, `_CleanupSockets`; ed.cpp `Read`, `Write`, `_WriteOutboundData`, `_SendRawOutboundData`, `ScheduleClose`, `Close`, `HandleError`, `ShouldDelete`; cmain.cpp `evma_send_data_to_connection`.

## EM 1.2.7 model (from source)
1. **Order inside one turn (`RunOnce`).** `_UpdateTime` → `_RunTimers` (all due timers, earliest first) → `_AddNewDescriptors` → `_ModifyDescriptors` (EPOLL_CTL_MOD for descriptors that queued output since the last turn) → `_RunEpollOnce` → `_DispatchHeartbeats` → `_CleanupSockets`.
   - In the epoll phase, each ready event is handled in ready-list order: `Read()` if EPOLLIN, then `Write()` if EPOLLOUT, then `HandleError()`.
   - In `_CleanupSockets`, every descriptor with `ShouldDelete()` (closed, or `bCloseNow`) is deleted (unbind) in descriptor-list (accept) order, after all reads of the turn.
2. **What a close does.**
   - `close_connection` = `ScheduleClose(false)`: it only sets `bCloseNow`.
   - A read error calls `Close()`: the fd is closed at once, but the unbind still waits for `_CleanupSockets`.
   - EOF (no bytes read) calls `ScheduleClose(false)` at the end of `Read`.
3. **A descriptor scheduled to close is still read in the same turn.** `Read()` checks only for `INVALID_SOCKET`. Its own 10-read loop also keeps going after a handler's `close_connection`.
4. **Output.**
   - `_SendRawOutboundData` drops data once `IsCloseScheduled()`. Data sent before the close stays queued.
   - A send calls `Modify()`, so EPOLLOUT is armed only at the next `_ModifyDescriptors`.
   - Pages queued by a timer are therefore armed in the same turn. Pages queued by a read callback are armed in the next turn.
   - `Write()`/`_WriteOutboundData` do **not** check `IsCloseScheduled`. A descriptor whose EPOLLOUT was armed at the start of turn C writes up to 16 queued pages at its event in C, even if another callback closed it earlier in C, and including pages queued in C before that close.
   - Pages queued only in C (EPOLLOUT not armed in C) die with the descriptor at C's cleanup.
5. **send_data to a deleted descriptor.** It returns -1 and does not raise. `send_data` with an empty XOR key raises ZeroDivisionError in `encrypt` before anything is queued.

## Status of the open items at 2a67c76 (= af8cf5f)

### A48-1 (split frame read timing): FIXED (residual differences are only timing)
- **Code.** The idle read path now uses `peek` and reads only after the reactor is held (unchanged since 6b8ee76).
- **Run** (Chat, pre-login, r49a `split.py`; `exp_split.txt`).
  - Busy Ruby (1 flooder, 4000 frames every 40 ms, probe median 28 ms): gap 0 / 1 / 5 / 10 ms → replies=1 in 20/20, 6/20, 12/20, 8/20.
  - Busy Rust (4 flooders, probe median 8.6 ms): gap 0 / 1 / 5 ms → 20/20, **20/20**, 7/20.
  - At r49 (c13df93), Rust gave 0/30 at a 1 ms gap with a 29 ms busy server.
  - Rust now keeps a split frame whole whenever its reactor is busy for longer than the gap, as EM does.
- **Idle.** Gap 0: Ruby 9/10, Rust 3/10. Gap 1 ms: Ruby 0/10, Rust 2/10. These are wake-up latency effects, not a model difference.
- The Rust Chat process was OOM-killed again partway through the flood. The outbound queue is unbounded on both sides (known, not a difference), so the gap-10 and crafted Rust rows were not obtained. The crafted ErrorMAX row ran on Ruby only (5 ms gap, 1 flooder: replies 3-5, connection kept).

### A48-2 / R51-3 (unbind at the end of the turn, after every read): PARTIAL
- **Code (6a3c97e).** A close found by a read (EOF via `peek`, EOF/RST inside `Read`, EOF in the write turn) now waits for the reactor turn (`read_may_run`). It then registers `ClosingInTurn`, a READS entry at the turn's poll time, so neither the next turn nor its timers can start. It unbinds only when no other read of the turn's poll is still pending (`others_pending`).
- **Match `exp_m.py`, 8 trials per cell (`exp_m_r52.txt`)** — "B joined" means B's `cs_room_join` ran before A's unbind:

| server / load | mode | gap 0 | 1 ms | 5 ms |
|---|---|---|---|---|
| Ruby 1000 / 4000 | dataRST / RST / FIN | 8/8 each | 8/8 each | 8/8 each |
| Rust 4000 | dataRST / RST / FIN | 5/8, 3/8, 4/8 | 0/8 each | 0/8 each |
| Rust 100000 | dataRST / RST / FIN | 8/8, 8/8, 8/8 | 7/8, 6/8, 4/8 | 0/8 each |

  At r51 (6b8ee76) the Rust 100000 row was 0/8, 0/8, 1/8 at gap 0 and 0/8 at 1 ms. The remaining failures at 4000 / 1-5 ms come from Rust's much shorter turns (probe latency ~0.1-1 ms against Ruby 30-45 ms), not from the close model.
- **Same-turn test (`stop_m.py`).** The server is frozen with SIGSTOP. A closes, then 2 ms later B sends `cs_room_join`; the server is then resumed (SIGCONT). In EM both events are therefore in one `epoll_wait`.

| mode | Ruby joined | Rust joined |
|---|---|---|
| dataRST | 10/10 | 8/10 |
| RST | 10/10 | 9/10 |
| FIN | 10/10 | 9/10 |

  Rust still unbinds A before B's same-turn read in 4 of 30 trials. That residual is the new difference N52-1 below.
- **Not covered by 6a3c97e.** A close made by a callback (`close_connection` from a pushout, ErrorMAX `logout`, a negotiation failure, a timer's stale `unbind`) still unbinds through a plain `lock_reactor`, with no turn bound (net.rs final section, `held` None and `eof_unread` false).
  - EM unbinds these at the same turn's `_CleanupSockets` too.
  - In Rust, a timer of the next turn can run before that unbind (`timer_may_run` sees no READS entry for it).
  - These unbinds are mostly no-ops, because `logout`/pushout already ran do_logout and set `@player` to nil. So the effect is mainly log order (low; N52-4).

### R50-1 / R51-1 (the pushed-out connection's same-turn command): PARTIAL
- **Code (93f83fa).** The read path was unchanged. A read still runs after a PushOut handled in `lock_reactor` (EM point 3 above).
- **Lobby `exp_lobby.py` YX (DB applied; `exp_lobby_part1_edc8c40.txt` for Ruby, `exp_lobby_2a67c76.txt` for Rust):**
  - Ruby: 4000 frames → 10, 10, 9, 10 / 10 at gaps 0 / 1 / 5 / 10 ms. 1000 frames → 10, 10, 10, 2 / 10.
  - Rust: 4000 → 10, 0, 0, 0. 100000 → 10, 2, 0, 0.
  - The window is still one Rust turn, which is far shorter (same cause as before: turn length).
- **Same turn by SIGSTOP (`stop_lobby.py`, 10 trials):**
  - Lobby YX: DB applied 10/10 on both. But X got the `cs_change_favorite_chara_id` reply 10/10 in Rust against 0/10 in Ruby. Rust ran X's command **before** Y's login, although Y's bytes arrived first.
  - Chat YX (`stop_chat.py`, `exp_chat.txt`): Ruby delivers X's message to Y 10/10 (X runs after Y's login, so the broadcast reaches Y). Rust: Y got it **0/10**, and X got its own echo 10/10 (X ran first, still online).
  - So for Chat, R50-1 is not fixed even inside one turn. The cause is N52-1.
- **Chat with load (`exp50.py`):**
  - Ruby: 1000 and 4000 frames → 10/10 at 1 and 5 ms.
  - Rust: 4000 → 0/10. 100000 → 5/10 at 1 ms and 0/10 at 5 ms (r50: 0/10).

### R50-2 / R51-2 (the old connection's reply queued earlier in the same turn): PARTIAL
- **Code (93f83fa).**
  - Pages are now written only in a later turn, by the write-turn path that waits for `read_may_run`.
  - A close by another callback while that write waits clears the backlog when `close_turn == pages_turn`, and writes it otherwise.
- **Same turn by SIGSTOP:**
  - Lobby XY: X got its reply 0/10 on both. **Fixed.**
  - Chat XY: Ruby X echo 0/10 and Y 0/10. Rust X 2/10 and Y 4/10 (Y's login ran before X's message in 4/10). Same cause as N52-1.
- **Load:**
  - Lobby XY: Ruby 0/10 in every loaded cell (1000 and 4000 frames, 0/1/5 ms). Rust: 4000 → 4, 10, 10 / 10; 100000 → 4, 6, 10 / 10.
  - Chat XY: Ruby 0/10 loaded. Rust 4000 → 10/10, 100000 → 5/10 and 10/10.
  - The load rows remain turn-length dominated.

### edc8c40 (a raising keep-alive ends the firing): FIXED, with a log-only residue (N52-5)
- **Code.**
  - Ruby: `check_connection` / `check_connection_sec` raise inside `s.sc_keep_alive` for a connection whose key packs to no bytes (`i % 0` in `Crypt::XOR#encrypt`). The PeriodicTimer's rescue then ends the firing: later connections are not pinged, `s.unbind` does not run for later stale ones, and no "[Login Num]" is logged.
  - Rust mirrors the key state in an `AtomicBool` on `ControlTx`, set in `set_session_key` / `clear_session_key`, the only crypt mutators. It breaks the walk at the first such entry.
  - The `@@check_list` order is `<<` order per minute, then `check_idx_list` order. `OnlineList`'s `Vec` (and Auth's new `Vec`) keep that order, including double entries.
- **Run (Match; `exp_raise.py`, `exp_raise1/2.txt`).** E logs in (player 11), then A (player 13) in the same minute. E then sends `negotiation(17)`; player 17 has `state=1` and `session_key=''`. A is then watched for 75 s.

| case | Ruby | Rust |
|---|---|---|
| with E's raise | A got no `sc_keep_alive` | A got no `sc_keep_alive` |
| control (no renegotiation) | A pinged at 22 s / 59 s; E also pinged | A pinged at 21 s / 58 s; E also pinged |

## New differences (BRIEF format)

### N52-1 (medium, CONFIRMED by run): the order of reads inside one reactor turn is task/lock order in Rust, not epoll ready-list (arrival) order
- **Ruby/EM.** em.cpp `_RunEpollOnce` walks `epoll_events[0..s)` in kernel ready-list order (FIFO by readiness), and every handler of the turn runs in that order.
- **Rust.**
  - net.rs `read_may_run`: membership in a turn is decided by when the task *noticed* readiness (`WaitingRead::new` time against `t.poll`).
  - The order inside the turn is the order in which tasks win `REACTOR.lock()`.
  - Nothing orders same-turn reads by arrival.
  - A task that wakes after the turn's poll is pushed into the next turn even when its bytes were in the kernel before.
- **Run.** Freeze the server (SIGSTOP), send Y's `login` and 2 ms later X's command, then SIGCONT:
  - Lobby: Rust ran X first 10/10 (X received its reply), Ruby 0/10.
  - Chat: Y received X's message 10/10 in Ruby and 0/10 in Rust.
  - Match (A closes, B joins): Rust unbound A first in 4/30, Ruby 0/30.
- **Consequences.**
  - In the double-login race, the pushed-out client's in-flight command runs before rather than after the pushout. For Chat, the message never reaches the new session; for Lobby, the old client gets the reply.
  - In Match, a room-owner disconnect can beat a simultaneous join.
  - More generally, any two same-turn commands from different clients (room join against room delete, quickmatch pairing, duel actions of two players read in one turn) can run in the other order.
- **Confidence:** high for the order effect.

### N52-2 (low, CONFIRMED by code, supported by run): pages are dropped when any page was queued in the closing turn, though older pages had armed EPOLLOUT
- **Rust** net.rs `flush()`: `if !self.pending.is_empty() { self.pages_turn = turn_seq(); }`, so the *latest* queueing turn wins. In the write-turn path:

```rust
if ctx.closing {
    if ctx.close_turn == Some(ctx.pages_turn) { ctx.backlog.clear(); } else { ctx.write_pages(); }
```

- **EM.** In turn C, the Write is governed by whether EPOLLOUT was armed at C's `_ModifyDescriptors`, that is, whether any page was queued before C's epoll phase (in an earlier turn or by C's timers). If so, `Write()` at X's event writes all queued pages (up to 16), including those queued in C before the close (EM model, point 4).
- **Rust** drops everything, including the earlier turn's pages, as soon as one page was queued in C.
- **Cases:**
  - (a) X has a page from turn C-1, gets another page in C (a broadcast), and is pushed out later in C.
  - (b) Pages queued by C's timers before a same-turn close by a read callback.
- **Run (`mix_chat.py`, `exp_mix.txt`).** Under load, W's msg1 is in turn C-1 and W's msg2 plus Y's login are in turn C:
  - Ruby: X received m1+m2 19/20.
  - Rust: m1+m2 9/20, m1 only 8/20, none 3/20.
  - "none" is exactly the dropped-older-page case. The run is affected by N52-1 as well, so the attribution is partial.
- **Confidence:** high for the code path, medium for how often it happens.

### N52-3 (low, regression from 93f83fa, by code; stale run not completed): a timer close drops the pages of a connection waiting in the write turn
- **Path.** X has backlog from turn T-1, so it waits in the write-turn `lock_reactor`. A `check_connection_sec` (Game/Match) of turn T delivers `CheckSec` to X:
  - `deliver_on_close`, `sc_keep_alive`, stale → `unbind` → `leave` → `close()` sets `close_turn = T`.
  - `run_control` → `flush()` sets `pages_turn = T`.
  - The write-turn branch then runs `backlog.clear()`: the T-1 pages, the keep-alive and `sc_channel_exit_success` are all dropped.
  - `write_before_close` is left set, but nothing remains to write.
- **EM.** The timer's sends `Modify` X before `_ModifyDescriptors` of the same turn. `Write()` ignores the close, so all of it is written before cleanup.
- **Before 93f83fa.** The T-1 pages were written without waiting for the reactor, and the timer's pages went out through `write_before_close`.
- **Trigger.** A Match/Game client silent for more than 180 s (no `cs_keep_alive`) that received a broadcast in the turn just before its check slot.
- An end-to-end attempt (`stale_m.py`) overloaded the Ruby Match server with room spam and gave no usable data. **LIKELY.**

### N52-4 (low, by code): handler/control-made closes unbind outside the turn bound
- A close from a callback, other than a read finding EOF or an error, reaches the final `lock_reactor` with no `ClosingInTurn` and no turn check.
- EM unbinds it at the same turn's cleanup, before the next turn's timers. Rust can unbind it after a following turn's timers, or before other same-turn reads that have not yet queued on the mutex.
- Observable mostly in logs, because these paths already ran do_logout. **LIKELY, low.**

### N52-5 (low, log only): after a raising keep-alive, most Rust servers still log "[Login Num]"
- Ruby's raise skips the `SERVER_LOG.info("[Login Num] ...")` line and logs `[check_connection:] fatal error divided by 0` instead.
- Rust Chat `return`s, which skips the line, but logs no fatal.
- Rust Data, GlobalChat, Lobby, Quest, Raid, RaidChat, RaidData, RaidRank, Watch, Game and Match `break` and then log "[Login Num]", with no fatal line. Auth logs nothing either way.

### N52-6 (low, by code): a pushed-out connection that has backlog does not read its same-turn data
- In the write-turn path, `if ctx.closing { …; drop(g); break; }` exits before the `peek`/read.
- If X had pages from the previous turn (EPOLLOUT armed), and Y's same-turn login pushed X out before X's event, EM still reads X's data at X's event (`Read` before `Write`) and runs its commands (R50-1 semantics). Rust never reads it.
- This is the R50-1 window for a client that received something in the previous turn. **LIKELY.**

### 2a67c76 (Quest/Raid R51B-1): code matches; not run end to end
- **Quest.**
  - `lingers` now holds the duel when `@player` is nil (unbind skipped do_logout), matching quest_server.rb `unbind` (`if @player`) leaving `@duel` in MultiDuel.update.
  - `duel_finish_handler`: the bonus branch is gated `@reward && @player`, so Rust `give = !bonus_on || player.is_some()`.
  - The non-bonus branch writes exp/gems with `@avatar` regardless of `@player` (Rust `give` is true there).
  - `@reward` is still assigned on the bonus path (`reward_on = true`), as Ruby does.
- **Raid.** `duel_finish_handler` has no `@player` gate, and its `lingers` now ignores the player. Same.
- **Run:** none. No Quest harness exists here (it needs quest maps, CPU decks and an avatar quest inventory in a duel), so this item is not run.

## Other checks (no difference found)
- **Turn order with the write turn.** A reply waits for the next turn, and that turn's due timers run first (`read_may_run` checks `DUE`), as in EM.
- **Timer-queued pages** are written in the same turn (the write task enters the turn whose poll follows the timers), matching EM.
- **Starvation.** The write turn uses the same `WaitingRead`/`wait_turn` (≤5 ms) loop as reads. No unbounded wait was found. `ClosingInTurn` excludes other closers in `others_pending`, so two closers cannot wait for each other.
- **Reads of a closed connection.** Reads after a pushout run on the connection's own Rust state, which still exists, like Ruby's kept ivars. No use after unbind: the task ends after unbind.
- **TERM.** The write turn now goes through `lock_reactor(stop)` → `exit_logouts` like the read path. Nothing else changed.

## Environment notes
- **Ports.**
  - Ruby: Chat 22301, Lobby 22311, Match 22321.
  - Rust: 22302 / 22312 / 22322.
- **memcached.** Ruby used memcached 11291. Rust used 11292 (`UNLIGHT_MEMCACHE`), to keep the two DB copies' caches apart.
  - Note: Rust defaults to `localhost:11211`. The pre-restart runs at edc8c40 used whatever was on 11211 then; only Ruby rows and `exp_raise*.txt` come from those runs.
- **Build.** Rust release built from `git archive 2a67c76` (after edc8c40 in `r52/src`) into `scratchpad/r8target`.
- **Restart.** The container restarted once mid-run. All servers were then restarted and the lost Lobby rows were rerun.
- **Logs.** Logs went to /dev/null (Ruby SERVER_LOG capped at 2×20 MB). Everything was stopped at the end: servers and both memcached instances.
- **Results.** `scratchpad/r52/*.txt`.
