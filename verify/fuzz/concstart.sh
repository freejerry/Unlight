#!/bin/bash
# concstart.sh SNAP TAG [SERVICES]: start several services at once on one database (original: stage ruby5, memcached
# 11217, ports 19000+o; Rust: /tmp/fz/rustdb5, memcached 11218, ports 19100+o), wait until every port opens or
# every process ends (600 s at most), then summarize the CPU decks each side left
snap=$1 tag=$2 svcs=${3:-game raid quest watch}
RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new25_target/release/unlight-server}
declare -A F=([quest]=5:quest.rb [game]=8:game.rb [raid]=10:raid.rb [watch]=9:watch.rb)
out=/tmp/fz/runs/cs_$tag; rm -rf $out; mkdir -p $out
export BUNDLE_GEMFILE=/tmp/fz/gems/Gemfile
summ() { sqlite3 $1 "select 'monster decks', ifnull(avatar_id,'NULL'), count(*), count(distinct name) from chara_card_decks where name like 'Monster:%' group by avatar_id; select 'card_inv',count(*) from card_inventories; select 'slot_inv',count(*) from chara_card_slot_inventories; select 'players',count(*),group_concat(case when role=4 then id end) from players; select 'avatars',count(*) from avatars"; }
run() { side=$1; pids=""; ports=""
  if [ $side = ruby ]; then cp $snap /tmp/fz/ruby5/server/data/game_dev2.db; printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 11217 >/dev/null; db=/tmp/fz/ruby5/server/data/game_dev2.db
  else mkdir -p /tmp/fz/rustdb5; cp $snap /tmp/fz/rustdb5/game.db; printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 11218 >/dev/null; db=/tmp/fz/rustdb5/game.db; fi
  for s in $svcs; do IFS=: read o f <<<"${F[$s]}"
    if [ $side = ruby ]; then p=$((19000+o)); (cd /tmp/fz/ruby5/server/bin; exec bundle exec ruby -rbundler/setup -roptparse -r/tmp/fz/blank.rb -r/tmp/fz/seedduel.rb /tmp/fz/ruby5/server/src/$f -p $p) > $out/$side-$s.log 2>&1 &
    else p=$((19100+o)); UNLIGHT_MEMCACHE=localhost:11218 UNLIGHT_CONSTDATA_ENCRYPTKEY=fuzzconstkey0123 UNLIGHT_IMAGEFILE_HASHKEY=fuzzimagehash456 $RSBIN --service $s --db $db -p $p > $out/$side-$s.log 2>&1 & fi
    pids="$pids $!"; ports="$ports $s:$p:$!"
  done
  t0=$(date +%s)
  while [ $(( $(date +%s) - t0 )) -lt 600 ]; do
    pending=0; for e in $ports; do IFS=: read s p pid <<<"$e"; (echo > /dev/tcp/127.0.0.1/$p) 2>/dev/null || { kill -0 $pid 2>/dev/null && pending=1; }; done
    [ $pending = 0 ] && break; sleep 1
  done
  st=""; for e in $ports; do IFS=: read s p pid <<<"$e"; if (echo > /dev/tcp/127.0.0.1/$p) 2>/dev/null; then st="$st $s=up"; elif kill -0 $pid 2>/dev/null; then st="$st $s=starting"; else st="$st $s=exited"; fi; done
  echo "$side after $(( $(date +%s) - t0 )) s:$st"
  kill -9 $pids 2>/dev/null; pkill -9 -f "ruby5/server/src/" ; sleep 1
  cp $db $out/$side.db; summ $out/$side.db | sed "s/^/  $side /"
}
run ruby; run rust
