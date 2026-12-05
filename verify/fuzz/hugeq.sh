#!/bin/bash
# hugeq.sh N: huge.db (fz0010 / avatar 12 with 40,000 items, 8,000 binder cards, 3,000 parts, ~200 friend links):
# N sequences of 80 steps by fz0010 alone, one fresh stack each
cd /tmp/fz/work
for k in $(seq ${FZ_K0:-1} $1); do
  ./chanrun.sh hg$k "" /tmp/fz/huge.db --seed $((900+k)) --players 10-10 --steps 80 --services ${FZ_SVCS:-lobby,data,quest,raid-data} --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "hg$k $(head -1 /tmp/fz/runs/hg$k/progress.txt) | $(tail -1 /tmp/fz/runs/hg$k/dbdiff.txt)"
done
