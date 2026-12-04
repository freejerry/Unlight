#!/bin/bash
# flashup.sh SNAP: fresh alt stacks (ruby3 16000, rust2 17000) with SNAP, and the Flash gateways
# 4441 (ruby3) and 4442 (rust2) from the frontend branch's serve.py, patched for the fuzz channel ports
export FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server} FZ_DUEL_SEED=${FZ_DUEL_SEED:-12345}
cd /tmp/fz/work; rm -f /tmp/fz/runs/relay-*.log
pkill -f "serve_fz.py" ; sleep 1
for s in ruby3 rust2; do ./stack.sh down $s; done
printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 11213 >/dev/null
for s in ruby3 rust2; do ./stack.sh up $s $1 >/dev/null; done
B=/tmp/fz/flashbuild; W=/tmp/fz/fe/tools/legacy-web
for x in "4441 4000 ruby localhost" "4442 5000 rust 0.0.0.0"; do set -- $x
  FZ_CH_HOST=$4 FZ_RELAY_LOG=/tmp/fz/runs/relay-$3.log nohup python3 $W/serve_fz.py --client $B/dist/Unlight-local-runtime.swf \
    --assets $B/assets/public --ruffle /opt/unlight/ruffle-web --port $1 --server-offset $2 --match-channel \
    > /tmp/fz/logs/serve-$3.out 2>&1 &
done
sleep 4; curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:4441/ http://127.0.0.1:4442/
