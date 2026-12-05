#!/bin/bash
# badname.sh: an avatar created with an invalid UTF-8 name (cq2 loses its avatar first), then lobby, data, chat, quest and
# global chat commands with it. Restages first; all runs must show reply differences 0 and tables differing: 0.
cd /home/user/Unlight/server-rs/tools/compare/clock && bash stage.sh > /tmp/accept/cz-stage.log 2>&1
cp ../cmd-cov/dbcmp.py /tmp/accept/cov/dbcmp.py
for d in cr cx; do sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "update avatars set player_id=-player_id where player_id=(select id from players where name='cq2')"; done
printf '%s' 1764849600000000 > /tmp/accept/clock/now
cd ../cmd-cov
N=$(printf 'z\xc3_\xff' | od -An -tx1 | tr -d ' \n')
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz1 2 "--lobby" --send "cs_create_avatar=hex:$N;1,5;1;0" --send "cs_avatar_update_check"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz2 2 "--lobby" --send "cs_avatar_update_check" --send "cs_update_deck_name=1;abc" --send "cs_request_friend_list"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz3 3 "" --send "cs_request_other_avatar_info=4" --send "cs_find_avatar=z"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz4 2 "--lobby" --send "cs_avatar_use_item=1" --send "cs_request_shop_info=0" --send "cs_avatar_buy_item=0;1;2" --send "cs_change_favorite_chara_id=1" --send "cs_create_deck" --send "cs_achievement_clear_check=true" --send "cs_draw_lot=0" --send "cs_request_friend_info"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz5 10 "--proto chat" --send "cs_channel_in=1" --send "cs_message=hi" --send "cs_message_channel=yo;1"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz6 5 "--quest" --send "cs_get_quest=1;0" --send "cs_quest_check_find=2" --send "cs_avatar_update_check"
U=cq2 DBN=12 DBCMP_TIME=1 bash run.sh cz7 20 "--proto global_chat" --send "cs_add_help_list=a;b"
: > /tmp/accept/clock/now
