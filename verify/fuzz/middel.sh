#!/bin/bash
# middel.sh: rows of a logged-in avatar change under the servers at step 10 of each sequence (FZ_MIDSQL, the same SQL
# on all three databases): md1 deletes inventories and a deck, md2 deletes the avatar row, md3 moves gems and AP
cd /tmp/fz/work
A="(select a.id from avatars a join players p on p.id=a.player_id where p.name='{user}')"
declare -A Q
Q[md1]="delete from item_inventories where avatar_id=$A and id%2=0; delete from part_inventories where avatar_id=$A and id%2=1; delete from avatar_quest_inventories where avatar_id=$A and id%2=0; delete from achievement_inventories where avatar_id=$A and id%3=0; delete from card_inventories where chara_card_deck_id in (select id from chara_card_decks where avatar_id=$A) and id%3=0; delete from chara_card_decks where id=(select max(id) from chara_card_decks where avatar_id=$A);"
Q[md2]="delete from avatars where id=$A;"
Q[md3]="update avatars set gems=gems+7, energy=1, free_duel_count=0 where id=$A;"
for t in ${MD:-md1 md2 md3}; do
  snap=${MDSNAP:-/tmp/fz/rich_nb.db}
  FZ_MIDSQL="${Q[$t]}" FZ_MIDSQL_STEP=10 ./chanrun.sh $t "" $snap --seed 2600 --players 0-49 --steps 30 --services ${MDSVC:-lobby,quest,data,raid-data} --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "$t: $(tail -1 /tmp/fz/runs/$t/progress.txt) | $(tail -1 /tmp/fz/runs/$t/dbdiff.txt)"
done
