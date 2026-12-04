#!/bin/bash
# recheck.sh: on a new rust-backend build (FZ_RSBIN), D1-D20 repros, D21 + truncated duel commands, won quests
export FZ_RSBIN=${FZ_RSBIN:?}
cd /tmp/fz/work
echo "##### regress_alt"; ./regress_alt.sh 2>&1
echo "##### truncrun"; ./truncrun.sh 2>&1 | grep -v "^nd "
echo "##### questwin"; ./questwin.sh qw1 /tmp/fz/qwin.db 100-119 150 5 2>&1
