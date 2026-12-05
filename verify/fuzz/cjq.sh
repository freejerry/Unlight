#!/bin/bash
# cjq.sh: wait for recheck32, then clock jumps +600 and -600 with keep-alives stopped before the jump
cd /tmp/fz/work
while pgrep -f "recheck32.sh|tzq.sh" >/dev/null; do sleep 5; done
for j in 600 -600; do echo "== jump $j"; FZ_KA_STOP=25 FZ_END=260 ./clockjump.sh $j fz0050 match game lobby 2>&1 | tail -6; done
