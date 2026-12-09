#!/bin/bash
# chain36.sh: main stacks after the net.rs turn changes: D42 repro and the regression pack
cd /tmp/fz/work
echo "== d42"; MRL_DELAYS="0.002 0.005 0.01 0.02" ./mrlogout.sh "14000:rust"
echo "== reg"; ./reg26.sh 2>&1 | grep -v "^   id=" | tail -25
