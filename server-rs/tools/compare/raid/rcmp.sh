#!/bin/bash
# Raid family compare: rcmp.sh NAME SEED "tag|proto|user|probe args" ...
# proto: lobby raid raid_data raid_rank raid_chat data. Steps run in order; each step runs on Ruby and Rust at the same time.
# A step tagged with a trailing & runs in the background next to the following step.
N=$1; SEED=$2; shift 2
P=/home/user/Unlight/server-rs/target/release/unlight-probe
B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db
O=/tmp/claude-0/qd/r
mkdir -p $O; rm -f $O/*-$N-*.txt
echo $SEED > /tmp/claude-0/qd/seed
export UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
SNAP=${SNAP:-/tmp/snapshot-m.db}
sqlite3 -cmd ".timeout 10000" $R ".restore $SNAP"; sqlite3 -cmd ".timeout 10000" $R "update players set state=0; $QSQL"
cp $SNAP /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0; $QSQL"
for MP in $(pgrep -af "memcached .*-l 127.0.0.1" | grep -v -- "-p ${RUST_MC_PORT:-11411}" | grep -o -- "-p [0-9]*" | cut -c4-); do python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; done
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
for sp in auth:14001 lobby:14002 data:14003 raid:14050 raid-rank:14070 raid-chat:14090 raid-data:14100; do
  s=${sp%%:*}; p=${sp#*:}
  (UNLIGHT_DUEL_SEED=$SEED $B --service $s --db /tmp/rust.db -p $p > /tmp/rust-$s.log 2>&1 &)
done
for i in $(seq 1 50); do grep -q 'Start' /tmp/rust-raid.log 2>/dev/null && grep -q 'Start' /tmp/rust-raid-data.log 2>/dev/null && grep -q Start /tmp/rust-lobby.log 2>/dev/null && break; sleep 0.2; done
port() { case $1 in lobby) echo 002;; data) echo 003;; raid) echo 050;; raid_rank) echo 070;; raid_chat) echo 090;; raid_data) echo 100;; esac; }
for step in "$@"; do
  IFS='|' read -r tag proto user args <<< "$step"
  bg=0; [[ $tag == *"&" ]] && { bg=1; tag=${tag%&}; }
  if [ "$proto" = sql ]; then
    # "sql|sql|DELAY|statements": run on both databases after DELAY seconds
    sleep $user
    sqlite3 -cmd ".timeout 10000" $R "$args" & sqlite3 -cmd ".timeout 10000" /tmp/rust.db "$args"
    continue
  fi
  pw=playpass${user#player}
  pf="--proto $proto"; [ $proto = lobby ] && pf="--lobby"; [ $proto = data ] && pf=""
  for side in ruby:13 rust:14; do
    sd=${side%%:*}; pre=${side#*:}
    eval "$P --auth 127.0.0.1:${pre}001 --data 127.0.0.1:${pre}$(port $proto) $pf --user $user --pass $pw $args" > $O/$sd-$N-$tag.txt 2>&1 &
  done
  [ $bg = 1 ] && sleep ${BGDELAY:-1} || wait
done
wait
pkill -f "unlight-server --service"
norm() { grep -v "^# \|msg =\|hash_key =\|sc_keep_alive" $1; }
for f in $O/ruby-$N-*.txt; do
  t=$(basename $f .txt); t=${t#ruby-$N-}
  echo "== $N $t: ruby $(grep -c '^[a-z]' $f) rust $(grep -c '^[a-z]' $O/rust-$N-$t.txt) lines"
  diff <(norm $f) <(norm $O/rust-$N-$t.txt) | head -${DL:-40}
done
for t in "profounds:id,data_id,state,map_id,pos_idx,copy_type,set_defeat_reward,found_avatar_id,defeat_avatar_id,server_type" "profound_inventories:id,avatar_id,profound_id,deck_idx,chara_card_dmg_1,chara_card_dmg_2,chara_card_dmg_3,damage_count,score,state,found,defeat,reward_state,btl_count" "profound_logs:id,profound_id,avatar_id,avatar_name,chara_no,damage,boss_name,atk_charactor" "profound_comments:id,profound_id,avatar_id,name,comment" "avatars:id,energy,gems,exp,level,point,win,lose,draw" "chara_card_decks:id,exp,level,status" "item_inventories:id,avatar_id,avatar_item_id,state" "avatar_notices:id,avatar_id,body" "achievement_inventories:id,avatar_id,achievement_id,state,progress" "card_inventories:id,chara_card_deck_id,chara_card_id" "chara_card_slot_inventories:id,chara_card_deck_id,kind,card_id" "part_inventories:id,avatar_id,avatar_part_id"; do
  tb=${t%%:*}; c=${t#*:}
  a=$(sqlite3 $R "select $c from $tb" 2>&1); b=$(sqlite3 /tmp/rust.db "select $c from $tb" 2>&1)
  [ "$a" == "$b" ] && echo "$tb same ($(echo "$a" | grep -c .))" || { echo "$tb DIFF"; diff <(echo "$a") <(echo "$b") | head -${TL:-10}; }
done
