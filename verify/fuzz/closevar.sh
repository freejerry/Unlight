#!/bin/bash
# closevar.sh: back-to-back closes of both PvP players in other states: early (before DUEL_PENALTY_TURN, steps 6/12),
# no watcher, and the match sockets only kept open; avatars, match_logs and players compared by dbdiff
cd /tmp/fz/work
for st in 6 12 30; do ./pvpwatch_alt.sh cv_s$st /tmp/fz/pvp.db 100-105 $st 77; done
PW_NOWATCH=" " ./pvpwatch_alt.sh cv_nw /tmp/fz/pvp.db 100-105 120 77
for s in 78 79; do ./pvpwatch_alt.sh cv_seed$s /tmp/fz/pvp.db 100-105 120 $s; done
