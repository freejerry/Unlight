#!/bin/bash
# concsuite.sh: two players at once (conc.sh) on a fresh clock stage per case.
cd /home/user/Unlight/server-rs/tools/compare/clock
c() { bash stage.sh > /tmp/accept/cc-stage.log 2>&1; cp ../cmd-cov/dbcmp.py /tmp/accept/cov/; echo "== $1: $(bash conc.sh "$@" | tr '\n' ' ' | cut -c1-900)"; }
c fr 02 --lobby "cs_friend_apply=3 | cs_request_friend_info | cs_friend_confirm=3 | cs_request_friend_info" "cs_friend_apply=2 | cs_request_friend_info | cs_friend_confirm=2 | cs_request_friend_info"
c frdel 02 --lobby "cs_friend_apply=3 | cs_friend_delete=3 | cs_request_friend_info" "cs_friend_confirm=2 | cs_friend_delete=2 | cs_request_friend_info"
c block 02 --lobby "cs_block_apply=3 | cs_request_friend_info | cs_friend_apply=3" "cs_block_apply=2 | cs_friend_apply=2 | cs_request_friend_info"
c dinv 03 "" "cs_friend_invite=3 | cs_send_comeback_friend=3 | cs_request_friends_info | cs_request_friend_list=0;0;10" "cs_friend_invite=2 | cs_send_comeback_friend=2 | cs_request_friend_list=0;0;10 | cs_request_other_avatar_info=2"
UB=cq c dual-lobby 02 --lobby "cs_request_avater_info | cs_avatar_update_check | cs_request_friend_info" "cs_request_avater_info | cs_create_deck | cs_avatar_update_check"
UB=cq c dual-data 03 "" "cs_request_friends_info | cs_request_channel_list_info" "cs_request_friends_info | cs_find_avatar=cq"
UB=cq c dual-quest 05 --quest "cs_avatar_update_check | cs_request_quest_map_info=0" "cs_get_quest=1;0 | cs_avatar_update_check"
UB=cq c dual-match 16 --matching "cs_request_match_list_info | cs_create_room=r1;1;1;0;0" "cs_request_match_list_info | cs_add_quickmatch_list=0"
WAIT=20 c quick 16 --matching "cs_add_quickmatch_list=1 | cs_request_matching_info" "cs_add_quickmatch_list=1 | cs_request_matching_info"
WAIT=8 c room 16 --matching "cs_create_room=r1;1;1;0;0 | cs_request_matching_info" "cs_request_match_list_info | cs_request_matching_info | cs_room_join={room} | cs_room_exit"
WAIT=8 c roomdel 16 --matching "cs_create_room=r1;1;1;0;0 | cs_room_delete={room}" "cs_request_match_list_info | cs_room_join={room} | cs_request_matching_info"
c gchat 20 --proto=global_chat "cs_add_help_list=k1;h1 | cs_add_help_list=k2;h2" "cs_add_help_list=k1;h1 | cs_add_help_list=k3;h3"
c chat 10 --proto=chat "cs_channel_in=1 | cs_message_channel=hello;1 | cs_message=all" "cs_channel_in=1 | cs_message_channel=hi;1 | cs_channel_out=1"
echo CONCDONE
