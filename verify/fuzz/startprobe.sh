#!/bin/bash
# startprobe.sh SNAP SERVICE TAG [TERM_AFTER_SECONDS] [WAIT]: start one service alone on the original (stage ruby5,
# memcached 11217, port 19000+o) and on Rust (/tmp/fz/rustdb5, memcached 11218, port 19100+o) from SNAP; report when
# the port opens (or not within WAIT s, default 300), the exit status, the log tail and a summary of the database.
# With TERM_AFTER the process gets SIGTERM that many seconds after its launch.
snap=$1 svc=$2 tag=$3 term=${4:-} wait=${5:-300}
RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new23_target/release/unlight-server}
declare -A F=([quest]=5:quest.rb [game]=8:game.rb [raid]=10:raid.rb [match]=7:matching.rb [watch]=9:watch.rb [lobby]=2:lobby.rb [data]=3:data_lobby.rb [raid-data]=12:raid_data.rb)
IFS=: read o f <<<"${F[$svc]}"
out=/tmp/fz/runs/sp_$tag; rm -rf $out; mkdir -p $out
export BUNDLE_GEMFILE=/tmp/fz/gems/Gemfile
summ() { sqlite3 $1 "select 'players',count(*),max(id) from players; select 'cpu players',group_concat(id||':'||name) from players where role=4; select 'avatars',count(*),max(id) from avatars; select 'decks',count(*),max(id) from chara_card_decks; select 'decks null avatar',count(*) from chara_card_decks where avatar_id is null; select 'monster decks by avatar',group_concat(a||'='||n) from (select ifnull(avatar_id,'NULL') a,count(*) n from chara_card_decks where name like 'Monster:%' group by avatar_id); select 'card_inv',count(*),max(id) from card_inventories; select 'slot_inv',count(*),max(id) from chara_card_slot_inventories;"; }
run() { side=$1
  if [ $side = ruby ]; then
    cp $snap /tmp/fz/ruby5/server/data/game_dev2.db; printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 11217 >/dev/null
    port=$((19000+o)); db=/tmp/fz/ruby5/server/data/game_dev2.db
    cd /tmp/fz/ruby5/server/bin; bundle exec ruby -rbundler/setup -roptparse -r/tmp/fz/blank.rb -r/tmp/fz/seedduel.rb /tmp/fz/ruby5/server/src/$f -p $port > $out/$side.log 2>&1 &
  else
    mkdir -p /tmp/fz/rustdb5; cp $snap /tmp/fz/rustdb5/game.db; printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 11218 >/dev/null
    port=$((19100+o)); db=/tmp/fz/rustdb5/game.db
    UNLIGHT_MEMCACHE=localhost:11218 UNLIGHT_CONSTDATA_ENCRYPTKEY=fuzzconstkey0123 UNLIGHT_IMAGEFILE_HASHKEY=fuzzimagehash456 $RSBIN --service $svc --db $db -p $port > $out/$side.log 2>&1 &
  fi
  pid=$!; t0=$(date +%s.%N); opened=no; termed=no
  while kill -0 $pid 2>/dev/null; do
    now=$(date +%s.%N)
    if [ $opened = no ] && (echo > /dev/tcp/127.0.0.1/$port) 2>/dev/null; then opened=$(printf %.1f $(echo "$now-$t0" | bc)); fi
    if [ -n "$term" ] && [ $termed = no ] && [ $(echo "$now-$t0 >= $term" | bc) = 1 ]; then kill -TERM $pid; termed=yes; fi
    [ $(echo "$now-$t0 >= $wait" | bc) = 1 ] && break
    [ $opened != no ] && [ -z "$term" ] && { sleep 3; break; }
    sleep 0.1
  done
  if kill -0 $pid 2>/dev/null; then alive=yes; kill -9 $pid 2>/dev/null; pkill -9 -f "ruby5/server/src/$f" ; else wait $pid; alive="exited $?"; fi
  sleep 0.5
  echo "$side: port opened after: $opened s | at end: $alive | term sent: $termed"
  cp $db $out/$side.db; summ $out/$side.db | sed "s/^/  $side /"
}
run ruby; run rust
echo "  ruby log tail:"; grep -v "warning\|wget" $out/ruby.log | tail -4 | cut -c1-200 | sed 's/^/    /'
echo "  rust log tail:"; tail -4 $out/rust.log | cut -c1-200 | sed 's/^/    /'
