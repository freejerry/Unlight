# Round 51 A: run-confirmation of R50-1 / R50-2 on Lobby and A48-2 end to end on Match

Code: `git fetch origin rust-backend` → FETCH_HEAD **6b8ee76f38b153edd518f43679d7e3af8ae9042e** (unchanged since r50). Rust extracted with `git archive` into `scratchpad/r51/src`, built `cargo build --release --offline -p unlight-server` (target `scratchpad/r8target`). Ruby: `app/server/src` copied unmodified to `scratchpad/r51/rb` (from the r50h copy, identical to the repo except the deployment files: db_config.rb memcached → 11293, server_ip.rb `SV_IP="localhost"`, locale_constants from `_sb`, crypt.rb returning `des_a.pack('C*')`, and constants.rb logger rotation reduced to 2×20 MB / 1×1 MB). EM 1.2.7 from `scratchpad/gemhome`. The repo was not modified. BRIEF blindness rules followed; Rust comments ignored.

Setup: both servers on copies of the same SQLite DB (Ruby `create_table` schema from r49a, + seeded rows). Seed (identical in both DBs): players 11 `alice` / 12 `bob` (`state=1`, `session_key=0123456789abcdef`, `salt` 16 chars, `login_at` set; player 1 is `AI_PLAYER_ID` and cannot be used for Match), avatars 1/2, chara_cards 1, decks (binder + deck per avatar), one card_inventory per deck, channel 1 (`host='localhost'`, `port`=own port, rule 0). Rust Match run with `UNLIGHT_SV_IP=localhost`. Ports: Ruby Lobby 22101, Rust Lobby 22102, Ruby Match 22103, Rust Match 22104; memcached 11293. Logs: Ruby ≤ 56 MB, Rust `RUST_LOG=warn` (<100 KB). Everything was stopped at the end (servers and memcached 11293).

Load: as in r50, a third pre-login connection Z sends N keep-alive frames in one write (replies drained), 3 ms before the experiment. Probe latency of an unsplit keep-alive sent 3 ms after the load (`lat.py`): Ruby Lobby 1,000 → 9-11 ms, 4,000 → 38-49 ms; Rust Lobby 4,000 → 0.1-1.2 ms, 100,000 → 0.3-1.9 ms; Ruby Match 1,000 → 9-14 ms, 4,000 → 39-44 ms; Rust Match 4,000 → 0.1-0.2 ms, 100,000 → 0.3-1.2 ms. As in r50, Rust cannot be loaded to Ruby's turn length; the rows compare equal frame loads and Rust at much heavier loads.

## Scope and coverage

| Ruby | Rust | Status |
|---|---|---|
| ulserver.rb:177-193 `login` → pushout | lobby.rs:572-585 (PushOut control + ack) | run; DIFF (R51-1, R51-2) |
| lobby_controller.rb:872-875 `pushout` (close_connection; player=nil; `@avatar` kept) | lobby.rs:790-793 `Control::PushOut` | run; DIFF in timing (R51-1) |
| lobby_controller.rb:426-429 `cs_change_favorite_chara_id`, avatar.rb:4908-4913 | lobby.rs:977-985 | same when run alone (both write the column and send cmd 63) |
| matchserver.rb:33-44 `unbind` → do_logout (match_controller.rb:917-940) | matching.rs:2011-2019 `unbind` → `leave` | run; DIFF in when it runs (R51-3) |
| match_controller.rb:759-791 `cs_room_join` / :546-633 `normal_join` (MatchLog::create_room) | matching.rs ~1140-1230 | same when run alone |
| EM ed.cpp:838-900 `Read` (r<0 → `Close()` :885; nothing read → `ScheduleClose(false)` :899; unbind in `_CleanupSockets` at the end of the turn) | net.rs:1095-1230 (data+error in one read: `closed_in_turn` keeps the reactor and unbinds at once, :1165/:1204/:1236); EOF/RST found by `peek` (:1137) → `lock_reactor` without `read_may_run` (:1236-1246) | run; DIFF (R51-3) |

## Findings

### R51-1 (= R50-1 on Lobby) CONFIRMED, low: an avatar-writing command of the pushed-out Lobby client, in the reactor turn of the re-login, is applied by Ruby and dropped by Rust

Experiment `scratchpad/r51/exp_lobby.py` (order YX): X logged in as player 11, Y negotiated as the same player; load on Z; Y sends `login`; after `gap` (busy-wait) X sends `cs_change_favorite_chara_id(v)` (cmd 43) with a fresh v; `avatars.favorite_chara_id` read from the DB afterwards. Y's login always succeeded and X always got EOF.

| server | load | gap 0 | 1 ms | 5 ms | 10 ms |
|---|---|---|---|---|---|
| Ruby | 0 | 10/10 | 0/10 | 0/10 | – |
| Rust | 0 | 9/10 (X ran *before* the pushout in 8: X got the reply) | 0/10 | 0/10 | – |
| Ruby | 1,000 | 10/10 | 10/10 (8/10 in a first run) | 10/10 (6/10) | 4/10 (3/10) |
| Ruby | 4,000 | 10/10 | 10/10 | 10/10 | 10/10 |
| Rust | 4,000 | 9/10 | 0/10 | 0/10 | 0/10 |
| Rust | 20,000 | 9/10 | 0/10 | 0/10 | 0/10 |
| Rust | 100,000 | 10/10 | 1/10 | 0/10 | 0/10 |

(cells = trials where the old client's write reached `avatars`; two complete runs, the second with a fuller `do_login` after `login_at`/`salt` were seeded; files `exp1_*.txt`, `exp2_YX.txt`.)
- Ruby: whenever X's frame is read in the same EM turn as Y's login, `cs_change_favorite_chara_id` runs on X's kept `@avatar` and saves; X never receives the reply (closed in that turn). 70/70 at 0-10 ms with 4,000 frames.
- Rust: X's read after the PushOut is not dispatched (0/90 at 1-10 ms under every load; 1/10 at 100,000/1 ms). At gap 0 Rust usually ran X's command *before* Y's pushout (reply delivered), which is R51-2.
- Consequence: an in-flight deck edit / purchase / item use / favourite change from the old Lobby client at the moment the player logs in elsewhere changes the DB in Ruby but not in Rust. Reachability: double login while the old client still sends; window = one EM turn (tens of ms on a loaded Ruby Lobby). Match: pushout calls `logout` (player nil) and all room commands gate on `@player`, so not run there.

### R51-2 (= R50-2 on Lobby) CONFIRMED, low: the reply of the old connection's command queued earlier in the same turn is discarded by Ruby and delivered by Rust

Same script, order XY (X's command first, then Y's login after `gap`). DB write applied in all cells on both servers.

| server | load | gap 0 | 1 ms | 5 ms |
|---|---|---|---|---|
| Ruby | 0 | X got reply 2/10 | 10/10 | – |
| Rust | 0 | 4/10 | 10/10 | – |
| Ruby | 1,000 | 0/10 | 0/10 | 0/10 |
| Ruby | 4,000 | 0/10 | 0/10 | 0/10 |
| Rust | 4,000 | 7/10 | 10/10 | 10/10 |
| Rust | 100,000 | 0/10 | 10/10 | 10/10 |

(`exp3_XY.txt`.) Ruby: X's `sc_change_favorite_chara_id` sits in the outbound queue; Y's pushout `close_connection` in the same turn drops it. Rust flushes after X's dispatch. Also seen in the YX table at gap 0 (Rust 3-9/10 replies, Ruby 0 in every cell). Effect: the old client receives the result of its last command in Rust only.

### R51-3 (A48-2 end to end, related form) CONFIRMED, medium: on a loaded Match server, a disconnecting room owner's unbind runs after other connections' same-turn reads in Ruby, before them in Rust; a guest's simultaneous `cs_room_join` succeeds (and writes a `match_logs` row) in Ruby but fails with error 50 in Rust

Experiment `scratchpad/r51/exp_m.py`: A (player 11) creates a room (`cs_create_room`, rule 0), B (player 12) is logged in on the same channel. Load on Z. A closes by `dataRST` (`cs_keep_alive` frame then SO_LINGER 0 close: data and RST reach the same read), `RST` only, or `FIN`; after `gap` B sends `cs_room_join(rid)`. Observed B's packets and `count(match_logs)`.
- "joined" sequence = `sc_matching_info_update(…Bob…)`, `sc_delete_room_id`, `sc_room_exit_success` (B joined, A's unbind → do_logout → `B.cs_room_exit`), + 1 `match_logs` row (MatchLog::create_room).
- "err50" sequence = `sc_delete_room_id`, `sc_error_no(50)` (ERROR_DUEL_WRONG_ROOM), no row.

| server | load | mode | gap 0 | 1 ms | 5 ms | 10 ms |
|---|---|---|---|---|---|---|
| Ruby | 1,000 | dataRST | 8/8 | 8/8 | 8/8 | 6/8 |
| Ruby | 1,000 | RST | 8/8 | 8/8 | 8/8 | 3/8 |
| Ruby | 1,000 | FIN | 8/8 | 8/8 | 8/8 | 4/8 |
| Ruby | 4,000 | dataRST / RST / FIN | 8/8 each | 8/8 each | 8/8 each | 8/8 each |
| Rust | 4,000 | dataRST | 1/8 | 0/8 | 0/8 | 0/8 |
| Rust | 4,000 | RST | 1/8 | 0/8 | 0/8 | 0/8 |
| Rust | 4,000 | FIN | 0/8 | 0/8 | 0/8 | 0/8 |
| Rust | 100,000 | dataRST / RST / FIN | 0/8, 0/8, 1/8 | 0/8 each | 0/8 each | 0/8 each |

(cells = B joined; match_logs rows equal the joined count in every cell; `exp_m1.txt`.)
- Idle, gap 0, 40 trials (`exp_m3.txt`, `exp_m2.txt`): RST 34/40 Ruby vs 25/40 Rust; dataRST 16/40 vs 20/40; FIN 20/20 vs 20/20 — close; no clear difference idle except a moderate one for a bare RST.
- Reverse order (B's join first, then A's close; 4,000 frames, 1 ms): 8/8 joined-then-kicked on both servers.
- Mechanism. EM: `Read` on RST → `Close()` (ed.cpp:885), on EOF → `ScheduleClose(false)` (:899); the descriptor is unbound in `_CleanupSockets` after every read of the turn's epoll batch, so B's join, read in the same turn, still sees A's room. Rust: data+RST in one read keeps the reactor and unbinds at once (`closed_in_turn`, net.rs:1165/1204/1236); a bare RST/EOF seen by `peek` (:1137) takes `lock_reactor` without the `read_may_run` turn check (:1236-1246). Either way A's `leave` runs before B's already-arrived read, and Rust's turns stay ~1 ms under load.
- The original A48-2 concern (a Rust *timer* running between the data read and the unbind) is not reachable for data+RST in one read at 6b8ee76: the reactor guard is held from that read to the unbind. The confirmed difference is the opposite ordering against other connections' reads.
- Consequence: when a room owner's client drops (RST/FIN) during a busy Ruby turn, a guest's join in that turn succeeds, the owner receives `sc_match_join_ok` (lost), a `match_logs` row is created, then the guest is kicked back by the owner's logout. In Rust the guest gets `ERROR_DUEL_WRONG_ROOM` and no row is written. Same pattern applies to any command whose result depends on the departing player's online/room state (Match room list, quickmatch, Game duel opponent).
- Reachability: normal play (client crash/disconnect at the same moment another player joins the room) on a loaded Ruby Match server; window = one EM turn.

## Coverage stats
- Items in scope: 3 (R50-1 Lobby, R50-2 Lobby, A48-2 end to end). All run on both servers. Match R50-1 not run (pushout logs the player out first; commands gate on `@player`).
- Trials: Lobby ≈ 640, Match ≈ 700.

## Artifacts
`scratchpad/r51/`: `exp_lobby.py`, `exp_m.py`, `t1.py`, `m1.py`, `lat.py`, `cli.py`, `start.sh`, `restart.sh`; results `exp1_*.txt`, `exp2_YX.txt`, `exp3_XY.txt`, `exp_m1.txt`, `exp_m2.txt`, `exp_m3.txt`; DB snapshots `rs_lobby_after.db`, `rb_lobby_after.db`, `rs.db`, `rb/data/game_dev2.db`.
