#!/bin/bash
cd /tmp/fz/work
A="/tmp/fz/seed4_nb.db --seed 811 --players 0-19 --steps 60 --services lobby,data,quest,raid-data,raid-chat --malformed 0 --exclude cs_draw_lot,cs_clamps_click"
echo "== tz1 Kolkata"; ./tzrun.sh tz1 Asia/Kolkata "2026-12-05 23:57:00" $A 2>&1 | tail -8
echo "== tz2 St_Johns"; ./tzrun.sh tz2 America/St_Johns "2026-12-31 23:57:00" $A 2>&1 | tail -8
