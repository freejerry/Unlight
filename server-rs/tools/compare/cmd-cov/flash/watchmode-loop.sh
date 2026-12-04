#!/bin/bash
# Sets channels.watch_mode=1 on the Ruby cr stage as soon as the match fixture inserts the channel row,
# before MatchServer.setup caches the row (used for the Flash watch checks).
D=/tmp/accept/cr/app/server/data/game_dev2.db
until [ ! -f $D ]; do sleep 0.2; done
for i in $(seq 1 3000); do
  if [ -f $D ] && [ "$(sqlite3 -cmd '.timeout 2000' $D 'select count(*) from channels' 2>/dev/null)" = 1 ]; then
    sqlite3 -cmd '.timeout 5000' $D "update channels set watch_mode=1"; echo "set at $i"; exit 0
  fi
  sleep 0.1
done
