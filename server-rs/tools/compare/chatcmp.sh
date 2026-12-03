#!/bin/bash
# Chat and GlobalChat compare: two clients per backend, raw bytes via PROBE_RAW. chatcmp.sh NAME
N=${1:-chat}
P=/home/user/Unlight/server-rs/target/release/unlight-probe
B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db
O=/tmp/claude-0/qd/c; mkdir -p $O
export PROBE_RAW=1 UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
sqlite3 -cmd ".timeout 10000" $R ".restore /tmp/snapshot-m.db"; sqlite3 $R "update players set state=0"
cp /tmp/snapshot-m.db /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0; update channels set port=port+1000, duel_port=14004, chat_port=14010, watch_port=14080"
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
for sp in auth:14001 chat:14010 global-chat:14020; do ($B --service ${sp%%:*} --db /tmp/rust.db -p ${sp##*:} > /tmp/rust-${sp%%:*}.log 2>&1 &); done
until (exec 3<>/dev/tcp/127.0.0.1/14020) 2>/dev/null && (exec 3<>/dev/tcp/127.0.0.1/14010) 2>/dev/null; do sleep 0.3; done
C1="--send cs_channel_in=1 --send cs_message_channel=hello;1 --send cs_message=plain --send cs_message_room=room;5 --send cs_message_duel=duel;5 --send cs_audience_channel_in=abc --send cs_message_audience=aud --send cs_audience_channel_out --send cs_channel_out=1 --send cs_message_channel=gone;1"
C2="--send cs_channel_in=1 --send cs_message_channel=hi,there;1 --send cs_audience_channel_in=abc --send cs_message_audience=aud2 --send cs_keep_alive"
G1="--send cs_add_help_list=k1;help-me --send cs_keep_alive"
G2="--send cs_add_help_list=k2;second --send cs_add_help_list=k1;again"
# The listener (player2) joins first and stays silent; the speaker starts once it is in, so nothing races.
C2="--send cs_channel_in=1 --send cs_audience_channel_in=abc"
for side in "ruby 13" "rust 14"; do set -- $side
  $P --auth 127.0.0.1:${2}001 --data 127.0.0.1:${2}010 --proto chat --pace 1 --wait 40 --user player2 --pass playpass2 $C2 > $O/$1-$N-c2.txt 2>&1 &
  (sleep 6; exec $P --auth 127.0.0.1:${2}001 --data 127.0.0.1:${2}010 --proto chat --pace 2 --wait 5 --user player1 --pass playpass1 $C1 > $O/$1-$N-c1.txt 2>&1) &
done; wait
# GlobalChat: a help only goes out for a live vortex, so both sides get the raid snapshot (GSNAP), key = finder's player id.
GS=${GSNAP:-/tmp/snapshot-raid2.db}; G1="--send cs_add_help_list=2;96ebc8e8813 --send cs_add_help_list=2;96ebc8e8813"
sqlite3 -cmd ".timeout 10000" $R ".restore $GS"; sqlite3 $R "update players set state=0"
pkill -f "unlight-server --service"; cp $GS /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0"
for sp in auth:14001 global-chat:14020; do ($B --service ${sp%%:*} --db /tmp/rust.db -p ${sp##*:} > /tmp/rust-${sp%%:*}.log 2>&1 &); done
until (exec 3<>/dev/tcp/127.0.0.1/14020) 2>/dev/null && (exec 3<>/dev/tcp/127.0.0.1/14001) 2>/dev/null; do sleep 0.3; done
for MP in $(pgrep -af "memcached .*-l 127.0.0.1" | grep -v -- "-p ${RUST_MC_PORT:-11411}" | grep -o -- "-p [0-9]*" | cut -c4-); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; done
for side in "ruby 13" "rust 14"; do set -- $side
  $P --auth 127.0.0.1:${2}001 --data 127.0.0.1:${2}020 --proto global_chat --pace 1 --wait ${GWAIT:-45} --user player2 --pass playpass2 > $O/$1-$N-g2.txt 2>&1 &
  (sleep 4; exec $P --auth 127.0.0.1:${2}001 --data 127.0.0.1:${2}020 --proto global_chat --pace 2 --wait 5 --user player1 --pass playpass1 $G1 > $O/$1-$N-g1.txt 2>&1) &
done; wait
pkill -f "unlight-server --service"
for k in c1 c2 g1 g2; do echo "== $k: ruby $(grep -c '^[a-z]' $O/ruby-$N-$k.txt) rust $(grep -c '^[a-z]' $O/rust-$N-$k.txt)"; diff <(grep -v "msg =\|hash_key =\|sc_keep_alive" $O/ruby-$N-$k.txt) <(grep -v "msg =\|hash_key =\|sc_keep_alive" $O/rust-$N-$k.txt) | head -20; done
a=""; for k in c1 c2 g1 g2; do a="$a $O/ruby-$N-$k.txt $O/rust-$N-$k.txt"; done; python3 /tmp/accept/raw-diff.py $a
