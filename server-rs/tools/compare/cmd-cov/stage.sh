#!/bin/bash
# stage.sh: Ruby full stack (stage cr, offset 8400) and Rust on a copy of its database (cx, offset 8700, all 13 services, UL_CMD_TRACE).
cd /tmp/accept
MODE=ruby ./full-stage.sh cr 8400 4481 4482 "--playtest-user cq --playtest-first-quest" > cov/stage-ruby.log 2>&1
tail -2 cov/stage-ruby.log
S=/tmp/accept/cx/app/server
pkill -f "unlight-(accept|cov) --service .* --db $S/"; sleep 1; rm -rf /tmp/accept/cx; mkdir -p $S/data $S/script
cp cr/app/server/script/constdata_keys.rb $S/script/
sqlite3 cr/app/server/data/game_dev2.db ".backup $S/data/game_dev2.db"
cp -f /home/user/Unlight/server-rs/target/release/unlight-server /tmp/accept/unlight-cov
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
RUST_MC_PORT=$((11211 + 8700)); . /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
export UL_CMD_TRACE=/tmp/accept/cov/probe-trace.txt
for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020 match:12016 chat:12010 watch:12080 raid:12050 raid-rank:12070 raid-chat:12090 raid-data:12100; do
  s=${sp%%:*}; p=$(( ${sp##*:} + 8700 ))
  setsid nohup /tmp/accept/unlight-cov --service $s --db $S/data/game_dev2.db -p $p > /tmp/accept/cov/rust-$s.log 2>&1 &
  sleep 0.3
done
sleep 2; pgrep -af "unlight-cov --service" | grep -c "$S/"
