#!/bin/bash
# pvpclose.sh [GAP] [REV]: D43. 3vs3 PvP pairs fz0100/0101..fz0104/0105 (pvp.db, rule 1, seed 77, 120 steps, watcher on),
# duel left past DUEL_PENALTY_TURN, then the client closes both players' sockets back to back (creator first;
# PVP_CLOSE_GAP seconds between them, PVP_CLOSE_REV=1 joiner first); prints avatars.free_duel_count per stack
cd /tmp/fz/work
PVP_CLOSE_GAP=${1:-} PVP_CLOSE_REV=${2:-} ./${PW_SCRIPT:-pvpwatch_alt.sh} d43 /tmp/fz/pvp.db 100-105 120 77
for db in ruby ruby2 rust; do echo "$db: $(sqlite3 /tmp/fz/runs/d43/$db.db 'select a.id||"/"||p.name||"="||a.free_duel_count from avatars a join players p on p.id=a.player_id where a.id between 102 and 107' | tr '\n' ' ')"; done
