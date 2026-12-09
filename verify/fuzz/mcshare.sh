#!/bin/bash
# mcshare.sh: Rust shares ruby3's memcached (FZ_RSMC=11213, same 'unlight' namespace), so each reads what the other
# cached (Ruby Marshal values both ways); ruby4 keeps its own. Baseline runs without sharing for the nd/diff counts.
cd /tmp/fz/work
for mode in base share; do
  [ $mode = share ] && export FZ_RSMC=11213 || unset FZ_RSMC
  for s in 1 2; do FZ_KERNEL_SRAND=7 ./run2.sh mc_${mode}_$s /tmp/fz/seed4_nb.db --seed $((870+s)) --players 0-19 --steps 30 \
      --services lobby,data,quest,raid-data --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
    r=/tmp/fz/runs/mc_${mode}_$s; echo "mc_${mode}_$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"; done
  CM=1 ./cachems.sh | sed "s/^/$mode /"
  ./pvpwatch_alt.sh mcw_$mode /tmp/fz/pvp.db 100-105 120 77
done
