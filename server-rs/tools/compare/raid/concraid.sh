#!/bin/bash
# concraid.sh: cq and cq2 at the same time on RaidData, RaidChat and RaidRank for one profound (990), on the clock
# stage. STATE=1 (in battle) or 2 (finished, cq2 defeated it). Pinned clock CLK.
R=/home/user/Unlight/server-rs/tools/compare; CLK=${CLK:-1764900000}; ST=${STATE:-2}
echo ${CLK}000000 > /tmp/accept/clock/now
T0=$(date -u -d @$CLK '+%Y-%m-%d %H:%M:%S'); T1=$(date -u -d @$((CLK+3600)) '+%Y-%m-%d %H:%M:%S')
prep() { for d in cr cx; do sqlite3 -cmd ".timeout 20000" /tmp/accept/$d/app/server/data/game_dev2.db "
delete from profound_logs where profound_id=990; delete from profound_inventories where profound_id=990; delete from profounds where id=990;
delete from profound_comments where profound_id=990; delete from avatar_notices where avatar_id in (2,3);
insert into profounds (id, data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, set_defeat_reward, found_avatar_id, defeat_avatar_id, finish_at, server_type, created_at, updated_at) values (990, ${DATA:-1001}, 'hc990', '$T1', $ST, 0, 0, 0, 1, 2, $([ $ST = 2 ] && echo 3 || echo 0), $([ $ST = 2 ] && echo "'$T0'" || echo null), 0, '$T0', '$T0');
insert into profound_inventories (id, avatar_id, profound_id, deck_idx, damage_count, score, state, found, defeat, reward_state, btl_count, created_at, updated_at) values (990, 2, 990, 1, 1500, 2000, 3, 1, 0, 0, 1, '$T0', '$T0'), (991, 3, 990, 1, 1500, 2100, 3, 0, $([ $ST = 2 ] && echo 1 || echo 0), 0, 1, '$T0', '$T0');
insert into profound_logs (profound_id, avatar_id, avatar_name, chara_no, damage, boss_name, atk_charactor, created_at, updated_at) values (990, 2, 'cq', 0, 1500, 'b', 1, '$T0', '$T0'), (990, 3, 'cq2', 0, 1500, 'b', 1, '$T0', '$T0');"; done
for p in 33711 33712 19911 $(grep -o "MEMCACHE_CONFIG = .127.0.0.1:[0-9]*" /tmp/accept/cr/app/server/src/db_config.rb | cut -d: -f2); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$p));s.send(b'flush_all\r\n');s.recv(10)" 2>/dev/null; done; }
c() { prep; echo "== $1: $(DELAY_B=${DB:-0.5} bash $R/clock/conc.sh "$@" | tr '\n' ' ' | cut -c1-900)"; }
cd $R/cmd-cov
c ${T:-}rdrew 100 "--proto raid_data" "cs_request_notice | cs_check_profound_reward | cs_request_notice" "cs_request_notice | cs_check_profound_reward | cs_request_notice"
DB=0 c ${T:-}rdrew0 100 "--proto raid_data" "cs_check_profound_reward | cs_request_notice" "cs_check_profound_reward | cs_request_notice"
c ${T:-}rdgive 100 "--proto raid_data" "cs_give_up_profound=990 | cs_request_notice | cs_check_vanish_profound=990" "cs_request_notice | cs_give_up_profound=991 | cs_check_profound_reward"
c ${T:-}rchat 90 "--proto raid_chat" "cs_set_comment=990;hello;0 | cs_request_comment=990,0 | cs_update_boss_hp=990,0" "cs_set_comment=990;hi;0 | cs_request_comment=990,0 | cs_request_comment=990,1"
c ${T:-}rrank 70 "--proto raid_rank" "cs_request_ranking_list=990,0,10 | cs_request_rank_info=990 | cs_get_profound_result_ranking=990" "cs_get_profound_result_ranking=990 | cs_request_rank_info=991 | cs_request_ranking_list=991,0,10"
echo RDONE
