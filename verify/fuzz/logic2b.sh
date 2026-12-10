#!/bin/bash
# logic2b.sh: logic2.sh on the alt stacks with seed4_nb.db
cd /tmp/fz/work
export FZ_LOGIC=1 FZ_KERNEL_SRAND=7 FZ_RSBIN=/tmp/fz/rs_new37_target/release/unlight-server
SV=lobby,data,quest,match,chat,global-chat,raid-data,raid-rank,raid-chat
for s in 1 2; do
  ./run2.sh lg2_s$s /tmp/fz/seed4_nb.db --seed $((4200+s)) --players 0-29 --steps 100 --services $SV --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/lg2_s$s; echo "lg2_s$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
done
