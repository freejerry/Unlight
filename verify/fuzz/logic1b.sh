#!/bin/bash
# logic1b.sh: logic1.sh on the alt stacks with seed4_nb.db
cd /tmp/fz/work
export FZ_LOGIC=1 FZ_KERNEL_SRAND=7
SV=lobby,data,quest,chat,global-chat,raid-data,raid-rank,raid-chat
for s in 1 2 3; do
  ./run2.sh lg_s$s /tmp/fz/seed4_nb.db --seed $((3200+s)) --players 0-29 --steps 40 --services $SV --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/lg_s$s; echo "lg_s$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
done
