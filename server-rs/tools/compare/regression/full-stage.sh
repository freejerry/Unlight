#!/bin/bash
# full-stage.sh NAME OFFSET NATIVE_PORT FLASH_PORT "run.py extra flags": match channel + raid stack on Rust (MODE=ruby keeps Ruby), native and Ruffle gateways.
N=$1; OFF=$2; GW=$3; FL=$4; EXTRA=$5; MODE=${MODE:-rust}; S=/tmp/accept/$N/app/server
PORTS="12001 12002 12003 12004 12005 12020 12016 12010 12080 12050 12070 12090 12100"
cd /tmp/src-login && export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
pkill -f "unlight-accept --service .* --db /tmp/accept/$N/"; for p in $PORTS; do pkill -f "loopback.rb .* -p $((p+OFF))( |$)"; done; pkill -f "serve.py .*--port ($GW|$FL) "; pkill -9 -f "run.py serve.*--work-dir /tmp/accept/$N "; sleep 2
rm -rf /tmp/accept/$N
exec 9>/tmp/accept/stage.lock; flock 9
(echo "playpass1" | setsid nohup bundle exec python3 /tmp/fe-latest/tools/legacy-server/run.py serve --checkout /home/user/Unlight --revision origin/master --work-dir /tmp/accept/$N --port-offset $OFF --master /tmp/unlight-legacy-build/runtime-probe/data/game_dev2.db --match-channel --raid $EXTRA > /tmp/accept/$N.log 2>&1 &)
for i in $(seq 1 400); do grep -q "original Ruby services ready\|Errno\|Traceback" /tmp/accept/$N.log 2>/dev/null && break; sleep 1; done
flock -u 9; exec 9>&-
tail -1 /tmp/accept/$N.log
if [ "$MODE" = rust ]; then
  pkill -9 -f "run.py serve.*--work-dir /tmp/accept/$N "; sleep 1
  for p in $PORTS; do pkill -f "loopback.rb .* -p $((p+OFF))( |$)"; done; sleep 2
  cp -f /home/user/Unlight/server-rs/target/release/unlight-server /tmp/accept/unlight-accept 2>/dev/null
  # CACHE: a memcached of this stage's own, as the Ruby services have.
  RUST_MC_PORT=$((11211 + OFF)); . /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
  eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
  for sp in auth:12001 lobby:12002 data:12003 game:12004 quest:12005 global-chat:12020 match:12016 chat:12010 watch:12080 raid:12050 raid-rank:12070 raid-chat:12090 raid-data:12100; do
    s=${sp%%:*}; p=$(( ${sp##*:} + OFF ))
    setsid nohup /tmp/accept/unlight-accept --service $s --db $S/data/game_dev2.db -p $p > /tmp/accept/$N-rust-$s.log 2>&1 &
    sleep 0.4
  done
  sleep 1.5; pgrep -af "unlight-accept --service" | grep -c "$S/"
fi
cd /tmp/fe-latest
(setsid nohup python3 -Bu tools/legacy-web/serve.py --native --port $GW --server-offset $OFF --match-channel --raid --assets /tmp/unlight-legacy-build/assets/public --source-login-wasm /tmp/accept/asset-decoder.wasm > /tmp/accept/gw-$N.log 2>&1 &)
(setsid nohup python3 -Bu tools/legacy-web/serve.py --port $FL --server-offset $OFF --match-channel --raid --client /tmp/unlight-legacy-build/dist/Unlight.swf --assets /tmp/unlight-legacy-build/assets/public --ruffle /opt/unlight/ruffle-web > /tmp/accept/gw-$N-flash.log 2>&1 &)
until curl -s -o /dev/null http://127.0.0.1:$GW/ && curl -s -o /dev/null http://127.0.0.1:$FL/; do sleep 1; done; echo "full stage $N ready ($MODE)"
