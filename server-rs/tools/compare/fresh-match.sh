#!/bin/bash
# Ruby stack with the Match channel and a second playtest avatar; snapshot before any Data login.
pkill -f "/tmp/claude-0/qd/ls/tools/legacy-server/run.py serve"; sleep 1; pkill -f "loopback.rb src/.* -p 1[3]0"; sleep 1
rm -rf /tmp/legacy-serve
cd /tmp/src-login && export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
(echo "playpass1" | setsid nohup bundle exec python3 /tmp/claude-0/qd/ls/tools/legacy-server/run.py serve --checkout /home/user/Unlight --revision origin/master --work-dir /tmp/legacy-serve --port-offset 1000 --master /tmp/master-build/runtime-probe/data/game_dev2.db --playtest-user player1 --playtest-first-quest --match-channel > /tmp/legacy-serve.log 2>&1 &)
for i in $(seq 1 120); do grep -q "original Ruby services ready" /tmp/legacy-serve.log 2>/dev/null && break; sleep 1; done
cd /tmp/legacy-serve/app/server && echo -n playpass2 | PATH=/tmp/legacy-serve:$PATH UNLIGHT_LEGACY_STAGE=/tmp/legacy-serve/app/server TZ=UTC bundle exec ruby /tmp/claude-0/qd/ls/tools/legacy-server/prepare.rb player2 first-quest > /tmp/prep2.log 2>&1 || cat /tmp/prep2.log
sqlite3 /tmp/legacy-serve/app/server/data/game_dev2.db ".backup /tmp/snapshot-m.db"
tail -1 /tmp/legacy-serve.log
