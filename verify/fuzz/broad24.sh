#!/bin/bash
# broad24.sh: broad random runs (all non-duel services, malformed and truncated frames) on a new build
cd /tmp/fz/work
for s in 1 2 3; do
  ./chanrun.sh b24_$s "" /tmp/fz/seed4_nb.db --seed $((2400+s)) --players 0-49 --steps 40 --services lobby,data,quest,global-chat,chat,raid-data,raid-rank,raid-chat --malformed 0.1 --truncate --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "b24_$s: $(tail -1 /tmp/fz/runs/b24_$s/progress.txt) | $(tail -1 /tmp/fz/runs/b24_$s/dbdiff.txt)"
done
