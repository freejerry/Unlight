# Frontend acceptance suite on the Rust backend

Scratch runners of the acceptance environment (`/tmp/accept`), kept here so the case lists survive.
They expect the frontend worktree at `/tmp/fe-latest`, the staged Ruby tree and the legacy build
described in `../README.md`, and fixture snippets `/tmp/accept/fx-*.rb`, `mkuser*.rb`.

- `reg-A.sh` 30 battle cases (`sop-battle.sh`), `reg-B.sh` 32 lobby and quest cases (`sop-lobby.sh`,
  `sop-lobby2.sh`), `reg-C.sh` 67 library, growth, weapon synthesis and hall cases (`sop-gen.sh`,
  `sop-gen2.sh`, `sop-batch2.sh`), `reg-D.sh` 16 raid, quest buff and quick match captures
  (`full-stage.sh` stages).
- `reg-run.sh K` runs stream K from the entry after its last `## n/N done` line in `reg-K.out`.
  Run it as a tracked background task: detached processes die when the cloud container is reclaimed.
- `MODE=ruby` on the `sop-*.sh` scripts keeps the original Ruby services, to attribute a failure.

Run of 2026-12-03 (frontend 64f70a4): every case passes on Rust or fails at the same line on the
original Ruby (feat-replacement, forced-change-before-dice, quest-next-turn, refresh-user, quest-user,
library story, q3 with achievements, peaceful quest with a gem, hall slot-edit, shop-deck-controls,
deck-side-card-drag, deck-selector-character-pending, clothes-purchase-full-ap,
shop-drawers-darkroom-ap, shop-premium-types).

## Original Flash client on Rust

`flash/run.sh` stages a first-quest user on Rust, serves the original `Unlight.swf` through Ruffle
and replays a recorded click script (`replay.py`, coordinates of the 760x680 stage):
`cmd-quest-tour.txt` logs in, opens the quest map and plays the first duel; `cmd-hall-tour.txt` logs
in and visits deck, shop, item, library and darkroom. The duel dice are random, so the quest tour is
judged from its screenshots turn by turn. 2026-12-03: both tours work on Rust.

## Fixtures

`fixtures/` holds what the runners read from `/tmp/accept`: the prose fixtures of qa.md as Ruby
snippets (`fx-*.rb`, `mkuser*.rb`, `mkfix.rb`, `mkpeace.rb`, `questqa.rb`, run in the staged server
directory after `sop.sh`), `lobby_wait.py` (the check_source_lobby wrapper of `sop-lobby.sh`),
`rust-up*.sh` (start the Rust services on a stage), `serve-csv.py` (gateway with a patched quest
catalogue). The password file `/tmp/accept/pw-file` is the playtest password of the frontend tools.
Seeded Ruby (`RUNPY=`): a copy of the frontend's `tools/legacy-server` whose `run.py` carries
`seeded-run.py.diff` and calls `patch_ruby.py`, so the staged Quest server takes `srand` from a seed file.

## Raw bytes of live replies

`raw-cmp.sh stage` stages the original Ruby services and starts Rust on a backup of the same database;
`raw-cmp.sh` then sends the same Data, Lobby and Quest command sequences to both and compares every reply
as raw bytes (`PROBE_RAW=1 unlight-probe` prints the length and a hash of the decrypted wire body, still
deflated). 2026-12-03: 86 replies, 84 byte-identical, 2 differ only in `remainTime` (a clock value).
`SEED=n raw-cmp.sh stage` then `WAIT=25 raw-cmp.sh duel` plays the first quest duel on both with the same
seed (Ruby needs the seeded run.py of fixtures/seeded-run.py.diff): seeds 7, 11 and 23 gave 226, 517 and 284
replies, all byte-identical.
The command fixture test (`every_command_matches_ruby`) compares every command's Ruby-encoded bytes,
compressed ones included.

## Multiple databases (多資料庫)

The servers take `--db` as a SQLite path or a `mysql://`, `postgres://` or `supabase://` URL (see the
server README, "資料庫"). `multidb/` runs the same acceptance on each backend:

- `acc-db.sh`: `ACC_DB=sqlite|postgres|mysql|supabase` and `ACC_DB_BASE` (server URL without a database).
  `acc_db_up` copies each staged SQLite file into database `ul_acc_<stage>` with `unlight-admin copy-db`
  and gives the services `--db URL`; `acc_sql` replaces the runners' `sqlite3` calls. For `supabase`,
  `ACC_DB_ADMIN_BASE` is a direct PostgreSQL URL used to create and drop databases (a pooler cannot).
  MySQL client flags come from `ACC_MYSQL_CLI` (password through `MYSQL_PWD`).
- `pyshim/sitecustomize.py` (on `PYTHONPATH`): the checkers open the stage's SQLite path; while that stage's
  Rust services run, `sqlite3.connect` goes to `unlight-admin sql-bridge`, which runs the same SQLite-dialect
  statements on the server database through the servers' own translation.
- `rbshim/ruby` (first on `PATH`): a Ruby fixture works on the stage's SQLite file, so the wrapper runs
  `unlight-admin pull-sqlite` before and `push-sqlite` after it (only rows that changed go back).
- `acc-env.sh` sets both. The runners were made from the `reg-*.sh` / `sop*.sh` of this directory with
  `sed` (binary path, `$DBARG` from `acc_db_up` in rust-up, `acc_sql` for `sqlite3`).
- Supabase mode was run locally through PgBouncer in transaction mode with TLS and
  `max_prepared_statements = 0`, which is what the Supabase pooler on 6543 does.

`db4-cmp.sh` is the equivalence check: one staged first-quest user, four Rust stacks (SQLite, PostgreSQL,
MySQL, PostgreSQL through the pooler) on copies of it, pinned clock, kernel `srand`, duel seed, SRP server
secret (`UNLIGHT_SRP_RAND`) and client secret (`PROBE_SRP_A`). `up`, then `run` (Data, Lobby, Quest
sequences) or `duel` (seeded first quest duel, real clock) sends the same commands to all four, compares
every reply's wire bytes and the four `dump-db` outputs. Server URLs come from `DB4_PG`, `DB4_MY`, `DB4_SB`.

Results 2026-12-10 (32773b1b):
- `run`: 96 replies byte-identical on all four, the four databases identical (md5 of `dump-db`).
- `duel` seeds 7, 11, 23: 228/643 (7, also with hp0 = 6), 519, 287 replies identical; databases identical
  apart from wall-clock timestamps.
- Found and fixed on the way: combine `base_id` text = bigint (PostgreSQL), integer columns given text
  (`match_logs.warn`, PostgreSQL), reserved column names `condition`/`loop` and BEGIN through the prepared
  protocol (MySQL).

Acceptance 2026-12-10 (fd94b6f7 / 32773b1b, frontend bcf58a68), each backend a full run of A–D, then every
failing case alone on the same backend:
- PostgreSQL, MySQL, Supabase mode (PgBouncer), SQLite: all 145 cases pass except `forced-change-before-dice`,
  which fails on all four and also on the pre-change closeout binary 5b6f6cce (frontend/checker timing at this
  frontend revision, not the database).
- Running four streams at once on the 4-core container gave many timeouts (and OOM once: MySQL's buffer pool
  plus hundreds of per-stage memcached processes); two streams at a time is the limit. "did not end during 3
  turns" (terminal-defeat, next-land2) is an unseeded duel and passes on a rerun.
- rust-up.sh now waits until every service listens: through the pooler Quest needs about 8 s to start (the
  original CPU deck load, ~11k statements), and a client that came earlier saw an Error dialog.
