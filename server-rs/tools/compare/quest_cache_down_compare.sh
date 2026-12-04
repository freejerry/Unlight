#!/bin/bash
# Quest duel compare: qduel.sh SEED [extra probe args]
SEED=$1; shift
P=/home/user/Unlight/server-rs/target/release/unlight-probe
B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db
export UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
echo $SEED > /tmp/claude-0/qd/seed
sqlite3 $R ".restore /tmp/snapshot.db"; sqlite3 $R "update players set state=0; $QSQL"
cp /tmp/snapshot.db /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0; $QSQL"
for MP in $(pgrep -af "memcached .*-l 127.0.0.1" | grep -v -- "-p ${RUST_MC_PORT:-11411}" | grep -o -- "-p [0-9]*" | cut -c4-); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; done
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
($B --service auth --db /tmp/rust.db -p 14001 > /tmp/rust-auth.log 2>&1 &)
(UNLIGHT_DUEL_SEED=$SEED $B --service quest --db /tmp/rust.db -p 14005 > /tmp/rust-quest.log 2>&1 &)
for i in $(seq 1 100); do grep -q 'QuestServer: Start' /tmp/rust-quest.log 2>/dev/null && break; sleep 0.2; done
S="--send cs_quest_confirm=1;1 --send cs_quest_start=1;1 --send cs_quest_next_land=1;1;1"
$P --auth 127.0.0.1:13001 --data 127.0.0.1:13005 --quest --autoplay --wait ${WAIT:-25} --user player1 --pass playpass1 $S "$@" > /tmp/claude-0/qd/ruby-$SEED.txt 2>&1 &
$P --auth 127.0.0.1:14001 --data 127.0.0.1:14005 --quest --autoplay --wait ${WAIT:-25} --user player1 --pass playpass1 $S "$@" > /tmp/claude-0/qd/rust-$SEED.txt 2>&1 &
W1=$!; watch() { for _w in $(seq 1 3000); do grep -q "${MARK:-sc_duel_start_turn_phase}" $1 && break; sleep 0.1; done; sleep ${DELAY:-0}; pkill -9 -f "memcached .*-p $2 "; }; watch /tmp/claude-0/qd/ruby-$SEED.txt 36287 & watch /tmp/claude-0/qd/rust-$SEED.txt 11411 & wait
pkill -f "unlight-server --service"
echo "== seed $SEED: ruby $(grep -c '^[a-z]' /tmp/claude-0/qd/ruby-$SEED.txt) rust $(grep -c '^[a-z]' /tmp/claude-0/qd/rust-$SEED.txt) lines"
diff /tmp/claude-0/qd/ruby-$SEED.txt /tmp/claude-0/qd/rust-$SEED.txt | grep -iv remaintime | grep -v "msg =\|hash_key =" | head -${DL:-40}
for t in "avatar_quest_inventories:id,avatar_id,quest_id,status,progress,deck_index,hp0,hp1,hp2" "avatars:id,energy,gems,exp,level,quest_point" "chara_card_decks:id,status,exp,level" "card_inventories:id,chara_card_deck_id,chara_card_id" "item_inventories:id,avatar_id,avatar_item_id" "chara_card_slot_inventories:id,chara_card_deck_id,kind,card_id" "achievement_inventories:id,avatar_id,achievement_id,state,progress"; do
  tb=${t%%:*}; c=${t#*:}
  diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") >/dev/null && echo "$tb same" || { echo "$tb DIFF"; diff <(sqlite3 $R "select $c from $tb") <(sqlite3 /tmp/rust.db "select $c from $tb") | head; }
done
