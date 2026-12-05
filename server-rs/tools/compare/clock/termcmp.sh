#!/bin/bash
# termcmp.sh: on the clock stage, each service in turn gets SIGTERM on Ruby (cr) and Rust (cx) while user cq is
# logged in to it (the probe holds the connection), then both databases are compared (D24/D25: Ruby 2.7 ends at
# the first database access inside the TERM trap). Order: match game quest raid-data lobby auth.
cd /home/user/Unlight/server-rs/tools/compare/clock
bash stage.sh > /tmp/accept/term-stage.log 2>&1; cp ../cmd-cov/dbcmp.py /tmp/accept/cov/dbcmp.py
P=/home/user/Unlight/server-rs/target/release/unlight-probe; mkdir -p /tmp/accept/cov/out
q="select id,state,count from channels order by id"
for sp in "match 16 matching --matching" "game 04 game" "quest 05 quest --quest" "raid-data 100 raid_data --proto=raid_data" "lobby 02 lobby --lobby" "auth 02 authentication --lobby"; do
  set -- $sp; svc=$1 port=$2 rb=$3 fl=$4
  if [ $svc != game ]; then for side in "ruby 20401 $((20400+10#$port))" "rust 20701 $((20700+10#$port))"; do set -- $side
    PROBE_RAW=1 timeout 60 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 $fl --user cq --pass playpass1 --wait 15 > /tmp/accept/cov/out/term-$svc-$1.txt 2>&1 &
  done; fi
  sleep 6
  pkill -TERM -f "src/$rb.rb -p 204"; pkill -TERM -f "unlight-cov --service $svc --db /tmp/accept/cx/"
  sleep 4; wait
  echo "== TERM $svc: alive ruby $(pgrep -fc "src/$rb.rb -p 204") rust $(pgrep -fc "unlight-cov --service $svc --db /tmp/accept/cx/")"
  echo "channels ruby: $(sqlite3 /tmp/accept/cr/app/server/data/game_dev2.db "$q" | tr '\n' ' ') rust: $(sqlite3 /tmp/accept/cx/app/server/data/game_dev2.db "$q" | tr '\n' ' ')"
  python3 /tmp/accept/cov/dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | grep -v "^same" | cut -c1-600 | tail -12
done
echo TERMDONE
