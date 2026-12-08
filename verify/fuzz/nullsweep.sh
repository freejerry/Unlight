#!/bin/bash
# nullsweep.sh TABLE...: for every column of TABLE (players: rows 2..11, avatars: player_id 2..11; i.e. fz0000..fz0009)
# make a snapshot from seed4_nb.db with that column NULL in those rows, then a short three-way run on it
cd /tmp/fz/work
for t in "$@"; do
  A="(select id from avatars where player_id between 2 and 11)"; D="(select id from chara_card_decks where avatar_id in $A)"
  case $t in players) w="id between 2 and 11";; avatars) w="player_id between 2 and 11";;
    card_inventories|chara_card_slot_inventories) w="chara_card_deck_id in $D";;
    friend_links) w="relating_player_id between 2 and 11 or related_player_id between 2 and 11";;
    *) w="avatar_id in $A";; esac
  for c in ${FZ_COLS:-$(sqlite3 /tmp/fz/seed4_nb.db "select name from pragma_table_info('$t') where pk=0 and name not in ('created_at','updated_at')")}; do
    snap=/tmp/fz/null_${t}_$c.db; cp /tmp/fz/seed4_nb.db $snap
    sqlite3 $snap "update $t set \"$c\"=NULL where $w"
    ./chanrun.sh nl_${t}_$c "" $snap --seed 841 --players 0-9 --steps 25 --services lobby,data,quest,raid-data --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
    r=/tmp/fz/runs/nl_${t}_$c
    echo "$t.$c steps: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
    rm -f $snap
  done
done
