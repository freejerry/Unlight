#!/bin/bash
# NULL sweep on the raid snapshot (raid_shared.db: players 25..34 = fz0023..fz0032 share profound 1)
cd /tmp/fz/work
export FZ_SNAP=/tmp/fz/raid_shared.db FZ_PLO=25 FZ_PHI=34 FZ_FZ=23-32 FZ_SVCS=raid-data,raid-chat,raid-rank,lobby,data FZ_TAG=nr
./chanrun.sh nr_base "" $FZ_SNAP --seed 841 --players 23-32 --steps 25 --services $FZ_SVCS --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
echo "base: $(tail -1 /tmp/fz/runs/nr_base/progress.txt) | $(tail -1 /tmp/fz/runs/nr_base/dbdiff.txt)"
./nullsweep.sh profound_inventories profounds
