#!/bin/bash
# nullsweep.sh TABLE...: for every column of TABLE (players: rows 2..11, avatars: player_id 2..11; i.e. fz0000..fz0009)
# make a snapshot from seed4_nb.db with that column NULL in those rows, then a short three-way run on it
cd /tmp/fz/work
# env: FZ_SNAP (default seed4_nb.db), FZ_PLO/FZ_PHI player id range (2..11), FZ_FZ fuzz player range (0-9), FZ_SVCS, FZ_TAG run-name prefix
SNAP=${FZ_SNAP:-/tmp/fz/seed4_nb.db}; PLO=${FZ_PLO:-2}; PHI=${FZ_PHI:-11}; TAG=${FZ_TAG:-nl}
for t in "$@"; do
  A="(select id from avatars where player_id between $PLO and $PHI)"; D="(select id from chara_card_decks where avatar_id in $A)"
  case $t in players) w="id between $PLO and $PHI";; avatars) w="player_id between $PLO and $PHI";;
    card_inventories|chara_card_slot_inventories) w="chara_card_deck_id in $D";;
    friend_links) w="relating_player_id between $PLO and $PHI or related_player_id between $PLO and $PHI";;
    event_cards|cpu_card_datas) w="1=1";;
    profounds) w="id in (select profound_id from profound_inventories where avatar_id in $A)";;
    *) w="avatar_id in $A";; esac
  for c in ${FZ_COLS:-$(sqlite3 $SNAP "select name from pragma_table_info('$t') where pk=0 and name not in ('created_at','updated_at')")}; do
    snap=/tmp/fz/null_${t}_$c.db; cp $SNAP $snap
    sqlite3 $snap "update $t set \"$c\"=${FZ_VAL:-NULL} where $w"
    ./chanrun.sh ${TAG}_${t}_$c${FZ_VTAG:-} "" $snap --seed 841 --players ${FZ_FZ:-0-9} --steps 25 --services ${FZ_SVCS:-lobby,data,quest,raid-data} --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
    r=/tmp/fz/runs/${TAG}_${t}_$c${FZ_VTAG:-}
    echo "$t.$c${FZ_VAL:+=$FZ_VAL} steps: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"
    rm -f $snap
  done
done
