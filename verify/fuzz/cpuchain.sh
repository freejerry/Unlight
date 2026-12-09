#!/bin/bash
# cpuchain.sh ROOM:FIRST:SEED ...: cpuq.sh runs one after another (8 players, 200 steps)
for x in "$@"; do IFS=: read room first seed <<< "$x"; CPQ_NOISE=${CPQ_NOISE:-0.05} ./cpuq.sh cq-$room-$seed $room $first 8 ${CPQ_STEPS:-500} $seed > /dev/null 2>&1; echo "== room $room first $first seed $seed"; grep -v "^login\|^TOTAL" /tmp/fz/runs/cq-$room-$seed/progress.txt | awk '{print $1,$2,$3,$NF,$(NF-1)}'; tail -1 /tmp/fz/runs/cq-$room-$seed/dbdiff.txt; done
