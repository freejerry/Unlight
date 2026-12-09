# Round 56 B: recheck at d89223e, then 34df570 (rust-backend), with runs

## Rules and setup

**Rules followed.**
- Not read: tests/ (tests/reactor.rs shows in the diff stat and was not opened), fixtures, tools/compare, tools/legacy, READMEs, `*.md` in the repo, memory, commit messages.
- Rust comments that claim parity were ignored.
- /home/user/Unlight was not modified. The only git call that changed anything was `git fetch origin rust-backend` (FETCH_HEAD = 34df570dfa95…), which only moves refs.
- Oracle: real, unmodified Ruby 2.7.8 servers and EM 1.2.7 source (scratchpad/gems/src/eventmachine-1.2.7/ext).

**Code reviewed.**
- `git diff ab3b1ac d89223e -- server-rs/crates`: only net.rs is in scope (`close_mark`/`close_writes`/`pre_close`, `run_own`, `write_after_read` in the read path). The profound/watch_duel/duel_ctrl parts of cb3425a/0885cd8 had been rechecked already.
- The coordinator then announced 34df570. `git diff d89223e 34df570 -- server-rs/crates/unlight-server/src` covers:
  - net.rs: `CURRENT_CONN` task-local, `Lent.2` ("own"), and `run_own` after every `run_control` in `lock_reactor` and `Ev::Control`;
  - ranking.rs: F1 default and canonicalisation;
  - rmarshal.rs: N55-1 and N55-2;
  - main.rs and unlight-admin.rs: `set_db_path`.

**Builds.**
- d89223e from `git archive` in scratchpad/r56b: `r56b/h/unlight-server-d892`.
- 34df570 from `git archive` in scratchpad/r56c: `r56b/h/unlight-server` (sha256 00e7dc13…).
- ab3b1ac (`r56b/h/unlight-server-ab3b`, from r55b) for A/B.
- Cache harness: `r56c/fhbin`, built against the 34df570 crate.
- All `target/` dirs were deleted.

**Harness.**
- r55b/h was copied to r56b/h with ports moved to 233xx: Auth 23301/2, Lobby 23311/2, Match 23321/2 (+23323 ab3b, +23324 d892), Chat 23341/2.
- memcached: 11274 for Ruby, 11273 for Rust.
- Ruby Auth gets `-roptparse` and the gmp shim from start.sh.
- Cache tests: r55b/f copied to r56c/f, with memcached 11274 used alone (before the network runs) and Lobby on 23361–23369.
- Frames are 16 bytes and loads are ≤ 10,000 frames. The flood test uses 64-byte messages, as in r55.

**Conditions.** Load average 0.2–1.6 during the runs. The other agent's cargo build overlapped only the first d89223e wpush cells.

**Harness incident.** A Ruby Match process from the aborted d89223e run (pid 20948) survived. The 34df570 pass's fresh Ruby Match could not bind 23321 and exited.
- Effect on results:
  - The 34df570-pass Ruby cells for wpush and wself were served by that older process. It runs the same unmodified Ruby code, so those cells stay valid.
  - The Ruby stop_m, n524b and stale cells failed with ESRCH.
- Fix: those cells were rerun (runM2.sh) after killing 20948 and restarting.

**Teardown.** All servers, clients and memcached 11273/11274 are stopped. The other agent's ports and memcached were not touched. Disk: 46 GB free.

## EM model: sends to a connection that is being closed (from ed.cpp / em.cpp 1.2.7)

- `_SendRawOutboundData` (ed.cpp ~685): `if (IsCloseScheduled()) return 0;`
  - What any callback sends after `close_connection` is dropped.
  - What was sent before stays in `OutboundPages`, and `_UpdateEvents` → `Modify()` queues the EPOLLOUT arm for the next `_ModifyDescriptors`. That is the next turn, or the same turn if the send came from a timer.
- `_RunEpollOnce` (em.cpp ~650): per event, `Read()` runs if EPOLLIN, then `Write()` if EPOLLOUT.
  - `Write` → `_WriteOutboundData` has no close check. Only `sd == INVALID_SOCKET` (an immediate `Close()` after a read error/RST) stops it.
  - So pages are written in the close turn only when that descriptor's event in this poll carries EPOLLOUT (armed before the poll and socket writable) **and** the event comes after the close. That includes the descriptor's own event: Read → close → Write.
- `Read()` with `total_bytes_read == 0` (EOF/FIN) → `ScheduleClose(false)`. The same event's `Write()` still writes the armed pages.
- `_CleanupSockets` → `delete ed`:
  - `~ConnectionDescriptor` frees `OutboundPages` unwritten ("Run down any stranded outbound data").
  - `~EventableDescriptor` → `Close()` does `shutdown(SHUT_WR)` and `close`.
  - So pages that no Write of the close turn took are discarded. **Confirmed:** close_connection without after_writing discards pending outbound data at `_CleanupSockets`.

### The Rust design against this model
- **Own read closes itself** (c84648e + d89223e).
  - `write_after_read` is now also set in the normal read path when `backlog` is non-empty and `pages_turn <= turn` (net.rs ~1680). This is EM's IN|OUT event.
  - `close()` records `close_mark` (messages sent so far) and `close_writes`.
  - `run_own` handles queued own messages after each chunk. Those sent before the close (and, at 34df570, sent by this connection's own task: `Lent.2`) are queued with `pre_close`.
  - `write_pages` then writes up to 16 pages.
  - This matches Read → close → Write. Pages are written only when EPOLLOUT was armed for this poll.
- **Pushout from another callback** (34df570).
  - X's `run_control(PushOut)` → `leave` sends `Send(4)` to X's own queue (own = true via `CURRENT_CONN`) → `close()` with `close_writes = write_event_pending()`, which is true only if X's write event is still in this poll's `ready` with armed pages.
  - `run_own` then queues the 4, and X's write event writes `6 9 4`.
  - If X's event already ran this turn, `write_event_pending` is false and the 4 is dropped. EM does the same.
- **Cases where Rust writes and EM would not.** None found in code:
  - `close_writes` requires armed pages (`pages_turn <= turn`, so pages queued by a read callback of this same turn do not count);
  - messages sent after the close (`seq >= close_mark`) and messages from other tasks (`own = false`) are still dropped;
  - after an RST the read-error paths break without writing (EM `Close()`).
  - One theoretical leftover: `write_after_read` stays set on the `Poll::Pending => continue` path (a spurious readiness). It is not reachable in practice.
- **Case where EM writes and Rust does not:** the FIN path (N56-1 below). The idle `select!` takes `peek → Ok(0)` → `eof_unread` (net.rs:1662). That path never writes the backlog that arrives while it waits for its turn; the unbind clears it (net.rs:1916-1917). The write-turn path at 1641 does write, but only if a page was already queued before the FIN was seen.

## Status table (final binary 34df570 unless noted)

| Item | Status | Evidence |
|---|---|---|
| **Own-read close writes armed pages** (c84648e/d89223e target; new probe wself `logout`) | **FIXED** at d89223e and 34df570 | X logs out in the turn after W's broadcasts. Ruby `6 9 4 EOF` 10/10 (post), 10/10 (pre). **ab3b1ac: `EOF` 15/15 + 10/10** (it lost the earlier pages too). d89223e: `6 9 4 EOF` 15/15 + 10/10. 34df570: 15/15 + 15/15 (post, d = 3/8) and 15/15 (pre). Controls after the turn: Ruby `6 9 EOF` 4/5 (+1 with `16`), Rust `6 9 EOF` 5/5 |
| **N54-3 Match** (wpush double login, Ruby `6 9 4 EOF`) | d89223e: **NOT FIXED** (`6 9 EOF` 30/30 at d = 3/8/15). 34df570: **PARTIAL** | 34df570: d = 3: **10/10**, d = 5: **20/20**. d = 8: 7/10 (wpush) and 6/10 (wprobe). d = 15: 2/10, but wprobe shows X's 6/9 arriving *before* Y's send there (out of regime, correct as `6 9 EOF`). Ruby d = 60: 10/10. Ruby wprobe at d = 160/172: 18/18 with the 4 whenever Y's send was ≥ 5.9 ms before X's write; 1 miss at 4.1 ms. Rust d = 8 misses had Y's send 2.2–11.7 ms before X's write (2.2/2.4/5.9/8.2/11.7), and 4 came through at 5.8–11.0. So the drop is fixed, and an ordering residual remains at the end of W's turn: X's write runs before Y's read even when Y arrived ≥ 8 ms earlier |
| **N52-1 remainder** (n526f backlog frz, Rust d = 1 ms) | **PARTIAL** (unchanged) | Rust: fav reply **25/30 + 27/30**, KA reply 28 + 27, DB applied **29/30** + 30/30. Ruby d = 20: 10/10 on all. r55: fav 27 + 27, KA 29 + 29, DB 30 + 30. The KA loss (5/60) and the one DB miss have no EM regime that explains them (see N52-1 residual). Mechanism not isolated |
| N54-1 | no regression (small-queue cell only) | flood, warm 0: Z at 2528, Ruby 3/3, Rust 5/5. The 1 M-frame warm-up cell was not rerun (load limit). The chunk re-read code is unchanged since ab3b1ac |
| N54-2 | no regression | acc SLOW: "Y fail" Ruby 4/4 + 4/4 (d = 20/50), Rust 10/10 + 10/10 |
| N54-4 | no regression | n526f ctl frz: Rust DB 60/60. Ruby 10/10 |
| N54-3 Chat (n522) | no regression (noise) | main: Rust d = 1: m1 + m2 29/30 (1 m1 + Y_m2); d = 2: 29/30 (1 none). Ruby 10/10. ctl d = 1: Rust m1 18/20 (**2 none**), Ruby m1 10/10. r55: 20/20. "none" occurs when W's turn starts after Y's data, which EM also gives (r55 A/B); not counted |
| Chat YX/XY (stop_chat) | no regression | YX: Y got X's message, Ruby 10/10, Rust 30/30. XY: 0/10, 0/30 |
| Lobby YX/XY (stop_lobby) | no regression | DB 10/10 vs 30/30. X reply 0 on both. Y login and X EOF all identical, both orders |
| Match stop_m dataRST/RST/FIN | no regression | Joined Ruby 30/30, Rust 60/60. Frames `upd+Bob del exit_ok`: Ruby 30/30, Rust 59/60 (+1 timer `16`) |
| N52-3 (stale53, dfr 0.6/0.75/0.9) | no regression (improved) | Rust: g0 `6 9 16 4 EOF` 3/3, **g1 `6 9 16 4 EOF` 3/3** (r55: `6 16 4 EOF`), g2 pre-tick `16 4 EOF` 3/3. Ruby: `6 9 16 4 EOF` 9/9. No page loss |
| N52-4 (n524b) | no regression | Rust d = 25: `upd+Bob` 29/30 (+1 `16`); d = 35: 30/30. Ruby 10/10 |
| **F1** PERCENT_CASH key | **FIXED** (caveat) | Real Ruby lobby against Rust lobby on a shared memcached: all 8 cells **byte-identical** (key, flags, TTL, 341-byte value). Ruby: cd + relative; cd into a symlinked dir; absolute path through a symlink from `/`; absolute physical path. Rust: default with a physical db path; default with the db through a symlink; default with a relative db; env set to the symlinked src; env set to the physical src with a trailing `/`. Caveat: see N56-2 |
| **N55-1** Time ivar order | **FIXED** | A booted Ruby (`rb_buf.rb set`, after `require 'unlight'` + `Profound[1]`) wrote `prf_1_buffs`. Rust `unset_boss_buff(99)` rewrote it: **bytes identical** (155 B, flags 1, TTL 10800). Rust `set` bytes, loaded and re-dumped by a booted Ruby: `redump_same=true`. Booted-Ruby variants: all 11 Time cells round-trip `same` |
| **N55-2** `@` link to C:/IC: | **FIXED (load)**; dump residual | Booted Ruby `[s, s]`, `[x, x]` (binary `C:`), later and nested links, a Hash key/value pair and mixed symbols: Rust now loads every link as `UClass` with the right class. Ruby loading Rust's re-dump gives `==` values with equal classes. The bytes still differ: the Rust Dumper writes each occurrence in full instead of `@n`, so Ruby gets 4 objects where it had 3 (N56-3, unreachable). Pre-existing loader gaps unchanged (unreachable): Shift_JIS → `other`, extra String ivars dropped |

## New or remaining differences (BRIEF format)

### N56-1 (low; CONFIRMED by run): a client's FIN loses the pages queued for it in that turn; EM writes them before closing
- **EM.** X's FIN arrives during turn T, while another callback in T queues pages for X (Match: W's create/exit room broadcasts 6, 9). In T+1, X's event is IN|OUT:
  - `Read()` reads 0 bytes → `ScheduleClose(false)`;
  - `Write()` then writes the pages, since `_WriteOutboundData` has no close check;
  - `_CleanupSockets` closes the socket.
  - The half-closed client receives `6 9 EOF`.
- **Rust** net.rs:1662: the idle `select!` sees `peek → Ok(0)` and sets `eof_unread`. The `read_turn` at 1794 handles the incoming `Send` messages into `backlog`, but nothing writes them. The unbind block clears them (1916-1917: `ctx.pending.clear(); ctx.clear_backlog();`).
  - Only when a page was queued before the FIN was seen does the write-turn path (1641: `write_pages(); clear_backlog()`) write it.
- **Run** (`wself.py … fin`, Match):

  | | Ruby (d = 60) | Rust 34df570 / d89223e / ab3b1ac |
  |---|---|---|
  | post (FIN before the first page) | `6 9 EOF` 10/10 | `EOF` 15/15 + 15/15 / 15/15 / 15/15 |
  | pre, d = 3 | `6 9 EOF` 10/10 | `EOF` 15/15 / 10/10 (ab3b) |
  | pre, d = 8 | – | 34df570: `6 9 EOF` 7/10, `EOF` 3/10 |
  | after the turn (Ruby 1500 / Rust 500) | `6 9 EOF` 5/5 | `6 9 EOF` 5/5 |

- **Reach.** Only clients that half-close (`shutdown(SHUT_WR)`) and keep reading. A client that fully closes cannot see the difference. Pre-existing (ab3b1ac has it). It is the FIN counterpart of the d89223e fix.
- **Confidence:** high.

### N56-2 (low; config-dependent; CONFIRMED from Ruby source): the F1 key is canonicalised; Ruby ≤ 2.3 keeps a symlinked load path
- **Rust** ranking.rs:291-300:
  - `UNLIGHT_RUBY_SRC_DIR` is passed through `std::fs::canonicalize`;
  - the default is `canonicalize(dirname(db)).parent()/src`.
- **Ruby.**
  - Ruby 2.4–2.7 load.c `rb_construct_expanded_load_path` uses `rb_check_realpath`, so `__FILE__` of `model/rare_card_lot.rb` is physical. Confirmed by run in 2.7.8/3.x, including an absolute launch through a symlink.
  - **Ruby 2.3.8** load.c:86 uses `rb_file_expand_path_fast`, which is logical.
  - The production launcher `bin/lobbyserver` does `Daemons.run("#{File.expand_path(__FILE__)…}/src/lobby.rb")`. On a ≤ 2.3 Ruby started through a symlinked path (for example a `current` release link), the Ruby key contains the symlink. Rust then cannot produce it, even with the variable set (at ab3b1ac the variable was taken verbatim).
- **Also.** The default assumes the SQLite file sits in `<server>/data/`. A Rust deployment with its DB elsewhere gets a different key unless the variable is set.
- **Confidence:** high for the mechanism. Production Ruby version and layout are unknown.

### N56-3 (low; UNREACHABLE; CONFIRMED by run): the Marshal dumper does not keep object identity for shared String-subclass objects
- **Rust** rmarshal.rs, `Dumper`: values carry no identity, so a `UClass` that appears twice is written twice.
- **Run.** Ruby `[s, s]` dumps as `[IC:S "zz" E, @6]`. After a Rust load and dump it becomes two full objects: `==` and same classes, but distinct objects in Ruby, and different bytes.
- **Reach.** No Unlight cache value holds String subclasses. Left over from N55-2 (the load side is now fixed).

### N54-3 Match residual (part of PARTIAL above)
- At d = 8 ms (Y's login arriving near the end of W's turn), Rust still writes X's `6 9` before running Y's read in 7 of 20 trials. Timestamps show Y's data was sent up to 11.7 ms before X's write. Ruby, with comparable margins (≥ 5.9 ms), always wrote the 4 (18/18).
- The drop mechanism (matching.rs `leave` → own queue → `send_frame` dropped) is fixed by 34df570.
- This residual is the ready-list ordering at a turn boundary. Not isolated further.

### N52-1 residual (part of PARTIAL)
- n526f backlog frz: fav reply 52/60 against Ruby 10/10.
- The KA reply (a page from turn C-1, armed in C) was lost in 5/60 and the DB write in 1/60. No EM ordering drops either:
  - Read always runs, even when closed;
  - Write writes armed pages regardless of the close.
- So these are Rust-only drops at the d = 1 ms freeze boundary, at roughly the r55 rate.

## Counts
- **Items rechecked: 16.**
  - **FIXED 6:** own-read close (c84648e/d89223e target), F1, N55-1, N55-2 (load), plus no-regression confirmations of N54-2 and N54-4.
  - **PARTIAL 2:** N54-3 Match (34df570; NOT FIXED at d89223e), N52-1 remainder.
  - **NOT FIXED 0** at 34df570.
  - **Regression suites with no regression: 10.** Chat YX/XY, Lobby YX/XY, Match stop_m ×3, N52-3 (improved), N52-4, N54-1 (small queue), N54-2, N54-4, n522 main/ctl.
- **New differences: 3**, all low:
  - N56-1 FIN drops queued pages (reachable for half-closing clients; pre-existing);
  - N56-2 F1 canonicalisation against Ruby ≤ 2.3 symlinked paths and the DB location (config-dependent);
  - N56-3 dumper identity (unreachable).
- **No new regression** from c84648e/d89223e/34df570 was found.
- **Trials:**
  - wpush: Ruby 10 + 5 + 3 + 20 (wprobe), Rust 70 + 16 (wprobe);
  - wself: Ruby 50, Rust 34df570 140 + d892 40 + ab3b 50;
  - stop_m 30/60; n524b 10/60; stale 9/9 X; stop_chat 20/60; stop_lobby 20/60; n526f 20/120; n522 20/80; acc 8/20; flood 3/5;
  - cache: 9 lobby boots, 2 prf-buff byte comparisons, 28 + 24 Marshal variants.
- **Files:**
  - scratchpad/r56b/h/out (34df570 runs), r56b/h/out_d892 (d89223e wpush);
  - r56b/h/x/wself.py (new probe);
  - r56c/f/x/r56_* and pc_*.tsv (cache evidence).
