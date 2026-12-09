# Round 55 B: recheck at ab3b1ac (rust-backend), with runs

## Rules and setup

**Rules followed.**
- Not read: tests/ (including tests/reactor.rs and tests/chat_turn.rs), fixtures, tools/compare, tools/legacy, READMEs, `*.md`, memory, commit messages.
  - A `git log` call was refused by the permission check and was not retried.
- Rust comments claiming parity were ignored.
- /home/user/Unlight was not modified.
- Baseline: pre-2.7 Ruby production behaviour. The oracle is real, unmodified Ruby 2.7.8 servers.

**Commit.** `git fetch origin rust-backend` gave FETCH_HEAD = **ab3b1acf1f147992af8808376cb322b45440242e** (the expected ab3b1ac).

**Diff reviewed.** `git diff 89927e1 FETCH_HEAD -- server-rs/crates/*/src`. It touches six files:
- net.rs (254 changed lines);
- db/profound.rs;
- db/ranking.rs;
- db/rmarshal.rs;
- services/raid.rs;
- time.rs.

The diff also has an inline `#[cfg(test)]` vector in rmarshal.rs. It was not used as evidence.

**Builds.**
- Server: `git archive ab3b1ac server-rs` → scratchpad/r55b/src, release build of `unlight-server` (5m29s, exit 0). Copied to r55b/h/unlight-server (sha256 92b03988cf1beed2…).
- Cache harness `r55b/fh` (a path dependency on that crate) for F4 and F6.
- `target/` was deleted afterwards.
- For A/B runs, the 89927e1 binary from r54a (`unlight-server-8992`) was run beside it on 23043.

**Harnesses.**
- Copied from scratchpad/r54a/h (the A-recheck scripts) to r55b/h, with ports moved from 227xx to 230xx:
  - Auth 23001/23002, Lobby 23011/23012, Match 23021/23022, Chat 23041/23042, old Chat 23043;
  - memcached **11281** for Ruby and **11280** for Rust.
- Cache tests: r55b/f, using the Ruby tree of r54bm with `db_config` pointed at shared memcached **11279**, and ports 23061/23062.
- Ruby Auth needs `-roptparse` and the gmp shim `stubg`. run55.sh first started it without those (it died). It was restarted by hand (pid file `rb_auth2.pid`) and the Auth cells were rerun.
- Load frames are 16 bytes, at most 10,000 per burst. The flood test uses 64-byte frames (see the harness note in its section).
- Logs went to /dev/null or were capped at 2 MB.

**Teardown.** All servers, clients and the memcached instances 11279/11280/11281 are stopped. The other agent's ports (229xx, memcached 11282/11283) were not touched. Disk: 47 GB free.

**Contamination caveat.**
- The first full pass (`r55b/h/out/`, run55.sh) partly ran at the same time as my cache tests: Ruby/Rust boots on 11279, at load average 4–8.
- Two of my probes also logged in as uid 11/12 on Match while the Rust stale53 was running. That broke its W socket. The thread died between SIGSTOP and SIGCONT, which left the Rust Match server SIGSTOPped until I sent SIGCONT.
- All cells that this could have affected were rerun in a quiet state (`r55b/h/out2/`, rerun.sh, load average ≈ 0.1–0.3). The table uses the quiet reruns. The contaminated numbers are listed only where they differ.

## Code changes at ab3b1ac (what was reviewed)

### net.rs
- **EmTurn ready-list model.**
  - New `delivered` and `prev` maps.
  - `open_poll` (l. 829) keys each ready descriptor:
    - a previous-turn descriptor still ready keeps its old key (LT head);
    - one accepted in the previous turn gets `now` (`ADDED`, l. 532 sets `turn_seq()+1`);
    - armed write-only descriptors get `now+1ns` (`WRITE_ARMED`, maintained by `sync_armed`);
    - others get their data arrival.
  - `in_poll` (l. 861) excludes a descriptor whose event already ran this turn (the N54-1 fix) and one not yet added to epoll (the N54-2 fix).
- **Write turn.** It waits at `after_all()` and takes the place the poll gives it (the N54-3 fix).
- **Close.**
  - `close()` now also flushes when this turn's poll still holds the descriptor's write event (`write_event_pending`, l. 319).
  - A control-message close of a descriptor whose data is in this turn's poll sets `read_closed` (l. 1534/1716), so its `Read()` still runs (the N54-4 fix).
- **Idle tracking.** `ReactorGuard` and `IDLE_AFTER`/`epoll_wait_began` (l. 624/649) record when the reactor was last idle, to decide whether an LT link survived.
- **Checked against EM 1.2.7 and the kernel.**
  - `RunOnce` order: timers, `_AddNewDescriptors`, `_ModifyDescriptors`, epoll (rb_wait_for_single_fd + `epoll_wait(…, 0)`), `_CleanupSockets`.
  - Events are iterated in `epoll_events[i]` order, Read before Write.
  - LT items are re-added with `list_add_tail` during `ep_send_events`, so they sit ahead of later `ep_poll_callback` arrivals.
  - The ppoll scan drops not-ready items without reordering the rest.
  - `ep_insert`/`ep_modify` link at the tail only when not already linked.
  - `_WriteOutboundData` has no close check.
  - No new modelling error was found in that reading. The residual windows are timers to `_ModifyDescriptors` to poll, which are sub-millisecond.

### Cache
- **F1.** ranking.rs:288 `percent_cash_key()` builds the key from `UNLIGHT_RUBY_SRC_DIR`.
- **F4.** `BossBuff.limit` is now in nanoseconds (`time::now_nanos`), and raid.rs divides by 1e9.
- **F6.** In rmarshal.rs:
  - the Loader `C` arm reads the next type byte with the outer `ivar` flag (l. 712);
  - the Dumper writes `IC:` through `string_of` (l. 275/421).

## Status table

| Item | Status | Evidence (ab3b1ac, quiet runs unless noted) |
|---|---|---|
| **N52-1 remainder** (N52-6 backlog, X's fav reply, n526f `backlog frz`) | **PARTIAL** (improved) | Rust d = 1 ms: fav reply **27/30 + 27/30**, DB 30/30 + 30/30, KA reply 29/30 + 29/30. Ruby d = 20 ms: 10/10 + 10/10 on all three. r54: 24/30. Loaded first pass: 9/30 fav (contaminated) |
| **N54-1** (more than 10 chunks re-read in the same turn) | **FIXED** | flood, W idle at the freeze (warm-up 1 M KA, WS = 20 s): Z at index **2560 in 4/4** with server Recv-Q 222 KB / 131 KB / 222 KB / 131 KB (the cell where r54 gave 4992/5008), and 3/3 more at 103–512 KB. Ruby 3/3 at 2528 (Recv-Q 47–64 KB); Rust warm 0: 5/5 at 2528 |
| **N54-2** (accepted connection's first read in the accept turn) | **FIXED** | acc.py, slow load (`SLOW=1`; turn 1.43 s Rust / 1.37 s Ruby): **Y fail** (Z's auth_start served first) Ruby 4/4 + 4/4 (d = 20/50), Rust 10/10 + 10/10 + 6/6 (d = 20/50/1) |
| **N54-3 Chat** (n522: X's write-only event vs same-turn reads; m1 + m2) | **FIXED** | Rust d = 1: m1 + m2 **29/30**, d = 2: **30/30**; ctl d = 1: m1 20/20. Ruby main 10/10 m1 + m2, ctl 10/10 m1 |
| **N54-3 Match** (wpush double login: Ruby `6 9 4 EOF`) | **NOT FIXED** | Rust `6 9 EOF` **30/30** (d = 3/8/15 ms). Ruby d = 60: `6 9 4 EOF` 9/10 (+1 `6 9 16 4 EOF`). Controls: Ruby d = 1500 `6 9 EOF` 4/5 (+1 with 16), Rust d = 500 5/5 |
| **N54-4** (idle X pushed out with its data in the same turn; n526f `ctl frz`) | **FIXED** | Rust d = 1: DB applied **60/60** (quiet). Ruby 10/10 + 10/10. Also Rust d = 3: 30/30 (first pass) |
| Chat R50-1/R50-2 (stop_chat YX/XY) | no regression | YX: Y got X's message, Ruby 10/10, Rust 30/30. XY: 0/10 vs 0/30 |
| Lobby YX/XY (stop_lobby) | no regression | DB applied, X reply 0, Y login ok, X EOF: Ruby 10/10 × 2, Rust 30/30 × 2, all identical |
| Match R51-3 (stop_m dataRST/RST/FIN) | no regression | Joined Ruby 30/30, Rust 60/60. Frames `upd+Bob del exit_ok`, with an extra keep-alive `16` in Ruby 2/30 and Rust 2/60 (timer noise, as in r54) |
| N52-3 (stale53 timer close straddling W's turn) | no regression | **Run 1** (dfr 0.3/0.5/0.7), all three Rust groups: the tick landed in the freeze, before W's read (X closed at +0.6/+1.4/−2.5 ms after the send), so they are not in the target regime. All got `16 4 EOF`, which EM gives too when the timer is due at the turn start. **Run 2** (dfr 0.6/0.75/0.9): g0 Rust `6 9 16 4 EOF` 3/3 (identical to Ruby); g1 `6 16 4 EOF` 3/3 (the r54 turn-split signature: the exit frame in a later read); g2 pre-tick `16 4 EOF`. Ruby (same run): g0/g2 `6 9 16 4 EOF` 6/6, g1 pre-tick `16 4 EOF` (tick 16 ms before the send). No page loss |
| N52-4 (n524b) | no regression | Rust d = 25/35: `upd+Bob` 28/30 + 28/30, `upd+Bob 16` 2 + 2. Ruby 10/10 `upd+Bob`. B is never kicked; the extra is the `16` timer ping |
| **F1** PERCENT_CASH key | **FIXED when configured; differs by default** (PARTIAL) | See F1 |
| **F4** prf buff `:limit` | **PARTIAL** | Values are ns-exact both ways. Bytes are not equal (ivar order): N55-1 |
| **F6** `IC:` read/write | **FIXED** | String-subclass round trips are byte-equal. Residual loader gaps (unreachable): N55-2 |

### Cache item details

**F1 run** (shared memcached 11279, flow DB, real servers):
- **Ruby.** Ruby `lobby.rb` started from r55b/f/rb/src wrote
  `unlight:percent_cash__tmp_claude-0_-home-user_8c5e7848-…_scratchpad_r55b_f_rb_src_model`, flag 1, TTL 0, 683-byte value.
- **Rust with the variable set.** Rust lobby with `UNLIGHT_RUBY_SRC_DIR=<that src dir>`, and also with a trailing `/`, wrote the **byte-identical line**: key, flag, TTL and value. `cmp` was equal for both.
- **Rust with the variable unset.** The key is `unlight:percent_cash_src_model`, with the same value bytes. No Ruby install can produce that key: `lobby.rb` puts `File.expand_path(File.dirname(__FILE__))` on `$:`, so `__FILE__` of rare_card_lot.rb is always absolute.
- **Symlinked directory.** Ruby started from a symlinked directory uses the **physical** path (getcwd): `…/r55b/f/rb/src`, not `…/rblink/src`. An operator must therefore give the resolved path. This is configuration, not code.

**F4 run** (Ruby 2.7.8 via `rb_buf.rb`, which loads `unlight` like a server; Rust harness on the same memcached):
- Ruby `set_boss_buff(3,5,2)` and `(4,7,1)`, then Rust `unset_boss_buff(99, Some(0))`, which rewrites both entries.
- Rust read limits `1796790928805332604` and `…868805629376` ns. These are exact. Ruby loading Rust's bytes gives `==` hashes with nsec 805332604.
- Ruby's own unset on the same input gives bytes equal to its input.
- **Rust's bytes differ from Ruby's.** The only difference is the Time ivar order (N55-1).

**F6 run** (Ruby 2.7.8 `Marshal.dump` variants → Rust `load` → `dump`):
- **Byte-equal:** `S` < String in UTF-8, binary (`C:`) and US-ASCII; `S` inside a Hash (key and value); an empty `S`; Hash and Array subclasses.
- **Different (pre-existing loader gaps, unreachable):**
  - `S` with Shift_JIS encoding: the encoding name is lost ("other");
  - `S` or String with an extra ivar: the ivar is dropped;
  - shared `S`: see N55-2.
- At 89927e1 every `IC:` value desynced the stream.

## New or remaining differences (BRIEF format)

### N55-1 (low; CONFIRMED by run): Marshal Time ivars are written in a fixed order; Ruby writes them in its String ivar-index order
- **Ruby.** time.c `time_mdump` (2.3.8 / 2.6.10 / 2.7.8 sources checked) sets the ivars nano_num, nano_den, submicro, [offset], zone on the dump string. Since Ruby 2.3, a String's generic ivars are stored, and written by `w_ivar`, in the order of String's `iv_index_tbl`. That order is fixed by the first time each ivar name was set on any String in the process.
  - A booted server dumps and loads local model Times (offset, zone) before any nanosecond Time, so it writes **zone first**.
  - Run: Ruby `set_boss_buff` after `require 'unlight'`:
    ```
    …0d 24ad1fc0 d449cc8d 09 3a097a6f6e65 4922 08555443 063a064546 3a0d6e616e6f5f6e756d 69025c02 …
    ```
    That is `:zone "UTC"`, then `:nano_num`, `:nano_den` and `:submicro`.
  - A fresh `ruby -e` whose first dump is a nanosecond Time writes nano_num first. A process that dumped `Time.at(0).utc` or a local Time first writes zone first. Both were shown by run.
- **Rust.** rmarshal.rs:350-379 `Dumper::time` always writes:
  ```
  self.symbol("nano_num") … self.symbol("nano_den") … self.symbol("submicro") … self.symbol("zone")
  ```
- **Trigger.** Any Rust write of `prf_N_buffs` (`set_boss_buff`, `unset_boss_buff`), and any other cached Time with a sub-microsecond part.
  - The entry has the same length and loads `==` on both sides.
  - The bytes differ, and so do later object-link indices (`@\x07` vs `@\x08` for the shared "UTC").
  - Times without nanoseconds (model rows) are unaffected; they were byte-identical in r54 B.
- **Confidence:** high.
- **Caveat.** The exact production Ruby version is unknown. Any 2.3–2.7 build behaves as shown. Ruby < 2.3 (per-object st_table, insertion order) would match Rust.

### N55-2 (low; UNREACHABLE; CONFIRMED by run): an `@` link to a `C:`/`IC:` object loads as the plain inner String
- **Rust** rmarshal.rs:559-561 and 712-717. The object table entry is reserved by the inner `"` value. `UClass` itself is never stored, so `@n` resolves to `Str`.
- **Run.**
  - Ruby `Marshal.dump([s, s])` with `s = S.new("zz")` loads in Rust as `[UClass("S","zz"), Str("zz")]`, and is re-dumped without the class.
  - The same happens for binary `C:` (pre-existing) and for a later back-reference.
- **Related, also pre-existing:**
  - non-encoding ivars on Strings are dropped;
  - encodings other than UTF-8, US-ASCII and binary come back as `Other("other")`.
- **Reach.** No Unlight cache value contains String subclasses. Unreachable today.

### N54-3 (Match) remains (low → visible; CONFIRMED by run): pushout's `sc_channel_exit_success` never reaches X
- **Ruby.** `pushout` → `logout` → `do_logout` → `sc_channel_exit_success` (`send_data` straight into X's outbound pages) → `close_connection`.
  - In the wpush case, EM's later Write event for X in the same poll writes the 4 with 6 and 9.
- **Rust.** matching.rs:2082/2086, `leave` → `deliver(&st, out, Some((k, ctx)))`.
  - Because X's own entry is still in `st` (`st.c(k)`), the frame goes into **X's own control queue** (matching.rs:672-673, `c.tx.send(Control::Send(..))`).
  - Then `ctx.close()` runs.
  - When X's task handles the queued `Control::Send`, `send_frame` drops it: net.rs:277-280, `if self.closing && !self.keep_pending { return; }`.
- **Consequence.** The ab3b1ac net.rs fix (`write_event_pending` → flush) cannot apply.
- **Timestamp probe** (`wprobe.py`): Y's login was sent 3 ms after W's burst, and W's turn ended about 12 ms after that. X received `6`, `9` and `EOF` together at 12.5–13.3 ms. So Y ran inside W's turn and X's pages were written, but the 4 was dropped.
- **Run:** Ruby `6 9 4 EOF` 9/10 against Rust `6 9 EOF` 30/30.

### N52-1 residual (part of PARTIAL)
- n526f `backlog frz`: Rust fav reply 27/30 in two separate 30-trial runs. Ruby 20/20.
- The KA reply is also missing in 1/30 of each run (Ruby 20/20). That means X's earlier page was dropped in that trial too.
- The mechanism was not isolated. It may be the d = 1 ms window (the second freeze landing after C-1 ended, with an idle `epoll_wait` in between). But Ruby at d = 20 never shows it, and r54's 24/30 has only improved to 27/30.

## Non-findings and harness notes
- **Flood message loss.** With 64-byte frames, after a 16 MB warm-up both Rust binaries (ab3b1ac and 89927e1) sometimes lost the tail of W's messages (O got 6959, 5965 or 4527 of 8001; server queues empty; not recovered after 60 s or after draining W).
  - It happens exactly when the server's Recv-Q at the freeze is not a multiple of 64 bytes or tiles badly. That is the known "both sides drop partial frames" behaviour.
  - Ruby never reached a Recv-Q above 64 KB, so this cell has no Ruby run.
  - Not counted.
- **Flood ordering under a busy W.** Without a long settle (WS = 3 s, W still draining warm-up pages), Rust gave Z at 0, 512 or 5008. That is consistent with EM's LT order when W's read of the frozen turn had already been polled, so it is not counted.
- **N54-2 with KA load.**
  - Rust's KA turn is only a few ms, so Z at d ≥ 4 ms arrives after it and Y is served first (Rust 30/30 + 6/6 "Z fail").
  - Ruby's 0.1–0.2 s turn keeps Z inside it (Ruby d = 4/20/50: "Y fail" 6/6 × 3).
  - After the turn both agree: d = 300/1000 gives "Z fail" 6/6 on both sides.
  - This is a speed difference, so the slow-load cells decide.
- **Loaded first pass (out/)**, kept for the record:
  - n526f backlog: DB 25/30, fav 9/30;
  - ctl d = 1: DB 54/60;
  - n522 d = 1: m1 + m2 14/30, none 9/30;
  - n522 ctl: none 7/20.
  - A same-time A/B probe (n522p, quiet) gave ab3b1ac m1 + m2 28/30 against 89927e1 12/30, and both binaries had occasional "none" when W's turn started after Y's data had arrived. That case gives "none" in EM too.

## Counts
- **Items rechecked: 9** (N52-1 remainder, N54-1, N54-2, N54-3 Chat, N54-3 Match, N54-4, F1, F4, F6).
  - **FIXED 4:** N54-1, N54-2, N54-3 Chat, N54-4. F6 is also FIXED; see the summary below.
  - **PARTIAL 3:** N52-1 remainder, F1 (equal when configured, different by default), F4.
  - **NOT FIXED 1:** N54-3 Match. Root cause: service-level self-queue, not net.rs.
  - F6 is FIXED for its stated gap, with unreachable residuals in N55-2.
  - Summary: **FIXED 5** (N54-1, N54-2, N54-3 Chat, N54-4, F6), **PARTIAL 3**, **NOT FIXED 1**.
- **Core regression suites: 6** (Chat YX/XY, Lobby YX/XY, Match stop_m ×3, N52-3, N52-4, and n522 ctl). **No regression.**
- **New differences: 2**, both low:
  - N55-1 (Time ivar order; confirmed, reachable through prf buffs);
  - N55-2 (link to a String subclass; unreachable).
- The N54-3 Match cause is now pinpointed (matching.rs:2086 → net.rs:277).
- **Trials (quiet unless noted):**
  - stop_chat 60 Rust / 20 Ruby; stop_lobby 60/20; stop_m 60/30;
  - n526f 60 + 60 + 30 + 30 Rust / 40 Ruby;
  - n522 80 + 60 Rust / 30 Ruby; n522p A/B 30 + 30 + 16;
  - wpush 30 + 5 Rust / 15 Ruby; wprobe 3 + 2;
  - n524b 60 / 10; stale 18 X Rust / 18 X Ruby;
  - acc 72 Rust / 46 Ruby;
  - flood about 28 Rust / 5 Ruby;
  - cache: 3 Ruby boots, 4 Rust boots, 24 + 4 Marshal variants.
