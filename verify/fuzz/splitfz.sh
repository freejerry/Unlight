#!/bin/bash
# splitfz.sh: random runs where every frame is written in 2-5 pieces at random byte cuts (FZ_SPLIT), alt stacks
cd /tmp/fz/work
for s in ${SP:-1 2 3}; do
  FZ_SPLIT=1 ./run2.sh sp$s /tmp/fz/rich_nb.db --seed $((2900+s)) --players 0-29 --steps 25 --services lobby,data,quest,chat,global-chat,raid-data,raid-rank,raid-chat --malformed 0.05 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "sp$s: $(tail -1 /tmp/fz/runs/sp$s/progress.txt) | $(tail -1 /tmp/fz/runs/sp$s/dbdiff.txt)"
done
