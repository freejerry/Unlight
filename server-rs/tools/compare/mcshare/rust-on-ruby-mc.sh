#!/bin/bash
# Restart the cmd-cov Rust services (cx, offset 8700) on the Ruby stage's memcached and namespace.
S=/tmp/accept/cx/app/server
MC=$(sed -n "s/.*MEMCACHE_CONFIG = '127.0.0.1:\([0-9]*\)'.*/\1/p" /tmp/accept/cr/app/server/src/db_config.rb)
pkill -f "unlight-cov --service .* --db $S/"; sleep 1
cp -f /home/user/Unlight/server-rs/target/release/unlight-server /tmp/accept/unlight-cov
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
export UNLIGHT_MEMCACHE=127.0.0.1:$MC UNLIGHT_MEMCACHE_NAMESPACE=legacy-server UNLIGHT_RUBY_SRC_DIR=/tmp/accept/cr/app/server/src UL_CMD_TRACE=/tmp/accept/cov/probe-trace.txt
for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020 match:12016 chat:12010 watch:12080 raid:12050 raid-rank:12070 raid-chat:12090 raid-data:12100; do
  s=${sp%%:*}; p=$(( ${sp##*:} + 8700 ))
  setsid nohup /tmp/accept/unlight-cov --service $s --db $S/data/game_dev2.db -p $p > /tmp/accept/cov/rust-$s.log 2>&1 &
  sleep 0.3
done
sleep 2; pgrep -af "unlight-cov --service" | grep -c "$S/"
