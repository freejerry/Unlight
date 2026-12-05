#!/bin/bash
export FZ_RSBIN=/tmp/fz/rs_new11_target/release/unlight-server
cd /tmp/fz/work
while pgrep -f termsweep.sh >/dev/null; do sleep 3; done
./termrun.sh term4p pvp /tmp/fz/pvp.db 10 100 102 104 106 > /tmp/fz/runs/term4p.log 2>&1
FZ_WATCH=1 ./termrun.sh term4w pvp /tmp/fz/pvp.db 10 100 102 104 > /tmp/fz/runs/term4w.log 2>&1
for sig in USR1 USR2 ALRM INT; do ./sigsweep.sh sig2_$sig $sig /tmp/fz/seed4.db fz0005 match game lobby > /tmp/fz/runs/sig2_$sig.log 2>&1; done
./lockrun.sh lk3 /tmp/fz/seed4.db 6 7 --seed 401 --players 0-2 --steps 30 --services lobby --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /tmp/fz/runs/lk3.log 2>&1
./d25.sh /tmp/fz/seed4.db > /tmp/fz/runs/d25_11.log 2>&1
echo ALLDONE
