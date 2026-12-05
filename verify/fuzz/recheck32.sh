#!/bin/bash
# recheck32.sh: D32 recheck (ts1 workload + tsorder/tstouch, then profdist close_at) on the build in FZ_RSBIN
cd /tmp/fz/work
while pgrep -f clockjump.py >/dev/null; do sleep 5; done
since=$(date "+%Y-%m-%d %H:%M:%S"); ./chanrun.sh ts32 "" /tmp/fz/seed4_nb.db --seed 801 --players 0-19 --steps 40 --services lobby,data,quest,raid-data,raid-chat --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
echo "== progress"; tail -1 /tmp/fz/runs/ts32/progress.txt; tail -3 /tmp/fz/runs/ts32/dbdiff.txt
echo "== tsorder"; python3 tsorder.py /tmp/fz/runs/ts32 "$since"
echo "== tstouch"; python3 tstouch.py /tmp/fz/seed4_nb.db /tmp/fz/runs/ts32
since2=$(date "+%Y-%m-%d %H:%M:%S"); echo "== profdist"; ./profdist.sh pd32 300 2>&1 | tail -8; cp /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/runs/pd32/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db /tmp/fz/runs/pd32/ruby2.db; cp /tmp/fz/rustdb/game.db /tmp/fz/runs/pd32/rust.db; python3 tsorder.py /tmp/fz/runs/pd32 "$since2"
