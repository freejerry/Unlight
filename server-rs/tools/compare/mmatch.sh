#!/bin/bash
# Match compare: mmatch.sh NAME "p1 sends" "p2 sends" [p2 delay]
N=$1; S1=$2; S2=$3; DLY=${4:-1.5}
P=/home/user/Unlight/server-rs/target/release/unlight-probe
B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db
O=/tmp/claude-0/qd/m
mkdir -p $O
export UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
sqlite3 -cmd ".timeout 10000" $R ".restore /tmp/snapshot-m.db"; sqlite3 $R "update players set state=0; $QSQL"
cp /tmp/snapshot-m.db /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0; update channels set port=port+1000, duel_port=14004, chat_port=14010, watch_port=14080; $QSQL"
for MP in $(pgrep -af "memcached .*-l 127.0.0.1" | grep -v -- "-p ${RUST_MC_PORT:-11411}" | grep -o -- "-p [0-9]*" | cut -c4-); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; done
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
($B --service auth --db /tmp/rust.db -p 14001 > /tmp/rust-auth.log 2>&1 &)
($B --service match --db /tmp/rust.db -p $((14016+${CH:-0})) > /tmp/rust-match.log 2>&1 &)
for i in $(seq 1 50); do grep -q 'Start' /tmp/rust-match.log 2>/dev/null && break; sleep 0.2; done
run() { # auth matchport tag
  $P --auth 127.0.0.1:$1 --data 127.0.0.1:$2 --matching --pace ${PACE:-2} --wait ${W1:-6} --user player1 --pass playpass1 $S1 > $O/$3-$N-p1.txt 2>&1 &
  sleep $DLY
  $P --auth 127.0.0.1:$1 --data 127.0.0.1:$2 --matching --pace ${PACE:-2} --wait ${W2:-3} --user player2 --pass playpass2 $S2 > $O/$3-$N-p2.txt 2>&1 &
}
run 13001 $((13016+${CH:-0})) ruby; run 14001 $((14016+${CH:-0})) rust
wait
pkill -f "unlight-server --service"
for p in p1 p2; do
  norm() { sed -E 's/\b[0-9a-f]{11}\b/ROOM/g' $1 | grep -v "msg =\|hash_key =\|sc_keep_alive"; }
  echo "== $N $p: ruby $(grep -c '^[a-z]' $O/ruby-$N-$p.txt) rust $(grep -c '^[a-z]' $O/rust-$N-$p.txt) lines"
  diff <(norm $O/ruby-$N-$p.txt) <(norm $O/rust-$N-$p.txt) | head -${DL:-40}
done
for t in "match_logs:id,channel_id,match_name,match_rule,match_stage,a_avatar_id,b_avatar_id,cpu_card_data_id,state,watch_mode,get_bp,channel_set_rule,server_type,warn" "channels:id,state,count"; do
  tb=${t%%:*}; c=${t#*:}
  diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") >/dev/null && echo "$tb same" || { echo "$tb DIFF"; diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") | head; }
done
