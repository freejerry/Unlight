#!/bin/bash
# chain28.sh: everything of round 34 that needs the main stacks, one after another
cd /tmp/fz/work
while pgrep -f "d41.sh" >/dev/null; do sleep 10; done
echo "== time redo"; FZ_KERNEL_SRAND=7 TS_ONLY="13 18 19 20 21 22 23" ./timesweep.sh
FZ_KERNEL_SRAND=7 FZ_VAL=1764583200.5 FZ_VTAG=_f FZ_TAG=fl FZ_SVCS=lobby FZ_COLS="created_at sale_limit_at" ./nullsweep.sh avatars
echo "== match host"; ./mrhost.sh
echo "== nego duel"; ./negoduel.sh
