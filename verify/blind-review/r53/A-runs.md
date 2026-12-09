# Round 53 A: run-confirmation of the round-52 low items (af8cf5f)

BRIEF rules followed: no tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory were read. Rust comments claiming parity were ignored. `/home/user/Unlight` was not modified. Baseline: pre-2.7 Ruby production behaviour (2.7-only FrozenError differences not counted).

## Setup

**Code under test.**
- `git fetch origin rust-backend` → `af8cf5fe5b745c1f3ebb7cddb9124e7de9ebcdab` (no newer commit). The local checkout is at a5e332a, an ancestor, so the build used an archive of af8cf5f.
- `git archive af8cf5f server-rs app/server` → `scratchpad/r53a/src`. Built with `cargo build --release --offline -p unlight-server`; binary at `scratchpad/r53a/unlight-server`.
- Ruby `app/server/src` is identical between the checkout and af8cf5f.

**Ruby side.** Real, unmodified Ruby 2.7.8 servers, with deployment files only:
- `db_config.rb` (memcached 11288), `server_ip.rb`, log-size caps in constants.rb, `crypt.rb`.
- Rust uses `UNLIGHT_MEMCACHE=localhost:11287`, so each side had its own memcached.

**Ports and logs.**
- Match 22621/22622, Lobby 22611/22612, Chat 22641/22642, Quest 22631/22632, and the e-harness Lobby/Match 22651/22652.
- Ruby logs were capped at 2×20 MB; Rust logs went to /dev/null or were capped.

**Teardown.** Everything was stopped at the end: servers, both memcached instances and the client scripts. The two `[memcached] <defunct>` zombies left are pre-existing pids 2583/2594, not from this round. The build dirs were trimmed. Disk: 50 GB free.

**Scripts.** All in `scratchpad/r53a/x/`, results next to them:
- `stale53.py` (N52-3), `n524*.py` (N52-4), `n522.py` (N52-2), `n526*.py` (N52-6), `q53.py` (R51B-1), `cal*.py` (turn calibration).
- The e-harness for R52C-3, R52E-1 and R52E-2 is `scratchpad/r53a/e` (a copy of r52e repointed to the af8cf5f binary and to memcached 11288/11287).

**Harness lesson (applies to earlier rounds' load experiments).**
- Ruby `data2command` (ulserver.rb:124-144) has no reassembly buffer. EM hands it 16 KB chunks, so a 5-byte frame that straddles a chunk boundary is dropped, and the parser loses sync for the rest of the chunk. Rust behaves the same way: Ruby and Rust processed the same ~9,830 of 30,000 frames.
- Any earlier load of `KA * N` with N > ~3,000 was therefore mostly garbage that cost parse time and could count toward ErrorMAX. My first N52-3 attempt was invalidated this way: the load logged W out.
- This round uses **16-byte frames** (`frame(3, bytes(11))`), which tile 16 KB exactly. The load stays at 10,000 frames, inside the 160 KB per-turn read cap.

**Same-turn and next-turn control.**
- Turn lengths were measured with a probe keep-alive sent 1 ms after SIGCONT; its reply waits for the loaded turn to end.
- Measured turn lengths:

| Load (10,000 frames) | Ruby | Rust |
|---|---|---|
| Match keep-alive | 0.18–0.26 s | 20–28 ms |
| Match `cs_request_match_list_info` | 0.16 s | 55–70 ms |
| Lobby / Chat keep-alive | 0.2–0.4 s | 4–9 ms |

- Delays were chosen inside these windows. SIGSTOP/SIGCONT was used where both events had to share one EM turn.

## Coverage table (items in scope)

| Item | Status at af8cf5f | Evidence (this round) |
|---|---|---|
| N52-3 Match/Game timer close drops earlier pages | **CONFIRMED (run)** | 5/5 straddling ticks per side. Ruby X got all 5 frames 15/15. Rust X got only EOF 15/15 |
| N52-4 callback closes unbind outside the turn bound | **CONFIRMED (run)** | Match failed renegotiation, then B joins in the next turn. Ruby stale room 30/30. Rust unbind after B's join 29/30 and 28/30 |
| N52-6 pushed-out connection with backlog skips same-turn data | **CONFIRMED (run, rare)** | Same-turn (SIGSTOP) Lobby: Ruby applied 40/40. Rust backlog 59/60, control 60/60 |
| N52-2 `pages_turn` drops earlier-turn pages | **NOT CONFIRMED (run)** | Deterministic design, 170 Rust trials: 0 cases of the N52-2 signature. Ruby m1+m2 50/50. The Rust-side difference measured is N52-1 order |
| R51B-1 Quest ghost duel after a failed renegotiation | **FIXED (DB)**, new packet-level difference **N53-1** | 2 runs per side: identical final rows (exp, gems in run 2, quest failed, deck exp, clear log). Rust keeps the socket open until the duel ends |
| R52C-3 renamed avatars column | **NOT FIXED (CONFIRMED again)** | Ruby Y login `[1,25,16,42,52]`, Rust `[1]` |
| R52E-1 orphan deck before avatar create | **NOT FIXED (CONFIRMED again)** | Ruby has no Binder. Rust inserts Binder 51 and shifts the decks |
| R52E-2 quickmatch, deck delete, achievement check | **NOT FIXED (CONFIRMED again)** | `qdc` / `cqdc`: Ruby 1 frame and state 0. Rust 2 frames and state 1. `cdc` same on both |

## Findings (BRIEF format)

### N52-3 (low; CONFIRMED by run): a Match keep-alive timer close drops every unwritten page of the stale connection, including pages from the previous turn, the keep-alive and `sc_channel_exit_success`

**Ruby** ulserver.rb:264-286 `check_connection_sec`:
```ruby
s.sc_keep_alive
if s.last_connect == nil || s.last_connect < time_now - GAME_CHECK_CONNECT_TIME_INTERVAL
  s.unbind
```
- `unbind` → `logout` → `do_logout` → `sc_channel_exit_success` → `close_connection`.
- EM arms EPOLLOUT before the same turn's epoll, and `Write()` ignores the scheduled close. So everything queued is written: the previous turn's pages and the timer's.

**Rust** net.rs:1195-1204 (write-turn path):
```rust
if ctx.closing {
    if ctx.close_turn == Some(ctx.pages_turn) { ctx.backlog.clear(); } else { ctx.write_pages(); }
```
- The timer's `CheckSec`, handled inside `lock_reactor`, sets `close_turn = T`, and `flush()` sets `pages_turn = T` (net.rs:280-293, 330-341).

**Run** (`stale53.py`; 7 groups × 3 silent clients per side; results in `st_rb.jsonl`, `st_rs.jsonl`):
- Each X logs in and never sends `cs_keep_alive`. Its fatal check tick (the first one after login + 180 s) is predicted from its three earlier pings.
- W (player 11) sends `[cs_create_room, 10,000 × KA16, cs_room_exit]` at `tick − d`, so its read turn T-1 spans the tick. The create and exit broadcasts reach X in T-1, and the timer closes X in T.

| | Ticks inside W's turn | X frames after the burst |
|---|---|---|
| Ruby (d = 76 / 126 / 177 ms) | groups 0, 1, 2, 4, 5 | `6 (matching_info_update), 9 (delete_room_id), 16 (keep_alive), 4 (channel_exit_success), EOF`, all in one read: **15/15** |
| Rust (d = 8 / 13 / 19 ms) | groups 0, 1, 2, 4, 5 | **`EOF` only: 15/15** |
| both, groups 3 and 6 | tick just before the burst | `16, 4, EOF`, same on both sides |

**Triggering scenario.**
- A Match or Game client freezes (no `cs_keep_alive` for more than 180 s) while room traffic in its channel is busy.
- The final pages, the keep-alive and the channel-exit packet are lost in Rust. TCP closes without them.
- In Ruby the client receives them and then EOF.
- Regression from 93f83fa.

**Confidence:** high.

### N52-4 (low → visible in Match; CONFIRMED by run): a close made inside a handler unbinds in Rust after reads of the next EM turn

**Trigger.**
- A logged-in Match connection X (player 11, owner of room r) sends `negotiation(41)`. Player 41 exists, `state = 0`.
- **Ruby** ulserver.rb:153-176 sets `@player = Player[41]` (truthy, not logged in) and calls `close_connection`.
- EM's `_CleanupSockets` at the end of that turn runs `unbind` → `delete_connection; logout` → `do_logout` (match_controller.rb:917-939) with `@player` = 41.
- `cs_room_exit` (:794-795) then calls `Match.exit_room(server_channel, 41)`. It matches no room, so **room r stays as a stale room**.

**Rust** net.rs:1399-1409: a handler's close reaches the final `lock_reactor` with no `ClosingInTurn`/turn check. A B read queued on the FIFO tokio mutex during X's turn runs before X's unbind.

**Run** (`n524b.py`).
- X sends `10,000 × cs_request_match_list_info (16 B) + negotiation(41)` while the server is SIGSTOPped. Its turn lasts Ruby 0.16 s and Rust 55-70 ms.
- B sends `cs_room_join(r)` d ms after SIGCONT, so B's read belongs to the next EM turn.

| | B frames |
|---|---|
| Ruby d = 25 ms | `upd+Bob` only (joined the stale room) **30/30**. Also 20/20 at 10, 20, 50, 100 and 400 ms |
| Rust d = 25 ms | `upd+Bob, sc_delete_room_id, sc_room_exit_success` **29/30**. X's unbind ran after B's join, so its `@opponent_player` branch tore the room down |
| Rust d = 35 ms | the same, **28/30** |
| Same turn (B sent during SIGSTOP), both sides | `upd+Bob del exit_ok` 20/20 |

(With the keep-alive load, whose Rust turn is only ~20 ms: d = 5 ms gave 20/20 on Rust, but B could have been in the same turn there. d = 10 and 15 ms gave 1/20 each.)

**Consequence.** After a failed renegotiation by a room owner, a player who joins in the next turn ends up joined to a stale room in Ruby. In Rust the room is deleted and the joiner is kicked out (`sc_delete_room_id` + `sc_room_exit_success`). The same ordering applies to pushout, ErrorMAX `logout` and timer unbinds, but those already ran do_logout, so their unbind is a no-op.

**Confidence:** high (modified client needed).

### N52-6 (low; CONFIRMED by run, rare): Rust skips the same-turn command of a pushed-out connection that has unwritten pages

**Rust** net.rs:1195-1205: `if ctx.closing { …; drop(g); break; }` happens before `rd.peek`, so data that arrived in the same turn is never read. EM reads first (`Read()` before `Write()`) and runs the command.

**Run** (`n526f.py`, Lobby).
- Server frozen: X sends a keep-alive (`backlog`) or nothing (`ctl`), and W sends 10,000 × KA16. Then SIGCONT.
- d ms later the server is frozen again. Y sends login (same uid, pushes X out), 1 ms later X sends `cs_change_favorite_chara_id(v)`, then SIGCONT. Y and X are therefore in one turn.

| | backlog: DB applied | ctl: DB applied |
|---|---|---|
| Ruby (d = 20 ms) | 20/20 | 20/20 |
| Rust (d = 1 ms) | **59/60** (29/30, 30/30) | 60/60 |

- Without the second freeze (`n526.py`, d = 1 ms): Rust backlog 26/30 against ctl 29/30.
- At d = 2 ms both modes lose 8-11/30 because X's command can then come after the unbind (timing). Only the frozen run isolates N52-6.

**Other differences seen in the same run** (N52-1 order, not N52-6):
- Ruby `backlog` X received its keep-alive reply and its favorite reply 20/20 (X's epitem was re-queued by level-triggered epoll in turn C-1, so it is read before Y's login).
- Rust X keep-alive reply only 10/30 and 14/30, favorite reply 6-8/30.
- Ruby `ctl` favorite reply 0/20, Rust 19-22/30.

**Confidence:** high for the mechanism. The rate is low (1/60) because X's older `WaitingRead` usually wins the reactor first.

### N52-2 (low; NOT CONFIRMED by run): `pages_turn` drop of earlier-turn pages

**Run** (`n522.py`, Chat, deterministic).
- Frozen: W sends `m1 (16 B) + 10,000 × KA16`, so turn C-1 is long and m1 reaches X in C-1.
- During C-1: V (player 13, given an avatar with `Avatar.regist`) sends m2, and 0.5 ms later Y logs in as X's uid. `ctl` omits m2.

| | main | ctl |
|---|---|---|
| Ruby d = 20 ms | **m1+m2 50/50** (V before Y, Y did not get m2) | m1 20/20 |
| Rust d = 1 ms | m1 only, with Y receiving m2, 34+34/80 (Y ran before V: N52-1); m1+m2 with Y no 12/80 | m1 17, none 3 |
| Rust d = 2 ms | m1/Ym2 20, m1+m2/Yno 18, none/Ym2 1, m1/Yno 1 (of 40) | – |
| Rust d = 3 ms | m1+m2/Yno 29, m1/Ym2 11 (of 40) | – |

- The N52-2 signature is V's m2 run before Y's pushout (Y did not get m2) with X ending with nothing. It occurred **0 times in 60 such Rust trials**.
- Rust X's write task holds an older `WaitingRead`, so it writes m1 at the start of turn C before V and Y run.
- The two "none" cases came with Y-before-V or with no m2 at all (control 3/20). That is the same-turn timing of Rust's short turns, not N52-2.
- The earlier r52 attribution (Rust "none" 3/20) is therefore not supported.
- The code path (net.rs:1195-1201 with `pages_turn` = latest turn) still exists. It needs X's write task to lose the reactor to both V and Y in one turn.
- What the run does show is N52-1: Ruby m1+m2 50/50 against Rust 41/160 with Y-first order.

### R51B-1 (Quest ghost duel after a failed renegotiation): FIXED for the DB; new packet difference N53-1

**Setup** (no fixtures).
- Master data were imported with the product operator script `script/import_csv_data.rb` (answer `sb`, then `y`; it imports `sb`, then `ja`). Workarounds needed:
  - the stray `data/csv/sb/schizo_Card.csv` was removed: `Unlight::schizo_Card` raises NoMethodError and stops the import;
  - an `Object#blank?` shim was loaded for the import process only.
- Rows created with Ruby models:
  - `Avatar.regist("Qa", 13, [1], [1])`, giving avatar 3 with Deck 1 = chara card 1 (HP 8);
  - `AvatarQuestInventory.new(avatar_id: 3, quest_id: 1, status: QS_NEW, hp0: 7)`. Quest 1 has one land (201, monster CpuCardData 201 = bat 1004);
  - the CPU player plus its avatar: `Player.create(role: ROLE_CPU)` + `Avatar.regist("CPU", 42, [1], [1])`. On a fresh DB, `Player.get_cpu_player` calls `Avatar.regist("CPU", id, [], [])`, which raises `charactor_id for nil` (player.rb:130 → avatar.rb:180). Both servers crashed identically at startup without this row.
- Base DB: `scratchpad/r53a/qbase.db`.

**Flow** (`q53.py`).
- login(13), `cs_quest_start(1, 1)`, `cs_quest_next_land(1, 1, 1)`. The duel starts: `sc_next_success`, `sc_determine_session`, `sc_three_to_three_duel_start`, `sc_message_str_data`, identical frames on both sides.
- Encrypted `negotiation(999999)`, then no further input. The DB is polled every 5 s.

**Ruby-side environment shims** (deployment, not source edits; `scratchpad/r53a/qbin/asblank.rb`):
- an ActiveSupport-style `blank?` (see N53-2);
- a pre-2.7 `Module#name` returning an unfrozen copy. Without it, Ruby 2.7 raises FrozenError at duel_controller.rb:506 (`avatar_names[…]` = "Unlight::AI" `.force_encoding`) and the ghost duel stalls. That is out of scope by the baseline.

**Results** (2 runs per side):

| | Ruby | Rust |
|---|---|---|
| Socket after the renegotiation | EOF at once | **stays ESTABLISHED** (checked at +60 s); EOF only at the duel end (~300 s). No frames sent meanwhile |
| Duel end (DB change) | 305.2 s / 305.1 s | 298.8 s / 298.9 s |
| avatars 3 | exp 2, gems 102 / 102 | exp 2, gems 103 / 102 (gems = `update_gems` with `rand`; noise) |
| avatar_quest_inventories 1 | status 5 (failed), avatar_id 0, before_avatar_id 3, hp 0/0/0 | identical |
| chara_card_decks 6 | status 0, exp 2 | identical |
| quest_clear_logs | 1 row (avatar 3, inv 1, card 1, finish_point 1, result 1) | identical |

R51B-1 is therefore fixed: the duel advances on the phase timeouts and its finish handler writes the same rows.

### N53-1 (new, low; CONFIRMED by run): Rust Quest keeps the TCP connection open after a failed renegotiation while the duel lingers

- **Ruby.** ulserver.rb:173-175 `close_connection`: EM closes the socket and unbinds at the turn end. The duel keeps running server-side through the controller ivars.
- **Rust.**
  - net.rs:1472-1481: the `while … service.lingers(&conn, &ctx)` loop runs **before** `drop(ctx)` (:1482).
  - The writer and socket are owned through `ctx` and are released only after the loop (net.rs:1482-1484).
  - quest.rs:1411-1413 `lingers` holds while the duel ticks.
- **Run.** Ruby: FIN at once (server FIN_WAIT2, client CLOSE_WAIT). Rust: ESTABLISHED for ~300 s, then EOF at the duel finish. Seen in 3/3 Rust runs.
- **Consequence.**
  - The client sees no disconnect for up to the length of the ghost duel. One file descriptor is held per ghost duel.
  - The same structure applies to Raid's `lingers` and to any service whose `lingers` is true. Not run for Raid.
- **Confidence:** high.

### N53-2 (env; CONFIRMED by run): `blank?` is undefined under the repo's Gemfile, and Rust is inconsistent about it

- **Ruby.**
  - `CharaCard#parent_id` (chara_card.rb:195-196, `self.charactor.parent_id.blank?`) and `Entrant#has_weapon` (entrant.rb:307) call `blank?`.
  - No gem in `app/server/Gemfile` (dalli, eventmachine, mysql2, oauth, RocketAMF, rspec, sequel, RubyInline, sqlite3, daemons, gmp) defines it, and no Sequel `blank` extension is loaded.
- **Run without the shim.** Ruby Quest `cs_quest_next_land` logs `[docommand:] fatal error undefined method 'blank?' for 0:Integer` (chara_card.rb:196 ← quest_controller.rb:250 `do_determine_session`). The client gets only `sc_next_success`; the duel object exists but no session or start packets are sent. Rust starts the duel.
- **Rust.**
  - `db/avatar.rs:193-238` (`int_or_blank`) and `rule/live.rs:235` treat `blank?` as defined (ActiveSupport semantics).
  - `scripts.rs:788-789` reproduces `"".blank?` raising NoMethodError in `import_csv_data`.
  - So Rust assumes ActiveSupport in the engine but not in the operator script.
- **Assessment.**
  - Production must have had `blank?` defined somehow, or no duel could have started anywhere.
  - Under that assumption, the Rust `import_csv_data` emulation (bailing at `suffix.blank?`) is the inconsistent side: Ruby production would import.
  - Under the Gemfile-only assumption, every duel start in Ruby raises.
  - Either way, one side of the Rust port contradicts the other.
- **Confidence:** high that the inconsistency exists. Which environment is the baseline is for the user to decide.

### R52C-3, R52E-1, R52E-2: still open (re-run at af8cf5f, binary built this round)
- **R52C-3** (`e/x/ren.py`, base.db, Lobby 22651). After `ALTER TABLE avatars RENAME COLUMN favorite_chara_id TO fav2`:
  - Ruby Y login `[1,25,16,42,52]`;
  - Rust Y login `[1]`.
- **R52E-1** (`exp70.py orphan`, cbase.db). With deck `(50, avatar 3, 'Orphan')` pre-inserted:
  - Ruby decks `[50 Orphan, 51 Deck 1, 52 Deck 2, 53 Deck 3]`, card in 51, deck seq 53;
  - Rust `[50 Orphan, 51 Binder, 52 Deck 1, 53 Deck 2, 54 Deck 3]`, card in 52, seq 54;
  - frames equal.
- **R52E-2** (`exp81q.py`, abase.db, Lobby 22651 + Match 22652):
  - `qdc`: Ruby one empty `sc_update_achievement_info`, achievement 58 state 0; Rust two frames, state 1.
  - `cqdc`: the same split.
  - `cdc`: equal on both sides (state 0).

## Notes (not counted)
- Ruby 2.7.8 FrozenError at duel_controller.rb:506 stops a CPU ghost duel at its first determine-move phase. This is 2.7-only, so out of scope by the baseline; it was worked around with the `Module#name` shim.
- The `import_csv_data.rb` stray `schizo_Card.csv` crash affects Ruby (and Rust's emulation, if it reaches that file). It is data/tool-only.
- Rust Lobby/Chat/Match turns are 20-100× shorter than Ruby's under the same load. Non-frozen timing experiments therefore mix in turn-length effects (as r52 noted).

## Coverage stats
- Items in scope: **9** (N52-2, N52-3, N52-4, N52-6, R51B-1, R52C-3, R52E-1, R52E-2, plus re-measurement of N52-2 with more trials).
- Run on both servers: 9/9.
- Outcome:
  - CONFIRMED 3 (N52-3, N52-4, N52-6);
  - NOT CONFIRMED 1 (N52-2);
  - FIXED 1 (R51B-1, DB level);
  - still open, re-confirmed 3 (R52C-3, R52E-1, R52E-2).
- New differences: 2 (N53-1 low, run; N53-2 env, run).
- Trials:
  - N52-3: 21 clients per side (15 in straddling ticks);
  - N52-4: 30+30 Rust, 30+80 Ruby, plus the controls;
  - N52-6: 60+60 Rust frozen, 40 Ruby, plus 150 unfrozen;
  - N52-2: 170 Rust, 70 Ruby;
  - Quest: 2 full runs per side, plus 1 Ruby run that hit the FrozenError and 1 that hit `blank?`;
  - R52C-3, R52E-1, R52E-2: 1 + 1 + 3 per side.
