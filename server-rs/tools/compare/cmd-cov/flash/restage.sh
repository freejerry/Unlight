#!/bin/bash
# restage.sh: stage.sh, then fixture.sql, cq2/cq3 verifiers, serial fixtures and the Rust channel ports on both; Rust match restarted on them; Flash gateway 4492.
cd /tmp/accept/cov && bash stage.sh > stage3.log 2>&1
S=$(sqlite3 /tmp/accept/cr/app/server/data/game_dev2.db "select salt from players where id=2")
cd /tmp/accept/cr/app/server
V2=$(ruby -e 'require "./src/net/srp.rb"; s=SRP.new; print s.get_verifier(s.get_private_key("cq2","playpass1",ARGV[0]))' $S)
V3=$(ruby -e 'require "./src/net/srp.rb"; s=SRP.new; print s.get_verifier(s.get_private_key("cq3","playpass1",ARGV[0]))' $S)
cd /tmp/accept/cov
for d in cr cx; do D=/tmp/accept/$d/app/server/data/game_dev2.db
  sqlite3 $D < fixture.sql
  sqlite3 $D "update players set verifier='$V2' where id=3; insert into event_serials(serial,pass,rm_item_type,item_id,num,extra_id,state) values('COVEV1','pass',0,1,2,0,0),('COVEV2','abc',0,1,1,0,0),('123456','7890',0,2,1,0,0);
  insert into players (id,name,email,salt,verifier,role,state,penalty,tutorial,server_type,created_at,updated_at) select 4,'cq3',email,salt,'$V3',role,0,0,tutorial,server_type,created_at,updated_at from players where id=2; create temp table t as select * from avatars where id=3; update t set id=4, player_id=4, name='cq3'; insert into avatars select * from t; drop table t; insert into chara_card_decks (avatar_id,kind,level,exp,status,max_cost,name,created_at,updated_at) select 4,kind,level,exp,status,max_cost,name,created_at,updated_at from chara_card_decks where avatar_id=3;"
done
X=/tmp/accept/cx/app/server
sqlite3 $X/data/game_dev2.db "update channels set port=20716,chat_port=20710,watch_port=20780,duel_port=20704"
pkill -f "unlight-cov --service match "
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $X/script/constdata_keys.rb)
export UNLIGHT_MEMCACHE=127.0.0.1:$((11211+8700)) UL_CMD_TRACE=/tmp/accept/cov/probe-trace.txt
setsid nohup /tmp/accept/unlight-cov --service match --db $X/data/game_dev2.db -p 20716 > rust-match.log 2>&1 < /dev/null &
pkill -f "serve.py --port 4492"
(cd /tmp/fe-latest; setsid nohup python3 -Bu tools/legacy-web/serve.py --port 4492 --server-offset 8700 --match-channel --raid --client /tmp/unlight-legacy-build/dist/Unlight.swf --assets /tmp/unlight-legacy-build/assets/public --ruffle /opt/unlight/ruffle-web > /tmp/accept/cov/gw-4492.log 2>&1 < /dev/null &)
sleep 3; pgrep -f "unlight-cov --service" | wc -l; wc -l < probe-trace.txt > fl/trace-start
python3 dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | tail -1
