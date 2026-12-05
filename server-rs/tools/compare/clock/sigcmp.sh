#!/bin/bash
# sigcmp.sh SIG SVC...: for each SVC a fresh clock stage (pinned clock), user cq logged in to Auth and SVC (the probe
# holds both connections), then every service of both stacks gets SIG at once (TERM, INT, USR1, USR2, ALRM, HUP...).
# Prints the player row and processes alive, then compares all tables with time columns (D24-D27).
cd /home/user/Unlight/server-rs/tools/compare/clock; sig=$1; shift
P=/home/user/Unlight/server-rs/target/release/unlight-probe
declare -A PORT=([lobby]="02 --lobby" [data]="03" [quest]="05 --quest" [match]="16 --matching" [raid-data]="100 --proto=raid_data" [raid]="50 --proto=raid" [chat]="10 --proto=chat" [global-chat]="20 --proto=global_chat" [raid-chat]="90 --proto=raid_chat" [raid-rank]="70 --proto=raid_rank" [watch]="80 --proto=watch")
for svc in "$@"; do
  bash stage.sh > /tmp/accept/sig-stage.log 2>&1; cp ../cmd-cov/dbcmp.py /tmp/accept/cov/dbcmp.py
  echo 1796000000000000 > /tmp/accept/clock/now
  set -- ${PORT[$svc]}; port=$1; fl=$2
  for side in "ruby 20401 $((20400+10#$port))" "rust 20701 $((20700+10#$port))"; do set -- $side
    timeout 40 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 $fl --user cq --pass playpass1 --wait 20 > /tmp/accept/cov/out/sig-$svc-$1.txt 2>&1 &
  done
  sleep 6
  pkill -$sig -f "src/[a-z_]*\.rb -p 20[45]" & pkill -$sig -f "unlight-cov --service [a-z-]* --db /tmp/accept/cx/" & sleep 5
  q="select state||'|'||logout_at||'|'||login_at from players where name='cq'"
  echo "== $sig $svc | ruby $(sqlite3 /tmp/accept/cr/app/server/data/game_dev2.db "$q") alive $(pgrep -fc "src/[a-z_]*\.rb -p 20[45]") | rust $(sqlite3 /tmp/accept/cx/app/server/data/game_dev2.db "$q") alive $(pgrep -fc "unlight-cov --service [a-z-]* --db /tmp/accept/cx/")"
  DBCMP_TIME=1 python3 /tmp/accept/cov/dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | grep -v "^same" | cut -c1-400 | tail -6
  : > /tmp/accept/clock/now; wait
  pkill -9 -f "src/[a-z_]*\.rb -p 20[45]"; pkill -9 -f "unlight-cov --service [a-z-]* --db /tmp/accept/cx/"; sleep 1
done
