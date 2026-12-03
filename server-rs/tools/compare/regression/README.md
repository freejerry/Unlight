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
