#!/bin/bash
# negoiso.sh: negoduel with one player per fresh stack set (Ruby duels left running after a failed negotiation share
# the process Kernel RNG with later duels; Rust keeps one RNG per duel), quest players 0-9 and raid players 23-27
cd /tmp/fz/work
export FZ_NEGO_KEEP_RNG=1 FZ_DROP_MAX=30
for m in nego login logout; do
  for p in 0 1 2 3 4 5 6 7 8 9; do ./questdrop.sh ni_${m}_q$p /tmp/fz/duel.db $p-$p 60 41 quest $m > /dev/null 2>&1
    echo "ni_${m}_q$p $(head -1 /tmp/fz/runs/ni_${m}_q$p/progress.txt) | $(tail -1 /tmp/fz/runs/ni_${m}_q$p/dbdiff.txt)"; done
  for p in 23 24 25 26 27; do ./questdrop.sh ni_${m}_r$p /tmp/fz/raid.db $p-$p 60 41 raid $m > /dev/null 2>&1
    echo "ni_${m}_r$p $(head -1 /tmp/fz/runs/ni_${m}_r$p/progress.txt) | $(tail -1 /tmp/fz/runs/ni_${m}_r$p/dbdiff.txt)"; done
done
