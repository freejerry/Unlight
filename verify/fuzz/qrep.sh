#!/bin/bash
# qrep.sh TAG SNAP RANGE RSBIN: one questwin range (FZ_LOGIC) with a given Rust build
export FZ_RSBIN=$4 FZ_LOGIC=1
./questwin.sh $1 $2 $3 100 9 > /dev/null 2>&1; cat /tmp/fz/runs/$1/progress.txt; tail -1 /tmp/fz/runs/$1/dbdiff.txt
