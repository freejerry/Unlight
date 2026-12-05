#!/bin/bash
# concboss.sh TAG [DATA_ID] [HP_DONE]: cq and cq2 fight the same Raid boss at the same time, on Ruby (cr) and Rust (cx)
# of the clock stage. QSQL: extra SQL on both databases first (e.g. stronger chara_cards: undo it afterwards). A fresh profound 990 (data DATA_ID, default 1001) with HP_DONE damage already logged, inventories
# 990 (cq) and 991 (cq2). Clock pinned to CLK (epoch s, default 1764900000) unless REALCLK=1. Uses clock/conc.sh, raid port 50.
tag=$1; data=${2:-1001}; done_dmg=${3:-0}; CLK=${CLK:-1764900000}
# REALCLK=1: real clock from now on (the profound rows use the current time)
if [ -n "$REALCLK" ]; then CLK=$(date +%s); : > /tmp/accept/clock/now; else echo ${CLK}000000 > /tmp/accept/clock/now; fi
T0=$(date -u -d @$CLK '+%Y-%m-%d %H:%M:%S'); T1=$(date -u -d @$((CLK+3600)) '+%Y-%m-%d %H:%M:%S')
for d in cr cx; do sqlite3 -cmd ".timeout 20000" /tmp/accept/$d/app/server/data/game_dev2.db "
delete from profound_logs where profound_id=990; delete from profound_inventories where profound_id=990; delete from profounds where id=990;
update avatars set energy=5 where id in (2,3); ${QSQL:-};
insert into profounds (id, data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, set_defeat_reward, found_avatar_id, defeat_avatar_id, server_type, created_at, updated_at) values (990, $data, 'hc990', '$T1', 1, 0, 0, 0, 1, 2, 0, 0, '$T0', '$T0');
insert into profound_inventories (id, avatar_id, profound_id, deck_idx, damage_count, score, state, found, defeat, reward_state, btl_count, created_at, updated_at) values (990, 2, 990, 1, 0, 0, 0, 1, 0, 0, 0, '$T0', '$T0'), (991, 3, 990, 1, 0, 0, 0, 0, 0, 0, 0, '$T0', '$T0');
"; [ "$done_dmg" -gt 0 ] && sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "insert into profound_logs (profound_id, avatar_id, avatar_name, chara_no, damage, boss_name, atk_charactor, created_at, updated_at) values (990, 1, 'CPU', 0, $done_dmg, 'boss', 0, '$T0', '$T0')"; done
for p in 33711 33712 19911 $(grep -o "MEMCACHE_CONFIG = .127.0.0.1:[0-9]*" /tmp/accept/cr/app/server/src/db_config.rb | cut -d: -f2); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$p));s.send(b'flush_all\r\n');s.recv(10)" 2>/dev/null; done
[ -n "$AFTER" ] && eval "$AFTER"
cd /home/user/Unlight/server-rs/tools/compare/cmd-cov
FL="--proto raid --autoplay --attack-only ${XFL:-}" WAIT=${WAIT:-40} PACE=${PACE:-2} bash ../clock/conc.sh $tag 50 "--proto raid --autoplay --attack-only ${XFL:-}" "cs_boss_duel_start=990,${TURN:-2},1" "${BSEND-cs_boss_duel_start=991,${TURN:-2},1}"
for d in cr cx; do echo "$d: $(sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "select group_concat(avatar_id||':'||damage||':'||created_at,' ') from profound_logs where profound_id=990; select state, defeat_avatar_id, finish_at from profounds where id=990; select group_concat(id||':'||state||':'||damage_count||':'||score||':'||defeat,' ') from profound_inventories where profound_id=990")"; done
