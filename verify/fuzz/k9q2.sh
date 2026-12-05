#!/bin/bash
cd /tmp/fz/work
while pgrep -f "ksq.sh" >/dev/null; do sleep 5; done
A="/tmp/fz/seed4_nb.db --seed 821 --players 0-19 --steps 40 --services lobby,data,quest,raid-data,match --malformed 0 --exclude cs_draw_lot,cs_clamps_click"
echo "== kill -9"; ./kill9.sh k9a KILL $A 2>&1 | grep -v "^r.* fz.* error" | tail -12
echo "== TERM"; ./kill9.sh k9t TERM $A 2>&1 | grep -v "^r.* fz.* error" | tail -12
