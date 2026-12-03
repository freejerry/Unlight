#!/bin/bash
# rust-up.sh NAME OFFSET: Rust backend on the staged copy's database and keys (binary copy so compare scripts do not kill it).
N=$1; OFF=$2; S=/tmp/accept/$N/app/server
cp -f /home/user/Unlight/server-rs/target/release/unlight-server /tmp/accept/unlight-accept 2>/dev/null
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
pkill -f "unlight-accept --service .* --db $S/"; sleep 0.5
for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020 raid:12050 raid-rank:12070 raid-chat:12090 raid-data:12100; do
  s=${sp%%:*}; p=$(( ${sp##*:} + OFF ))
  setsid nohup /tmp/accept/unlight-accept --service $s --db $S/data/game_dev2.db -p $p > /tmp/accept/$N-rust-$s.log 2>&1 &
sleep 0.4; done
sleep 1.5; pgrep -af "unlight-accept --service" | grep -c "$S/"
