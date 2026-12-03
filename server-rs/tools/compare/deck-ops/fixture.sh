#!/bin/bash
# fixture.sh DB USER: 3 copy tickets, binder cards 1 1 2 (BAD=1: also cards 5 and 17 in the full starter deck).
DB=$1; U=$2
A=$(sqlite3 $DB "select a.id from avatars a join players p on p.id=a.player_id where p.name='$U'")
B=$(sqlite3 $DB "select id from chara_card_decks where avatar_id=$A and name='Binder'")
D=$(sqlite3 $DB "select id from chara_card_decks where avatar_id=$A and name!='Binder' order by id limit 1")
T="datetime('now')"
sqlite3 $DB "insert into item_inventories (avatar_id, avatar_item_id, state, server_type, created_at, updated_at) values ($A,10,0,0,$T,$T),($A,10,0,0,$T,$T),($A,10,0,0,$T,$T);
insert into card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) values ($B,1,0,$T,$T),($B,1,0,$T,$T),($B,2,0,$T,$T);"
# BAD=1: two more cards in the full starter deck, which deck_clean_up_all sends back to the Binder at login.
[ -n "$BAD" ] && sqlite3 $DB "insert into card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) values ($D,5,1,$T,$T),($D,17,2,$T,$T);"
echo "avatar $A binder $B deck $D"
