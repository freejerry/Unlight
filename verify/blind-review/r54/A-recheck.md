# Round 54 A: recheck of every open item at 1122f7f / 89927e1, with runs

BRIEF rules followed:
- Not read: tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, memory. Only the one-line commit subjects that `git log --oneline` printed were seen.
- Rust comments claiming parity were ignored.
- `/home/user/Unlight` was not modified.
- Baseline: pre-2.7 Ruby production behaviour, with `blank?` defined.

## Setup

**Code.**
- `git diff af8cf5f 1122f7f` (src only) was read, plus `git diff 1122f7f 89927e1 -- net.rs`. The second diff only moves the socket close before `lingers`.
- Rust release builds:
  - `scratchpad/r54a/h/unlight-server-1122` (1122f7f);
  - `scratchpad/r54a/h/unlight-server-8992` (89927e1, from `git archive 89927e1`, which contains 278f251, 1122f7f, 1c234f5 and 89927e1).
- The `target/` dirs were deleted afterwards.
- Ruby `app/server` is unchanged since af8cf5f.

**Ruby side.** Real, unmodified Ruby 2.7.8 servers, with the deployment files from r53a:
- `db_config.rb` → memcached **11286**. Rust runs with `UNLIGHT_MEMCACHE=localhost:11285`.
- Quest runs with the `asblank.rb` shim (r53).
- Auth runs with a harness shim `stubg/gmp.rb` (`GMP::Z#powmod` = `Integer#pow`), because the gmp gem is not installed.

**Ports.**
- Chat 22741/22742, Lobby 22711/22712, Match 22721/22722, Auth 22701/22702, Quest 22731/22732.
- The e-harness used Lobby/Match 22751/22752.

**Logs.** Logs went to /dev/null or were capped at 20 MB.

**Restart.** The container restarted once mid-round. Runs from before the restart that had finished were kept and are labelled with their commit. Everything else was rerun on the 89927e1 binary.

**Teardown.** Everything was stopped at the end: servers, both memcached instances and the clients (`pgrep` is empty). Disk: 48 GB free.

**Scripts.**
- `scratchpad/r54a/h/x52/`: `stop_chat.py`, `stop_lobby.py`, `stop_m.py`, and the new `flood.py` and `acc.py`.
- `scratchpad/r54a/h/x/`: `n522.py`, `n524b.py`, `n526f.py`, `stale53.py`, `q53.py`, and the new `wpush.py`.
- `scratchpad/r54a/h/e/x/`: `ren.py`, `exp70.py`, `exp81q.py`, `backlog.py`.
- Time/integer harness: `scratchpad/r54a/bh` (the r52b harness rebuilt against the 1122f7f crate; output in that dir).

**Frames.** Load frames are 16 bytes (`frame(3, bytes(11))`), at most 10,000 per burst, except where a test is about a larger burst.

## Status table

| Item | Status | Commit | Evidence |
|---|---|---|---|
| N52-1 Chat R50-1 (same-turn YX, SIGSTOP) | **FIXED** (49/50) | 1122f7f | Y got X's message: Ruby 10/10. Rust 19/20 + 30/30 (r52: 0/10) |
| N52-1 Chat R50-2 (XY) | **FIXED** | 1122f7f | Ruby 0/10, Rust 0/20 |
| N52-1 Lobby YX / XY (SIGSTOP) | **FIXED** | 1122f7f | DB applied 10/10 vs 20/20. X got reply 0 on both, both orders (r52: Rust X reply 10/10) |
| N52-1 Match R51-3 (`stop_m`, A closes, B joins, same turn) | **FIXED** | 1122f7f | Joined: Ruby 30/30, Rust 60/60. Frames identical (`16` extra 1/10 vs 2/40, timer noise) |
| N52-1 overall | **PARTIAL** | 89927e1 | Ordering by data arrival is not EM's ready-list order in two cases, both run: N54-3 (write-only events) and the LT re-queue residual in N52-6's backlog mode (X reply Ruby 30/30, Rust 24/30). Accept order: N54-2. Large bursts: N54-1 |
| N52-2 `pages_turn` | **FIXED** (code) | 89927e1 | `flush` now stamps only when the backlog is empty (oldest page). n522 Chat main, d = 1 / 2 ms: X got m1 only, with Y not getting m2, in 29/40 and 4/30 (Ruby m1+m2 10/10 now, 50/50 in r53). That is the N54-3 order (X's write runs before V's m2), not the old drop. One "none" in 30 |
| N52-3 timer close drops earlier pages | **FIXED** | 89927e1 | `stale53`, 3 groups straddling the tick. Ruby 9/9 X got `6 9 16 4 EOF`. Rust 6/9 identical. In 3/9 (group 1) Rust got `6 16 4 EOF`: W's exit frame landed in a later read, so the tick ran between the create and the exit (turn split). Pages were never dropped (the r53 signature was `EOF` only 15/15) |
| N52-4 callback close unbinds after next-turn reads | **FIXED** | 89927e1 | n524b: Rust d = 25 / 35 ms `upd+Bob` 30/30 + 30/30. Ruby 10/10 (r53: Rust 29/30 had B kicked) |
| N52-6 pushed-out connection with backlog skips same-turn data | **FIXED (DB)**, new N54-4 | 89927e1 / 1122f7f | backlog frz: Rust DB applied 30/30 (1122f7f), 30/30 at d = 1 ms and 30/30 at d = 3 ms (89927e1). Ruby 10/10 now, 20/20 in r53. But ctl (no backlog): Rust 28/30 and 58/60 at d = 1 ms against Ruby 10/10 + 20/20 → N54-4 |
| N53-1 Quest socket held while the duel lingers | **FIXED** | 89927e1 | q53 `neg`: Rust EOF at once (as Ruby). The duel still finishes on the timers. Final rows identical (avatar exp 2, inventory status 5 / before_avatar 3, deck 6 exp 2); gems 102 vs 103 is the random reward (r53 noise) |
| R52E-1 orphan deck before avatar create | **FIXED** | 89927e1 | exp70 orphan: both `[50 Orphan, 51 Deck 1, 52 Deck 2, 53 Deck 3]`, card in 51, seq 53, same new memcached keys and frames |
| R52E-2 quickmatch, deck delete, check | **FIXED** | 89927e1 | qdc / cqdc / cdc: identical frames on both sides, 58 state 0 (Ruby had one extra timer `sc_keep_alive` in cdc) |
| R52E-3 SRP `rand_hex` chrono zone | **FIXED** (code) | 1122f7f | auth.rs:162-165 passes `time::local_fixed(time::now())` (glibc offset). `Srp::rand_hex()` with chrono is only used by bin/unlight-probe. Not observable anyway |
| R52C-3 renamed avatars column | **NOT FIXED** | 89927e1 | Y login: Ruby `[1,16,42,52]`, Rust `[1]` |
| R52C-5 accept backlog / accept in the reactor | **FIXED** | 89927e1 | backlog.py (Lobby blocked 5 s on a DB lock, 300 connects with a 0.3 s timeout): Ruby 283 / 5.1 s and 283 / 5.1 s, Rust 284 / 4.8 s and 284 / 4.8 s. Accepted ones are served afterwards (5/5) on both. See N54-2 for the order |
| R52B-1 Time#- 1 ULP | **FIXED** | 1122f7f | 30,000 pairs (r52 set): 0 differences against a fresh Ruby run. The 6 differences against the old r52 oracle output are strings that read today's date (`…T00:00:00Z`) |
| R52B-2 Bignum column storage | **FIXED** | 1122f7f | 12,912 tie-dense values + 5,000 random values: 0 value or typeof differences. The 130 rows where both raise differ only in the message text (FloatDomainError vs decode error) |
| R52B-3 TEXT/BLOB in integer columns | **FIXED** | 1122f7f | 33 cells (`'12abc'`, `'0d12'`, `'1_2'`, `'1__2'`, `' 42'`, `'- 3'`, `'0d_1'`, `'1e5'`, `'12.9'`, `'３'`, VT/FF/NBSP prefix, BLOB `'7'` / `'12abc'` / `'\0'` / `''`, 23-digit and 44-digit) read with `DbBig`: 0 differences |

**Caveat for R52B-1.** The oracle is Ruby 2.7.8, whose `rb_Float(Rational)` uses `rat2dbl_without_to_f`. Whether the production Ruby (pre-2.7, exact version unknown) has the same path was not verified.

## New net.rs design against EM 1.2.7

### Points checked with no difference found
- **Close found while another same-turn read writes to it.**
  - A read-found EOF/RST waits in `ClosingInTurn`, and handler closes now take that path too (`closed_in_turn = Some(reactor_guard)`).
  - Control messages to it run with `closing` set, so sends are dropped, as with EM's `IsCloseScheduled`.
  - Pages from earlier turns are still written (`close_turn < pages_turn` clears only the pages younger than the close's turn).
- **Timer order.**
  - `timer_may_run` waits for `ready` to be empty and for READS ≤ poll.
  - Timer-queued pages get `pages_turn = seq` (armed the same turn).
- **TERM.** Unchanged except accept.
  - The accept body runs inside the `select!` arm, so a TERM is seen only after the accept's turn completes, bounded by that turn.
  - In EM the trap also runs between callbacks.
- **Starvation guards.**
  - A `ready` entry whose task never comes is pruned after 200 ms (net.rs:778). Every path that stops reading drops `Polled` first, so this is a fallback.
  - Accept uses id 0; connection ids start at 1.

### New differences (BRIEF format)

#### N54-1 (low; CONFIRMED by run on Rust, EM by source): a connection with more than 10 chunks queued is read again in the same turn, ahead of other reads and timers
- **EM.**
  - `ConnectionDescriptor::Read` reads at most 10 × 16 KB per event, and each descriptor has one event per `epoll_wait`.
  - What is left waits for the next turn: `_RunTimers` first, then the LT re-queue.
- **Rust** net.rs:1384/1464 + 922:
  - The next `WaitingRead` is stamped with `arrival()` of the oldest unread byte, which is older than the poll.
  - So `me.0 <= p` places it in the same turn, and `next_of_poll` lets it run again before reads whose data arrived later.
- **Run** (`flood.py`, Chat). W floods 64-byte messages, which tile 16 KB. Z sends one message while the server is frozen. O records the order.
  - When the server's Recv-Q was ≤ 95 KB, both sides had Z at index 2528-2560 (Ruby 3/3, Rust 8/8). That is the EM bound of 10 chunks = 2560.
  - When W's queue was larger (Rust after a 16 MB warm-up: Recv-Q 204-222 KB), Rust delivered Z at index **4992 and 5008** (2 of 2 such trials). EM's single `Read()` can take at most 2560 before Z.
  - Ruby's receive buffer did not grow past 47 KB in the same warm-up, so this cell has no Ruby run.
  - Kernel receive coalescing keeps the old skb stamp on bytes that arrive later, so the re-read can continue past data newer than Z.
- **Effect.**
  - A client that uploads or floods more than 160 KB delays other clients' same-turn commands and the timers (keep-alive checks, duel timers) by several reads, where EM interleaves them.
- **Confidence:** high for the mechanism. Reach needs a large receive window, which is common on real links.

#### N54-2 (low; CONFIRMED by run): a connection accepted in a turn has its first data read in that same turn, ahead of reads that became ready during it
- **EM** ed.cpp:1567-1637 `AcceptorDescriptor::Read`:
  - `Add(cd)` puts the new descriptor in `NewDescriptors`. It is `EPOLL_CTL_ADD`ed at the next turn's `_AddNewDescriptors`.
  - So it joins the ready list after every descriptor that became ready during the accept turn.
- **Rust** net.rs:470-512 + 922:
  - The accept runs in the turn.
  - `run_conn` registers `Polled` and stamps the new socket's data by kernel arrival. Data that arrived before the poll counts as this turn's (`me.0 <= p`) and runs before later arrivals.
- **Run** (`acc.py`, Auth, `auth_start` of one name from two sockets; the loser gets `auth_fail`).
  - Frozen: W loads the turn, and Y connects and sends. Then SIGCONT, and the existing socket Z sends at d.
  - Loads: 10,000 keep-alives (Ruby turn ≈ 0.2-0.4 s), or 10,000 unknown-name `auth_start` (turn measured by `acccal.py`: Ruby 1.42 s, Rust 1.28 s).

| | Ruby | Rust |
|---|---|---|
| KA load, d = 20 / 50 ms | Z wins (Y fail) 20/20 | – |
| KA load, d = 4 / 8 / 30 ms | – | **Y wins** 30/30 |
| slow load, d = 20 / 50 ms (inside both turns) | Z wins 4/4 | **Y wins** 10/10 |
| control: Ruby d = 1000 ms (after the turn) | Y wins 6/6 | – |

- **Effect.** A reconnecting client's first command overtakes commands of existing sockets that became ready during the accept turn. Visible in races on shared state (auth of one account, double login).
- **Confidence:** high.

#### N54-3 (low → visible; CONFIRMED by run): a write-only event (pages queued for X by another callback) runs before same-turn reads that arrived earlier
- **EM.**
  - X's EPOLLOUT is armed by `EPOLL_CTL_MOD` at the next turn's `_ModifyDescriptors`.
  - `ep_modify` appends X to the ready list then, after every socket whose data arrived during the previous turn.
- **Rust** net.rs:1384: the write turn is stamped with the registration time (when X's task handled the control message during the previous turn). That is usually earlier than those arrivals, so X writes first.
- **Consequence.** A pushout or close in that turn then sends to X after X's write.
  - EM writes the pushout's pages with X's earlier pages, since `Write` ignores the scheduled close.
  - Rust queues them with `pages_turn` = next turn, which is greater than the close turn, so they are dropped.
- **Runs.**
  - `wpush.py` (Match). W (12) sends `[cs_create_room, 10,000 KA16, cs_room_exit]`, so X (11) gets `6, 9` in W's turn. Y logs in as 11 at d, during W's turn.

    | | Ruby d = 60 ms | Rust d = 3 / 8 / 15 ms | Controls (Ruby 1500 ms, Rust 500 ms) |
    |---|---|---|---|
    | X frames | `6 9 4 EOF` 10/10 | `6 9 EOF` 10/10 + 20/20 + 10/10 | `6 9 EOF` on both |

    Rust X never receives `sc_channel_exit_success`.
  - Chat n522 (N52-2 scenario, 89927e1): Ruby m1+m2 10/10 (50/50 in r53). Rust at d = 1 ms: m1 only 29/40. At d = 2 ms: m1 only 4/30, m1+m2 25/30, none 1/30.
- **Confidence:** high.

#### N54-4 (low; CONFIRMED by run, rare): an idle connection pushed out in the turn where its own data is pending can lose that data
- **Rust** net.rs:1452-1454: the idle `select!` has `rd.peek` and `control_rx.recv()` as equal branches, without `biased`.
  - If the pushout's control message is picked first, `ctx.closing` ends the `'conn` loop.
  - The data is never read, and the pushout unbind block (net.rs ~1580) only unbinds.
- **EM:** X's event still runs `Read()` and its commands (R50-1 semantics).
- **Run** (`n526f.py ctl frz`, Lobby). Y's login (pushout) and X's `cs_change_favorite_chara_id` land in one turn:

  | | DB applied |
  |---|---|
  | Ruby (d = 20 ms) | 10/10 (20/20 in r53) |
  | Rust d = 1 ms | **28/30 (1122f7f), 58/60 (89927e1)** |
  | Rust d = 3 ms | 30/30 |

  At af8cf5f this cell was 60/60, because X ran first under the old order.
- **Confidence:** high for the mechanism. Rate about 4/90.

#### N52-1 residual (part of PARTIAL above; run): the LT re-queue position
- In EM, a descriptor reported by the previous `epoll_wait` stays linked at the head of the ready list (LT re-add). Its new data is therefore read before sockets that became ready during that turn, even if those arrived earlier.
- Rust orders by arrival.
- **Run** n526f backlog frz, X's fav reply:
  - Ruby 10/10 (20/20 in r53);
  - Rust 24/30 at d = 1 ms (1122f7f).
  - The d = 3 ms Rust cell (0/30) probably has an idle turn in between, where EM also drops X from the list, so it is not counted.

## Counts
- **Items rechecked: 16.**
  - FIXED 13: N52-2 (code), N52-3, N52-4, N52-6 (DB), N53-1, R52E-1, R52E-2, R52E-3 (code), R52C-5, R52B-1, R52B-2, R52B-3, and the N52-1 Chat/Lobby/Match same-turn tests.
  - PARTIAL 1: N52-1 overall.
  - NOT FIXED 1: R52C-3.
  - The N52-6 residual is split out as N54-4.
- **New differences: 4**, all low: N54-1, N54-2, N54-3 and N54-4. N54-3 drops a packet in normal double-login play.
- **Regressions from 1122f7f:** N54-4 (was 60/60) and N54-3 (the Match exit packet).
- **Trials:**
  - Chat 50 + 20 + 20, Lobby 40 + 20, Match 60 + 30 (Rust) against 20 + 20 + 30 Ruby;
  - n524b 60 + 10;
  - n526f 270 Rust + 20 Ruby;
  - n522 120 Rust + 10 Ruby;
  - stale 15 + 15 X;
  - Quest 1 + 1;
  - wpush 50 + 15;
  - acc 50 Rust + 30 Ruby;
  - flood 21 Rust + 4 Ruby;
  - backlog 2 + 2;
  - e-harness 5 × 2;
  - time 30,000 pairs, integers 17,912 + 33 cells.
