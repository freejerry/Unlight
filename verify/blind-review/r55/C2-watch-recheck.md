# C2 — watch_duel_command recheck against rust-backend cb3425a

## Result
With a fixed client order, the Rust cb3425a dump is **byte-identical** to the Ruby dump in both scenarios.

| scenario | Ruby (ordered client) | Rust cb3425a (ordered client) | sha256 (both) |
|---|---|---|---|
| run2: AWCS passive row, 269 commands | 17422 B | 17422 B | c14015f20a5c8d3e4c01843735193b290a11e5b467d29fb4ff05892c994fd9b8 |
| run1: plain DB, 139 commands | 9085 B | 9085 B | 80dfded5da493c4973f3f49681409b71e0de5e51fbd5383ad45ed1e844b76a49 |

`watch_duel:<key>` (23 B) is also byte-identical in both runs. Flags are 1 on both sides; TTL is 7200 (dumped at 7190/7191).

- **Encodings:** the string encoding counts in run2 are identical on both sides: 285 ASCII-8BIT + 280 US-ASCII + 16 UTF-8.
- **Per-position table:** in the func × arg-position table (cb3425a_summary.md, run1/cb3425a_summary.md), **0 rows differ**. This covers every func name (US-ASCII; UTF-8 for `duel_finish_handler`) and every arg position.
- **Links:** both sides write the same 3 `@` links:
  - `$[54][:args][1]` → @7 `"相手"`, first at `$[1]`;
  - `$[103][:args][1]` → @14 `"あなた"`, first at `$[3]`;
  - `$[237][:args][1]` → @7.

  Run1 has none on either side.

No differences remain in these two scenarios. Untested paths:
- `duel_abort_finish` (abort);
- AVOID_DAMAGE / CONSTRAINT / WEAPON_STATUS_UP messages;
- buff_on audience strings;
- chara-change / 3vs3 handlers;
- negative integer args (N47-1).

## How the runs were made
- Rust: I fetched `origin rust-backend`; cb3425a = cb3425a1478a4ef58a23a57e47be6c05e2447ce0. It was extracted with `git archive cb3425a` into scratchpad/r55c/src2 and built with `cargo build --release` (incremental from a copy of the 0885cd8 target dir).
  - The binary is r55c/unlight-server-cb3425a. I checked it differs from the 0885cd8 binary.
  - Relative to 0885cd8, only `db/watch_duel.rs` and `duel_ctrl.rs` changed under crates/.
  - The Ruby app/server in cb3425a is identical to 0885cd8.
- Ruby: the same unmodified Ruby tree, shims and `srand` preloader as in C-watch-dump.md. The seed is 12345 on both sides (Ruby `srand` at `cs_match_start`; Rust `UNLIGHT_DUEL_SEED`).
- Same DBs: r55c/base.db (run1) and base2.db (run2: base plus `passive_skill_inventories` (chara_card 1, A.W.C.S. id 114)).
- Same match_log 900, key `WATCHTEST01`, and the same scripted actions.
- **Order fix:** x/duel.py now has `ORDERED=1`.
  - Each client's reactions are queued.
  - A queue is released when both players have pending actions, or after 1.2 s for single-actor phases.
  - Release is always Alice first; then the client waits 0.6 s while still receiving; then Bob.
  - This removes the pl/foe arrival-order swaps.
  - Control check: an ordered run of the **old** 0885cd8 binary (`watch_rust_0885cd8_ordered.bin`, 18847 B) is value-equal *in order* with the ordered Ruby dump (0 order differences). Its only differences are the 67 encoding rows reported in C-watch-dump.md.
- Ruby ordered dumps differ from my earlier unordered `watch_ruby.bin` only in command order, which was the timing artefact.
- Ports: Ruby on 23101, Rust on 23102; memcached 11278 (Ruby) and 11277 (Rust). Everything (servers, memcached, clients, cargo) is stopped.
- Runner note: I made one aborted attempt during the recheck, which is not used:
  - The Rust run was started while the Ruby chain was running.
  - The binary copy was taken before the build finished, so that run used the old binary.
  - The Ruby chain's stop.sh then killed the Rust server.
  - All reported Rust results come from clean sequential reruns of the verified cb3425a binary.

## Files (review/r55/)
| file | content |
|---|---|
| watch_ruby_ordered.bin / .hex | Ruby run2, ordered client |
| watch_rust_cb3425a.bin / .hex | Rust cb3425a run2, ordered client |
| watch_rust_0885cd8_ordered.bin / .hex | old Rust, ordered client (control) |
| cb3425a_listing.txt, cb3425a_summary.md, cb3425a_links.txt | decoded side-by-side, func × position table, links (Ruby vs cb3425a) |
| old_ordered_* | the same for Ruby vs 0885cd8 ordered |
| run1/watch_ruby_ordered.bin, run1/watch_rust_cb3425a.bin (+ .hex), run1/cb3425a_* | run1 equivalents |

Raw run outputs (client logs, server logs, memcached dumps, matchlog rows) are in r55c/out/{rb2o,rs2o_new,rb1o,rs1o_new,rs2o_old}.
