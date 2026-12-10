#!/bin/bash
# rust-up.sh NAME OFFSET: Rust backend on the staged copy's database and keys (binary copy so compare scripts do not kill it).
. /tmp/accept/acc-db.sh
N=$1; OFF=$2; S=/tmp/accept/$N/app/server
cp -f /tmp/rsdb4/release/unlight-server /tmp/accept/unlight-db4 2>/dev/null
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
pkill -f "unlight-db4 --service .* $S/"; sleep 0.5
RUST_MC_PORT=$((11211 + OFF)); . /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
DBARG=$(acc_db_up $N $S)
for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020; do
  s=${sp%%:*}; p=$(( ${sp##*:} + OFF ))
  setsid nohup /tmp/accept/unlight-db4 --service $s $DBARG -p $p > /tmp/accept/$N-rust-$s.log 2>&1 &
done
sleep 1.5; pgrep -af "unlight-db4 --service" | grep -c "$S/"
