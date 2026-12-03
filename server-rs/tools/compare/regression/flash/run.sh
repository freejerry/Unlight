#!/bin/bash
# Replays the recorded Flash tour (login, lobby, first quest duel, deck, shop, item, library, darkroom) on a fresh Rust stage.
cd /tmp/accept && ./sop.sh ff 6600 4433 "--playtest-user parityqa --playtest-first-quest" "" > /tmp/accept/flash2/stage.log 2>&1
cd /tmp/fe-latest; pkill -f "serve.py --port 4391 "; (setsid nohup python3 -Bu tools/legacy-web/serve.py --port 4391 --server-offset 6600 --client /tmp/unlight-legacy-build/dist/Unlight.swf --assets /tmp/unlight-legacy-build/assets/public --ruffle /opt/unlight/ruffle-web > /tmp/accept/flash2/gw.log 2>&1 &)
until curl -s -o /dev/null http://127.0.0.1:4391/; do sleep 1; done
: > /tmp/accept/flash2/driver.log
timeout 1500 python3 -Bu /tmp/accept/flash2/replay.py > /tmp/accept/flash2/driver.out 2>&1; echo "replay exit $?"; grep -c "^done" /tmp/accept/flash2/driver.log; grep "^error" /tmp/accept/flash2/driver.log | head -5
