#!/bin/bash
# Story info through the model cache: stale after a raw DB edit, memcached killed, restarted.
P=/home/user/Unlight/server-rs/target/release/unlight-probe; B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db; O=$(dirname $0)/mc; mkdir -p $O
RMC=${RMC:-36287}; SID=${SID:-1}
mcstart() { (setsid nohup memcached -u root -l 127.0.0.1 -p $1 -U 0 -m 32 > /dev/null 2>&1 &); for i in $(seq 1 30); do (exec 3<>/dev/tcp/127.0.0.1/$1) 2>/dev/null && break; sleep 0.1; done; }
mckill() { pkill -9 -f "memcached .*-p $1 "; }
sqlite3 -cmd ".timeout 10000" $R ".restore /tmp/snapshot-c.db"; sqlite3 $R "update players set state=0"
cp /tmp/snapshot-c.db /tmp/rust-c.db; sqlite3 /tmp/rust-c.db "update players set state=0"
pkill -f "unlight-server --service"; sleep 0.3
python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$RMC));s.send(b'flush_all\r\n');s.recv(10)"
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
($B --service auth --db /tmp/rust-c.db -p 14001 > $O/rust-auth.log 2>&1 &)
($B --service data --db /tmp/rust-c.db -p 14003 > $O/rust-data.log 2>&1 &)
until (exec 3<>/dev/tcp/127.0.0.1/14001) 2>/dev/null && (exec 3<>/dev/tcp/127.0.0.1/14003) 2>/dev/null; do sleep 0.3; done
run() { # side prefix db mcport
  local s=$1 pre=$2 db=$3 mc=$4 f=$O/$1-story.txt
  timeout 60 $P --auth 127.0.0.1:${pre}001 --data 127.0.0.1:${pre}003 --user player1 --pass playpass1 --wait 3 --pace 4 \
    --send cs_request_story_info=x,$SID,y --send cs_request_story_info=x,$SID,y --send cs_request_story_info=x,$SID,y \
    --send cs_request_story_info=x,$SID,y --send cs_request_story_info=x,$SID,y > $f 2>&1 &
  local pid=$!
  waitn() { for _w in $(seq 1 200); do [ "$(grep -c "^>> " $f)" -ge $1 ] && break; sleep 0.2; done; sleep 1; }
  waitn 1; sqlite3 -cmd ".timeout 10000" $db "update chara_card_stories set title='EDITED' where id=$SID"
  waitn 2; mckill $mc
  waitn 4; mcstart $mc
  wait $pid
}
run ruby 13 $R $RMC &
run rust 14 /tmp/rust-c.db $RUST_MC_PORT &
wait
for s in ruby rust; do echo "== $s"; grep -A3 '^>> ' $O/$s-story.txt | cut -c1-160; done
diff <(grep -v '^ *[0-9]*: \|remain\|cert' $O/ruby-story.txt) <(grep -v '^ *[0-9]*: \|remain\|cert' $O/rust-story.txt) && echo SAME
