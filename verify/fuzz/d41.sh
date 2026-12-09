#!/bin/bash
# d41.sh: D41 recheck (float datetimes per column) and the new wide-year forms of timesweep.sh (18..23)
cd /tmp/fz/work
export FZ_KERNEL_SRAND=7
FZ_VAL=1764583200.5 FZ_VTAG=_f FZ_TAG=fl FZ_SVCS=lobby FZ_COLS="login_at created_at" ./nullsweep.sh players
FZ_VAL=1764583200.5 FZ_VTAG=_f FZ_TAG=fl FZ_SVCS=lobby FZ_COLS="last_recovery_at created_at" ./nullsweep.sh avatars
TS_ONLY="13 18 19 20 21 22 23" ./timesweep.sh
