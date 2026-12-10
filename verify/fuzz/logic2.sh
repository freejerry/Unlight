#!/bin/bash
# logic2.sh: longer game-logic sequences (100 steps) incl. Match, main stacks rich_nb.db
cd /tmp/fz/work
export FZ_LOGIC=1 FZ_KERNEL_SRAND=7 FZ_RSBIN=/tmp/fz/rs_new37_target/release/unlight-server
SV=lobby,data,quest,match,chat,global-chat,raid-data,raid-rank,raid-chat
for s in 1 2; do
  ./chanrun.sh lg2_r$s "" /tmp/fz/rich_nb.db --seed $((4100+s)) --players 0-29 --steps 100 --services $SV --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/lg2_r$s; echo "lg2_r$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
done
