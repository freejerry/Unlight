#!/bin/bash
cd /tmp/fz/work; while pgrep -f "nsA.sh|nsB.sh" >/dev/null; do sleep 10; done
FZ_COLS="level win quest_flag energy quest_inventory_max quest_point sale_type" ./nullsweep.sh avatars
echo "== baseline ts1 workload"; ./chanrun.sh ts36 "" /tmp/fz/seed4_nb.db --seed 851 --players 0-19 --steps 40 --services lobby,data,quest,raid-data,raid-chat,chat,global-chat --malformed 0.2 --exclude cs_draw_lot,cs_clamps_click 2>&1 | tail -3
