# One player fights; meanwhile another player's damage and a boss heal are logged (SQL at +9 s).
Q="update chara_cards set ap=60, dp=60 where id in (1,21,31);"
NOW="strftime('%Y-%m-%d %H:%M:%f000','now')"
SNAP=/tmp/snapshot-raid.db DL=40 BGDELAY=0 QSQL="$Q" ./rcmp.sh m3 ${SEED:-8} \
 "rd2|raid_data|player2|--send cs_get_profound=96ebc8e8813" \
 "raid1&|raid|player1|--autoplay --attack-only --pace 2 --wait 30 --send cs_boss_duel_start=1,3,1" \
 "sql|sql|${D1:-9}|insert into profound_logs (profound_id,avatar_id,avatar_name,chara_no,boss_name,damage,atk_charactor,created_at,updated_at) values (1,3,'player2',0,'黑死獸',33,1,$NOW,$NOW); insert into profound_logs (profound_id,avatar_id,avatar_name,chara_no,boss_name,damage,atk_charactor,created_at,updated_at) values (1,0,'黑死獸',0,'',5,0,$NOW,$NOW);" \
 "sql|sql|${D2:-20}|$SQL2" \
 "wait|sql|${D3:-60}|select 1;" \
 "rd1|raid_data|player1|--send cs_request_notice --send cs_update_boss_hp=1,0 --send cs_check_profound_reward --send cs_request_notice" \
 "rank1|raid_rank|player1|--send cs_request_ranking_list=1,0,10 --send cs_get_profound_result_ranking=1"
