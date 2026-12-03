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
