#!/bin/bash
# reg26.sh: rerun the round 30/31 checks on one build (main stacks), in order
cd /tmp/fz/work
./middel.sh
FZ_KERNEL_SRAND=7 TR="31 32" ./trig2.sh
ER="1 2" FZ_FOCUS_W=6 ./evraise.sh
./broad24.sh
./recheck37.sh
FZ_SNAP=/tmp/fz/raid_shared.db FZ_PLO=25 FZ_PHI=34 FZ_FZ=23-32 FZ_SVCS=raid-data,raid-chat,raid-rank,lobby,data FZ_TAG=nr26 FZ_COLS=score ./nullsweep.sh profound_inventories
