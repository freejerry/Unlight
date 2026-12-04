#!/bin/bash
# recheck46.sh: full alt-stack recheck for a rust build that changes concurrency (FZ_RSBIN)
export FZ_RSBIN=${FZ_RSBIN:?} FZ_RS_CH_HOST=
cd /tmp/fz/work
./fullrecheck_a.sh
echo "##### truncrun"; ./truncrun.sh 2>&1 | grep -v "^nd "
echo "##### pushout (alt)"
export FZ_BASES=16000,17000,18000
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/raid.db >/dev/null; done
python3 pushout.py fz0024 2>&1 | tail -20
unset FZ_BASES
echo "##### bcast"; ./bcastrun.sh 40 30 15 1 2>&1 | tail -5 | cut -c1-400
echo "##### bcast2"; ./bcastrun.sh 40 60 20 2 2>&1 | tail -5 | cut -c1-400
echo "##### kaburst"; ./kaburst.sh 2>&1 | tail -6
echo "##### raidkill"; ./raidkill.sh rk4 /tmp/fz/raid_hp1.db 23-24 80 7 2>&1 | tail -6
echo "##### questwin"; ./questwin.sh qw3 /tmp/fz/qwin.db 100-119 150 5 2>&1 | tail -8
