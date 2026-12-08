# Round 49 A: run-time check of A48-1 (chunk boundaries under load) and A48-2 (data + RST)

I followed the BRIEF blindness rules. I read only code: Ruby `app/server/src/protocol/ulserver.rb`, `chat.rb` and `authentication.rb`, EM 1.2.7 `ext/em.cpp`, and Rust `net.rs` (run_conn, dispatch, read_may_run, lock_reactor) and `unlight-protocol/src/frame.rs` at **c13df93**. The repo was not modified. I worked from `git archive c13df93` in `scratchpad/r49a/src`.

## Scope and coverage

| Ruby | Rust | Status |
|---|---|---|
| ulserver.rb:57 `receive_data` (`data2command` per chunk, then `do_command`) | net.rs:957 `dispatch` → frame.rs:78 `data2command` | same per-chunk logic. **DIFF in where chunk boundaries fall** (A48-1) |
| ulserver.rb:124 `data2command` | frame.rs:78 `data2command` | same: neither side buffers a partial frame |
| ulserver.rb:79 `do_command` (invalid number, ErrorMAX → logout) | net.rs:966-1007 | same (observed identically when idle) |
| EM ed.cpp `ConnectionDescriptor::Read` (read is done when the reactor reaches the fd) | net.rs:1120-1180 (`rd.read` in `select!` **before** `lock_reactor`; inner `poll_fn` re-reads into the same buffer) | **DIFF** (A48-1) |
| em.cpp:572 `RunOnce`: `_RunTimers` → epoll reads → `_CleanupSockets` (unbind) | net.rs:1166-1178 (Err breaks the chunk loop) → 1122 `Ok(0)|Err` → 1207 `lock_reactor` (no turn check) | mechanism confirmed. End-to-end not run (A48-2) |
| `frame.rs` `ClientFrameDecoder` (buffering decoder) | not used by the server; only `data2command` is | n/a |

## Step 1: what each side does with an incomplete frame (code)

**Ruby, ulserver.rb:131-142.** For each chunk it takes `len = data[i,2].unpack("n*")[0]`, then `if data[i+len+2] == "\n"` it decodes the frame, and always advances `i += len+3`. Nothing is kept between `receive_data` calls.
- An incomplete trailing frame fails the `"\n"` test and is **silently dropped**.
- The next chunk is parsed from its byte 0. So the frame's tail is read as a new header, and that misalignment can also swallow the complete frames that follow it in the same chunk.

**Rust, frame.rs:78-101.** It runs the same algorithm and is called once per chunk from `dispatch` (net.rs:958). It does not buffer either. `ClientFrameDecoder` (which does buffer) is exported but never used by `net.rs`.

**Conclusion of step 1.** Neither side buffers, so where a chunk boundary falls decides whether a command survives. A difference in read timing can therefore change behaviour.

**Rust read timing, net.rs:1120-1180.**
- `n = rd.read(&mut buf)` fires inside `tokio::select!` as soon as the socket is readable, and the bytes are taken out of the kernel at that point.
- Only afterwards does the task loop on `lock_reactor` + `read_may_run` (1130-1138).
- Bytes that arrive while it waits are fetched by the inner `poll_fn` read (1166-1176) as a **separate** chunk, dispatched separately.

**Ruby read timing, EM.** `read()` runs only when the reactor reaches the descriptor in `_RunEpollOnce`. Everything that arrived meanwhile comes in one read of up to 16 KB.

## Step 2: setup (real servers)

**eventmachine.** 1.2.7 was not installed in `scratchpad/gemhome`. I built it with `gem install --local scratchpad/gems/eventmachine-1.2.7.gem` (native extension compiled with the system compiler, no network) and confirmed it loads: `EM::VERSION=1.2.7`, `library_type=:extension`.

**Ruby ChatServer.** It ran unmodified from a copy at `scratchpad/r49a/rb`, with these deployment files filled in:
- `db_config.rb` from `_orig`, with memcached set to `localhost:11295`;
- `server_ip.rb` from `_orig`;
- `net/crypt.rb` from `_orig`;
- `locale_constants.rb` from `_sb`;
- `script/constdata_keys.rb` with dummy keys;
- a no-op `wget` in PATH (to avoid the external IP lookup);
- a RubyInline stub.

It was started with `ruby -I stub -I . chat.rb -p 22003`.

AuthServer was not usable, because the `gmp` gem is not cached. Chat needs no gmp, and before login it uses `Crypt::None`.

**Database.** The SQLite DB was created by loading `unlight.rb`: each model's `set_schema`/`create_table` gave 72 tables (`r49a/schema_from_ruby.db`). No fixtures were used. memcached ran on 11295 and was stopped at the end.

**Rust.** `cargo build --release -p unlight-server` at c13df93, run as `unlight-server --service chat --db <copy of the Ruby-built DB> -p 22013`.

**Probe** (`r49a/split.py`):
- The command is ChatServer `cs_keep_alive` (cmd 3, frame `00 02 00 03 0a`), which answers `sc_keep_alive`.
- The client uses TCP_NODELAY and sends the frame as two `send()` calls cut after byte 2, with a busy-wait gap of 0/1/5/10/20/50/100 ms between them.
- Each trial counts the reply frames that arrive.
- Load comes from "flooder" connections that stream keep-alive frames, with their replies drained.
- Busy level was measured as the reply latency of an unsplit keep-alive (`r49a/lat.py`).

## Step 3: results (observed)

### (a) Idle server (20 trials per cell; `exp_a_idle.txt`)

| gap | Ruby (22003) | Rust (22013) |
|---|---|---|
| unsplit | replies=1: 5/5 | replies=1: 5/5 |
| 0 ms | replies=1: 20/20 | replies=1: 20/20 |
| 1 ms | replies=0: 20/20 | replies=0: 20/20 |
| 10 ms | replies=0: 20/20 | replies=0: 20/20 |
| 100 ms | replies=0: 20/20 | replies=0: 20/20 |

Idle, both servers drop the split frame identically, with no error and no disconnect.

### (b) Busy server

**Saturated run (`exp_b_busy.txt`).**
- Ruby: 2 continuous flooders, reply latency median 525 ms (411-659).
- Rust: 2 continuous flooders, median 12 ms (2-21).

| gap | Ruby | Rust |
|---|---|---|
| 0 ms | replies=1: 20/20 | replies=1: 19, replies=0: 1 |
| 1 ms | **replies=1: 20/20** | **replies=0: 20/20** |
| 10 ms | **replies=1: 20/20** | **replies=0: 20/20** |
| 100 ms | **replies=1: 20/20** | **replies=0: 20/20** |

**Moderate, comparable load (30 trials per cell).**
- Ruby: 1 flooder sending 4000 frames every 40 ms, reply latency median 21 ms (0.2-35).
- Rust: 4 continuous flooders, median 29 ms (11-50).
- The rows for gaps 1-10 and Rust's 20/50 (10 trials each) are in `exp_b_matched2.txt`. The first matched run's file was lost to a disk-full event, so its numbers are copied from the console.

| gap | Ruby | Rust |
|---|---|---|
| 0 ms | 1: 30/30 | 1: 30/30 |
| 1 ms | 1: 17 / 0: 13 (rerun after restart: 1: 26 / 0: 4) | **0: 30/30** |
| 5 ms | 1: 22 / 0: 8 | **0: 30/30** |
| 10 ms | 1: 9 / 0: 21 (rerun: 1: 28 / 0: 2) | **0: 30/30** |
| 20 ms | 1: 11 / 0: 19 | **0: 10/10** |
| 50 ms | 1: 1 / 0: 29 | **0: 10/10** |

With Rust logging off and 4-8 flooders (median 4 ms, max 13 ms), gap 1 ms still gave 0/20.

**What the tables show.**
- Ruby parses the frame whole whenever both segments reach the kernel before the reactor gets to the descriptor. The success rate falls as the gap grows compared with the turn length.
- Rust never does, even when its reactor is busy far longer than the gap (29 ms busy, 1 ms gap: 0/30). It reads the first segment at once, outside the reactor lock.

**Multi-frame write (`exp_multi.txt`).** Three keep-alives were sent in one logical write (15 bytes), cut after byte 7 (the middle of frame 2), with a 5 ms gap.

| | Ruby | Rust |
|---|---|---|
| Idle | replies=1: 10/10 | replies=1: 10/10 |
| Busy | **3 replies: 17/20**, 1 reply: 3/20 | **1 reply: 20/20** (8 flooders) |

The misaligned tail `00 03 0a 00 02 00 03 0a` also swallows the complete frame 3. So the loss covers more than the split frame.

**Garbage tail → invalid command → ErrorMAX (crafted; `exp_craft.txt`).**
- Setup: five keep-alive frames with a crafted body, `00 07 | 00 03 | 00 02 ff ff 0a | 0a`, each cut after byte 4 with a 5 ms gap. The tail `00 02 ff ff 0a 0a` parses as command 0xFFFF.

| | Ruby | Rust |
|---|---|---|
| Unsplit (gap 0) | replies=5: 3/3 | replies=5: 3/3 |
| Idle, split | replies=0, server closed: 5/5 (4 invalid numbers, then ErrorMAX → `logout` → `close_connection`) | replies=0, server closed: 5/5 (identical) |
| Busy, split | **replies=5: 9/10** (replies=3: 1/10), connection kept | **replies=0, server closed: 10/10** |

## Findings

### A49-1 (= A48-1) CONFIRMED, low
- **Rust (net.rs:1122, 1130-1138, 1166-1176).** It reads the socket before it takes the reactor, and dispatches later-arriving bytes as a separate chunk. Under load this splits a client frame that Ruby/EM reads whole.
- **Ruby (ulserver.rb:57-61, 124-144, together with EM `Read` running only on the reactor's turn).** A frame split across segments survives when the reactor's busy time is at least the gap between them.

```ruby
if data[i+len+2] == "\n"   # partial frame: dropped, no buffering (both sides)
```

```rust
n = rd.read(&mut buf) => ... Ev::Read(n)          // read now
... lock_reactor(...) ... read_may_run(...)       // then wait for the reactor
let polled = { ... rd.read(&mut buf) ... };       // later bytes = separate chunk
```

- **Observed effects.** Each needs a busy server and a gap of 1-100 ms:
  - (i) the command is lost silently in Rust but executed in Ruby;
  - (ii) complete commands that follow it in the same client write are lost too;
  - (iii) with a tail that happens to look like a frame, the result is an invalid command number, and after 5 such tails Rust disconnects via ErrorMAX, while Ruby serves all 5.
- **Idle server.** Identical behaviour, where both drop the split frame.

**Reachability.**
- **Crafted:** easy. Any client can send a command in two writes a few ms apart while the server is loaded.
- **Normal clients:** only when one client write becomes two TCP segments that reach the server with a gap. That happens with frames larger than the path MSS (about 1.4 KB; Unlight command frames are usually far smaller), or when the client flushes header and body separately (client code not reviewed).
  - Back-to-back segments over mobile links usually arrive less than 1 ms apart, or are coalesced. A retransmitted second segment comes at least one RTO (≥200 ms) later, which is longer than a normal Ruby turn, so both servers lose it.
  - The window where only Rust loses is therefore narrow in normal play: a large frame, a ms-level gap, and a Ruby turn longer than the gap.

**Confidence:** high (CONFIRMED by running both real ChatServers; numbers above).

### A49-2 (= A48-2) mechanism CONFIRMED, end-to-end NOT RUN, low
- **Kernel behaviour (`r49a/rst.py`).** On Linux, when data is followed by an RST, `recv` returns the data (100 bytes), then `ECONNRESET`, then 0. So data and the reset reach the same read turn.
- **EM 1.2.7, em.cpp:572-603.** `RunOnce` = `_RunTimers` → `_RunEpollOnce` (reads; on `r<0` `Close()`) → `_DispatchHeartbeats` → `_CleanupSockets` (unbind).
  - The unbind therefore comes after the other descriptors read in the same epoll batch, but before the next turn's timers.
- **Rust:**
  - net.rs:1170-1176: `Err` ends the chunk loop.
  - Main loop 1122: `Err`/`Ok(0)` → `closing`.
  - 1207: `lock_reactor` with no `read_may_run`/turn check.
  - Meanwhile a timer task, or another connection's read that began after this turn's poll, can take REACTOR first and start a new turn. That is A48-2 as stated.
- **Why not run end-to-end:**
  - In ChatServer before login, unbind has no logged or observable effect.
  - Chat's only timer runs every 60 s.
  - The case that matters (a duel walk before `logout_duel`) needs a logged-in Game or Raid duel, and this environment's crypt deployment (`crypt.rb_orig`'s XOR `encrypt` returns an Array) makes an encrypted login impractical here.

**Classification:** LIKELY at run time, mechanism verified in source and kernel.

## Side observations (not findings)
- Under a sustained flood with logging off, the Rust Chat process was OOM-killed twice: 8 flooders, and later again with 4 flooders right after a restart. It is faster than the Python flooders drain replies, and the per-connection outbound queue is unbounded. EM is also unbounded but processes more slowly. This matches A48 §3 (unbounded on both sides), so it is not reported as a difference.
- Server logs under flood filled the disk once. Later runs sent Ruby's logger and Rust's stdout to /dev/null, so the comparable-load rows come from two server configurations (noted above).

## Coverage stats
- Receive-path defs in scope: 3 Ruby (`receive_data`, `data2command`, `do_command`) + EM `Read`/`RunOnce`. All reviewed and mapped. 0 not found.
- Experiments: (a) 4 gaps × 20 trials × 2 servers; (b) saturated: 4 gaps × 20 × 2; comparable load: 6 gaps × 30 (or 10) × 2; multi-frame and crafted ErrorMAX tests.

## Artifacts
In `scratchpad/r49a/`:
- scripts: `split.py`, `lat.py`, `craft.py`, `rst.py`;
- results: `exp_*.txt`, `latency*.txt`;
- `schema_from_ruby.db`.

EM 1.2.7 is now built in `scratchpad/gemhome`.
