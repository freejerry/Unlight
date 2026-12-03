# Two players, one after the other; the second defeats the boss; rewards and result ranking.
Q="update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where login_at is not null; update chara_cards set ap=60, dp=60 where id in (1,21,31); update chara_cards set hp=${BHP:-70} where id=30025;"
SNAP=/tmp/snapshot-raid.db DL=40 QSQL="$Q" ./rcmp.sh m4 ${SEED:-7} \
 "d2|data|player2|--send cs_get_profound=96ebc8e8813 --send cs_get_profound=96ebc8e8813" \
 "lobby2|lobby|player2|--send cs_new_profound_inventory_check --send cs_new_profound_inventory_check" \
 "raid2|raid|player2|--autoplay --attack-only --pace 2 --wait 30 --send cs_boss_duel_start=2,1,1" \
 "raid1|raid|player1|--autoplay --attack-only --pace 2 --wait 30 --send cs_boss_duel_start=1,6,1" \
 "rank1|raid_rank|player1|--send cs_request_ranking_list=1,0,10 --send cs_request_rank_info=1 --send cs_get_profound_result_ranking=1" \
 "rank2|raid_rank|player2|--send cs_request_ranking_list=2,0,10 --send cs_request_rank_info=2 --send cs_get_profound_result_ranking=1" \
 "rd2|raid_data|player2|--send cs_request_notice --send cs_check_profound_reward --send cs_request_notice --send cs_check_vanish_profound=2 --send cs_profound_notice_clear=2 --send cs_request_notice" \
 "rd1|raid_data|player1|--send cs_request_notice --send cs_check_profound_reward --send cs_request_notice --send cs_check_vanish_profound=1" \
 "raid2b|raid|player2|--autoplay --attack-only --pace 2 --wait 8 --send cs_boss_duel_start=2,1,1 --send cs_request_notice --send cs_check_profound_reward --send cs_give_up_profound=2" \
 "lobby1|lobby|player1|--send cs_new_profound_inventory_check"
