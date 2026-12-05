#!/bin/bash
# nullsweep.sh TABLE...: for every column of TABLE (players: rows 2..11, avatars: player_id 2..11; i.e. fz0000..fz0009)
# make a snapshot from seed4_nb.db with that column NULL in those rows, then a short three-way run on it
cd /tmp/fz/work
for t in "$@"; do
  case $t in players) w="id between 2 and 11";; avatars) w="player_id between 2 and 11";; *) w="1";; esac
  for c in $(sqlite3 /tmp/fz/seed4_nb.db "select name from pragma_table_info('$t') where pk=0"); do
    snap=/tmp/fz/null_${t}_$c.db; cp /tmp/fz/seed4_nb.db $snap
    sqlite3 $snap "update $t set \"$c\"=NULL where $w"
    ./chanrun.sh nl_${t}_$c "" $snap --seed 841 --players 0-9 --steps 25 --services lobby,data,quest,raid-data --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
    r=/tmp/fz/runs/nl_${t}_$c
    echo "$t.$c steps: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
    rm -f $snap
  done
done
