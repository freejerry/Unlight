Q="update chara_cards set ap=60, dp=60 where id in (1,21,31);"
SNAP=/tmp/snapshot-raid.db DL=40 QSQL="$Q" ./rcmp.sh m1 5 \
 "rd1|raid_data|player1|--send cs_request_profound_hash=1 --send cs_change_profound_config=1,2,false --send cs_send_profound_friend=1 --send cs_profound_notice_clear=0 --send cs_update_current_deck_index=1 --send cs_request_update_inventory=1" \
 "rd2|raid_data|player2|--send cs_get_profound=96ebc8e8813 --send cs_request_notice --send cs_request_ranking_list=2,0,10 --send cs_request_rank_info=2 --send cs_get_profound=96ebc8e8813 --send cs_get_profound=nohash --send cs_request_notice" \
 "chat1|raid_chat|player1|--send 'cs_set_comment=1;hello;0' --send cs_request_comment=1,0 --send cs_update_boss_hp=1,0" \
 "chat2|raid_chat|player2|--send 'cs_set_comment=1;hi,there;0' --send cs_request_comment=1,1 --send cs_request_comment=1,0" \
 "raid2|raid|player2|--autoplay --attack-only --pace 2 --wait 30 --send cs_boss_duel_start=2,2,1" \
 "raid1|raid|player1|--autoplay --attack-only --pace 2 --wait 30 --send cs_boss_duel_start=1,2,1" \
 "rank1|raid_rank|player1|--send cs_request_ranking_list=1,0,10 --send cs_request_rank_info=1 --send cs_get_profound_result_ranking=1" \
 "chat3|raid_chat|player1|--send cs_update_boss_hp=1,0 --send cs_request_comment=1,0" \
 "rd3|raid_data|player2|--send cs_update_boss_hp=1,0 --send cs_give_up_profound=2 --send cs_check_vanish_profound=2 --send cs_check_profound_reward --send cs_request_notice" \
 "rd4|raid_data|player1|--send cs_request_notice --send cs_check_profound_reward --send cs_profound_notice_clear=1 --send cs_request_notice"
