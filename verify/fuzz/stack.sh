#!/bin/bash
# stack.sh up|down ruby|rust SNAPSHOT_DB
# Ruby: ports 13001 auth, 13002 lobby, 13003 data, 13005 quest, 13020 global chat (stage /tmp/fz/ruby/server)
# Rust: ports 14001.. same layout, db /tmp/fz/rustdb/game.db
# ruby2: second original stack (stage /tmp/fz/ruby2/server, memcached 11212) on 15001.., used to tell nondeterminism apart
set -u
act=$1; side=$2; snap=${3:-}
RSTAGE=/tmp/fz/ruby/server
RSBIN=/tmp/fz/rs/server-rs/target/release/unlight-server
SVCS="auth:1:authentication.rb lobby:2:lobby.rb data:3:data_lobby.rb quest:5:quest.rb global-chat:20:global_chat.rb"
export BUNDLE_GEMFILE=/tmp/fz/gems/Gemfile
if [ "$side" = ruby2 ]; then RSTAGE=/tmp/fz/ruby2/server; RBASE=15000; else RBASE=13000; fi
if [ "$act" = down ]; then
  if [ "$side" != rust ]; then pkill -f "ruby .*$RSTAGE/src" ; else pkill -f "$RSBIN"; fi
  sleep 0.5; exit 0
fi
if [ "$side" != rust ]; then
  cp "$snap" $RSTAGE/data/game_dev2.db
  rm -f $RSTAGE/bin/pids/*.log $RSTAGE/data/*_mysqldb.log*
  cd $RSTAGE/bin
  for s in $SVCS; do IFS=: read n o f <<<"$s"
    nohup bundle exec ruby -rbundler/setup -roptparse -r/tmp/fz/blank.rb $RSTAGE/src/$f -p $((RBASE+o)) > /tmp/fz/logs/$side-$n.out 2>&1 &
  done
  base=$RBASE
else
  mkdir -p /tmp/fz/rustdb; cp "$snap" /tmp/fz/rustdb/game.db
  for s in $SVCS; do IFS=: read n o f <<<"$s"
    UNLIGHT_CONSTDATA_ENCRYPTKEY=fuzzconstkey0123 UNLIGHT_IMAGEFILE_HASHKEY=fuzzimagehash456 \
      nohup $RSBIN --service $n --db /tmp/fz/rustdb/game.db -p $((14000+o)) > /tmp/fz/logs/rust-$n.out 2>&1 &
  done
  base=14000
fi
for s in $SVCS; do IFS=: read n o f <<<"$s"
  for i in $(seq 1 120); do (echo > /dev/tcp/127.0.0.1/$((base+o))) 2>/dev/null && break; sleep 0.25; done
done
echo up $side
