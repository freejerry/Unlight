#!/bin/bash
# chain29.sh: clean reruns after the round-34 collision: Match host races (rule 0), then the wide-year time values
cd /tmp/fz/work
echo "== match host"; ./mrhost.sh
echo "== time redo"; FZ_KERNEL_SRAND=7 TS_ONLY="18 19 20 21 22 23" ./timesweep.sh
FZ_KERNEL_SRAND=7 FZ_VAL=1764583200.5 FZ_VTAG=_f FZ_TAG=fl FZ_SVCS=lobby FZ_COLS="created_at" ./nullsweep.sh avatars
