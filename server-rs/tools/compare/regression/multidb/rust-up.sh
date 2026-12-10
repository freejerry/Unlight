#!/bin/bash
# rust-up.sh NAME OFFSET: Rust backend on the staged copy's database and keys (binary copy so compare scripts do not kill it).
. /tmp/accept/acc-db.sh
N=$1; OFF=$2; S=/tmp/accept/$N/app/server
cp -f /tmp/rsacc/release/unlight-server /tmp/accept/unlight-accept 2>/dev/null
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
pkill -f "unlight-accept --service .* $S/"; sleep 0.5
RUST_MC_PORT=$((11211 + OFF)); . /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
DBARG=$(acc_db_up $N $S)
for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020; do
  s=${sp%%:*}; p=$(( ${sp##*:} + OFF ))
  setsid nohup /tmp/accept/unlight-accept --service $s $DBARG -p $p > /tmp/accept/$N-rust-$s.log 2>&1 &
done
# wait until every service listens (startup through a transaction pooler takes seconds)
for sp in 12001 12002 12003 12004 12005 12020; do for i in $(seq 1 120); do (exec 3<>/dev/tcp/127.0.0.1/$((sp + OFF))) 2>/dev/null && break; sleep 0.5; done; done
pgrep -af "unlight-accept --service" | grep -c "$S/"
