#!/bin/bash
# rerun_e7d6.sh: duel-side rechecks on a new rust build (FZ_RSBIN) on the alt stacks
export FZ_RSBIN=${FZ_RSBIN:?} FZ_RS_CH_HOST=
cd /tmp/fz/work
[ -z "$SKIP_TRUNC" ] && { echo "##### truncrun"; ./truncrun.sh 2>&1 | grep -v "^nd "; }
echo "##### questwin"; ./questwin.sh qw2 /tmp/fz/qwin.db 100-119 150 5 2>&1 | tail -8
echo "##### raidkill"; ./raidkill.sh rk3 /tmp/fz/raid_hp1.db 23-24 80 7 2>&1 | tail -6
echo "##### bcast"; ./bcastrun.sh 40 30 15 1 2>&1 | tail -5 | cut -c1-400
