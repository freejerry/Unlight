#!/bin/bash
# logic1.sh: game-logic mode (FZ_LOGIC=1, srand 7, no malformed frames) on every non-duel service, main stacks
# (rich_nb.db) then alt stacks (seed4_nb.db); 30 players x 40 steps per seed
cd /tmp/fz/work
export FZ_LOGIC=1 FZ_KERNEL_SRAND=7
SV=lobby,data,quest,chat,global-chat,raid-data,raid-rank,raid-chat
for s in 1 2 3; do
  ./chanrun.sh lg_r$s "" /tmp/fz/rich_nb.db --seed $((3100+s)) --players 0-29 --steps 40 --services $SV --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/lg_r$s; echo "lg_r$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
done
