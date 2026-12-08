#!/bin/bash
cd /tmp/fz/work
echo "== player dup"; SALTSQL="update players set name='fz0000' where id=3" ./saltprobe.sh 2>&1 | head -9
snap=/tmp/fz/dupav.db; cp /tmp/fz/seed4_nb.db $snap
sqlite3 $snap "update avatars set name=(select name from avatars where player_id=2) where player_id between 3 and 6"
./chanrun.sh dupav "" $snap --seed 861 --players 0-9 --steps 30 --services lobby,data,quest,raid-data --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
echo "== avatar dup: $(tail -1 /tmp/fz/runs/dupav/progress.txt) | $(tail -1 /tmp/fz/runs/dupav/dbdiff.txt)"
