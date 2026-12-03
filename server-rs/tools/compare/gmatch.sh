#!/bin/bash
# Game compare: gmatch.sh NAME SEED "p1 match sends" "p2 match sends" [p2 delay]
# p1/p2 log in to Match and Game; the room id of sc_match_join_ok goes to Game as cs_match_start.
N=$1; SEED=$2; S1=$3; S2=$4; DLY=${5:-1.5}
P=/home/user/Unlight/server-rs/target/release/unlight-probe
B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db
O=/tmp/claude-0/qd/g
mkdir -p $O
echo $SEED > /tmp/claude-0/qd/seed
export UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
sqlite3 -cmd ".timeout 10000" $R ".restore /tmp/snapshot-m.db"; sqlite3 -cmd ".timeout 10000" $R "update players set state=0; $QSQL"
cp /tmp/snapshot-m.db /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0; update channels set port=port+1000, duel_port=14004, chat_port=14010, watch_port=14080; $QSQL"
for MP in $(pgrep -af "memcached .*-l 127.0.0.1" | grep -v -- "-p ${RUST_MC_PORT:-11411}" | grep -o -- "-p [0-9]*" | cut -c4-); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; done
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
($B --service auth --db /tmp/rust.db -p 14001 > /tmp/rust-auth.log 2>&1 &)
($B --service match --db /tmp/rust.db -p 14016 > /tmp/rust-match.log 2>&1 &)
(UNLIGHT_DUEL_SEED=$SEED $B --service game --db /tmp/rust.db -p 14004 > /tmp/rust-game.log 2>&1 &)
for i in $(seq 1 50); do grep -q 'Start' /tmp/rust-match.log 2>/dev/null && grep -q 'GameServer Start' /tmp/rust-game.log && break; sleep 0.2; done
run() { # auth matchport gameport tag
  $P --auth 127.0.0.1:$1 --data 127.0.0.1:$2 --game 127.0.0.1:$3 --game-out $O/$4-$N-g1.txt --game-wait ${GW:-25} --autoplay --matching --pace ${PACE:-2} --wait ${W1:-6} --user player1 --pass playpass1 $S1 > $O/$4-$N-p1.txt 2>&1 &
  if [ -n "$S2" ]; then
    sleep $DLY
    $P --auth 127.0.0.1:$1 --data 127.0.0.1:$2 --game 127.0.0.1:$3 --game-out $O/$4-$N-g2.txt --game-wait ${GW:-25} --autoplay --matching --pace ${PACE:-2} --wait ${W2:-3} --user player2 --pass playpass2 $S2 > $O/$4-$N-p2.txt 2>&1 &
  fi
}
run 13001 13016 13004 ruby; run 14001 14016 14004 rust
wait
pkill -f "unlight-server --service"
norm() { sed -E 's/\b[0-9a-f]{11}\b/ROOM/g' $1 | grep -v "msg =\|hash_key =\|sc_keep_alive"; }
for p in p1 p2 g1 g2; do
  [ -f $O/ruby-$N-$p.txt ] || continue
  echo "== $N $p: ruby $(grep -c '^[a-z]' $O/ruby-$N-$p.txt) rust $(grep -c '^[a-z]' $O/rust-$N-$p.txt) lines"
  diff <(norm $O/ruby-$N-$p.txt) <(norm $O/rust-$N-$p.txt) | head -${DL:-40}
done
for t in "match_logs:id,channel_id,match_rule,match_stage,a_avatar_id,b_avatar_id,cpu_card_data_id,state,match_option,get_bp,lose_bp,winner_avatar_id,a_chara_card_id_0,b_chara_card_id_0,a_remain_hp_set,b_remain_hp_set,turn_num,warn" "players:id,penalty" "avatars:id,energy,free_duel_count,gems,exp,level,point,win,lose,draw" "chara_card_decks:id,exp,level" "card_inventories:id,chara_card_deck_id,chara_card_id" "item_inventories:id,avatar_id,avatar_item_id,state" "chara_card_slot_inventories:id,chara_card_deck_id,kind,card_id" "achievement_inventories:id,avatar_id,achievement_id,state,progress"; do
  tb=${t%%:*}; c=${t#*:}
  diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") >/dev/null && echo "$tb same" || { echo "$tb DIFF"; diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") | head; }
done
