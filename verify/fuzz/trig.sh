#!/bin/bash
# trig.sh: random runs on snapshots whose triggers make some writes fail (mk_trig_db.py), main stacks
cd /tmp/fz/work
for c in ${TR:-trig1:1 trig1:2 trig0:3 trig1:4}; do IFS=: read snap s <<<"$c"
  ./chanrun.sh tr$s "" /tmp/fz/$snap.db --seed $((2500+s)) --players 0-49 --steps 40 --services lobby,data,quest,raid-data --malformed 0.03 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "tr$s ($snap): $(tail -1 /tmp/fz/runs/tr$s/progress.txt) | $(tail -1 /tmp/fz/runs/tr$s/dbdiff.txt)"
done
