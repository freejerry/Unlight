#!/bin/bash
# logicB.sh: game-logic regression on the alt stacks: quest duels to the end with map walk and delete (questwin),
# raid boss kill (raidkill), feat-driven quest duels on low HP
cd /tmp/fz/work
./questwin.sh lqw /tmp/fz/qwin.db 100-119 150 5 2>&1 | tail -3
./raidkill.sh lrk /tmp/fz/raid_hp1.db 23-30 80 7 2>&1 | tail -3
