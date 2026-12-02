#!/bin/bash
# sop.sh NAME OFFSET GWPORT "run.py extra flags" ["fixture.rb args..."]: stage via run.py, stop Ruby, run fixture in-process, start Rust + native gateway.
N=$1; OFF=$2; GW=$3; EXTRA=$4; FIX=$5; MODE=${MODE:-rust}
cd /tmp/src-login && export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
pkill -f "unlight-accept --service .* --db /tmp/accept/$N/"; for p in 12001 12002 12003 12004 12005 12020; do pkill -f "loopback.rb .* -p $((p+OFF))( |$)"; done; pkill -f "[.]py .*--native --port $GW "; sleep 2
rm -rf /tmp/accept/$N
exec 9>/tmp/accept/stage.lock; flock 9
for try in 1 2 3 4; do
(echo "playpass1" | setsid nohup bundle exec python3 ${RUNPY:-/tmp/fe-latest/tools/legacy-server/run.py} serve --checkout /home/user/Unlight --revision origin/master --work-dir /tmp/accept/$N --port-offset $OFF --master /tmp/unlight-legacy-build/runtime-probe/data/game_dev2.db $EXTRA > /tmp/accept/$N.log 2>&1 &)
for i in $(seq 1 300); do grep -q "original Ruby services ready\|Errno\|Traceback" /tmp/accept/$N.log 2>/dev/null && break; sleep 1; done
grep -q "original Ruby services ready" /tmp/accept/$N.log && break; pkill -9 -f "run.py serve.*--work-dir /tmp/accept/$N "; pkill -f "loopback.rb .* -p $((12001+OFF))( |$)"; sleep 3; rm -rf /tmp/accept/$N
done
flock -u 9; exec 9>&-
tail -1 /tmp/accept/$N.log
pkill -9 -f "run.py serve.*--work-dir /tmp/accept/$N "; sleep 1
if [ "$MODE" = rust ]; then for p in 12001 12002 12003 12004 12005 12020; do pkill -f "loopback.rb .* -p $((p+OFF))( |$)"; done; sleep 2; fi
if [ -n "$FIX" ]; then set -- $FIX; f=$1; shift; (cd /tmp/accept/$N/app/server && UNLIGHT_LEGACY_STAGE="$PWD" bundle exec ruby /tmp/fe-latest/tools/legacy-server/$f /tmp/fe-latest/tools/legacy-server/isolated_server.rb "$@") 2>&1 | tail -3; fi
[ "$MODE" = rust ] && /tmp/accept/rust-up.sh $N $OFF
cd /tmp/fe-latest; pkill -f "[.]py .*--native --port $GW "; (setsid nohup python3 -Bu ${GWCSV:+/tmp/accept/serve-csv.py $GWCSV} $([ -z "$GWCSV" ] && echo tools/legacy-web/serve.py) --native --port $GW --server-offset $OFF --assets /tmp/unlight-legacy-build/assets/public --source-login-wasm /tmp/accept/asset-decoder.wasm > /tmp/accept/gw-$N.log 2>&1 &)
until curl -s -o /dev/null http://127.0.0.1:$GW/; do sleep 1; done; echo "stage $N ready ($MODE)"
