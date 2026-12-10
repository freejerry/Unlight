#!/bin/bash
# stack.sh up|down ruby|rust SNAPSHOT_DB
# Ruby: ports 13001 auth, 13002 lobby, 13003 data, 13005 quest, 13020 global chat (stage /tmp/fz/ruby/server)
# Rust: ports 14001.. same layout, db /tmp/fz/rustdb/game.db
# ruby2: second original stack (stage /tmp/fz/ruby2/server, memcached 11212) on 15001.., used to tell nondeterminism apart
set -u
act=$1; side=$2; snap=${3:-}
RSTAGE=/tmp/fz/ruby/server
RSBIN=${FZ_RSBIN:-/tmp/fz/rs/server-rs/target/release/unlight-server}
SVCS="auth:1:authentication.rb lobby:2:lobby.rb data:3:data_lobby.rb quest:5:quest.rb chat:6:chat.rb match:7:matching.rb game:8:game.rb watch:9:watch.rb raid:10:raid.rb raid-chat:11:raid_chat.rb raid-data:12:raid_data.rb raid-rank:13:raid_rank.rb global-chat:20:global_chat.rb"
# per-stack channel row so Match finds its server_channel (host 0.0.0.0, port = match port)
chan_one() { sqlite3 "$1" "delete from channels; insert into channels(id,name,\"order\",rule,max,host_name,host,port,chat_host,chat_port,duel_host,duel_port,watch_host,watch_port,state,caption,count,penalty_type,watch_mode,cost_limit_min,cost_limit_max,cpu_matching_type,cpu_matching_condition,server_type) values(1,'fz',0,${FZ_CH_RULE:-0},2000,'localhost','$3',$(($2+7)),'localhost',$(($2+6)),'localhost',$(($2+8)),'localhost',$(($2+9)),1,'',0,0,${FZ_CH_WATCH:-1},0,0,${FZ_CH_CPU:-0},'${FZ_CH_CPU_COND:-}',0)"; }
# FZ_CH_MODE: none = no channel row at all, dup = a second row (id 2) with the same host and port, wrong = the row's
# port is not this stack's Match port
chan() { case "${FZ_CH_MODE:-}" in
  none) sqlite3 "$1" "delete from channels" ;;
  dup) chan_one "$@"; sqlite3 "$1" "insert into channels(id,name,\"order\",rule,max,host_name,host,port,chat_host,chat_port,duel_host,duel_port,watch_host,watch_port,state,caption,count,penalty_type,watch_mode,cost_limit_min,cost_limit_max,cpu_matching_type,cpu_matching_condition,server_type) select 2,'fz2',1,rule,max,host_name,host,port,chat_host,chat_port,duel_host,duel_port,watch_host,watch_port,state,caption,count,penalty_type,watch_mode,cost_limit_min,cost_limit_max,cpu_matching_type,cpu_matching_condition,server_type from channels where id=1" ;;
  wrong) chan_one "$@"; sqlite3 "$1" "update channels set port=port+100" ;;
  *) chan_one "$@" ;;
esac; }
export BUNDLE_GEMFILE=/tmp/fz/gems/Gemfile
if [ "$side" = ruby2 ]; then RSTAGE=/tmp/fz/ruby2/server; RBASE=15000; elif [ "$side" = ruby3 ]; then RSTAGE=/tmp/fz/ruby3/server; RBASE=16000; elif [ "$side" = ruby4 ]; then RSTAGE=/tmp/fz/ruby4/server; RBASE=18000; else RBASE=13000; fi
# rust2: a second Rust stack on 17001.. with /tmp/fz/rustdb2 (for replays while a run uses the main stacks)
RSDIR=/tmp/fz/rustdb; RSBASE=14000; RSMC=${FZ_RSMC:-11215}; if [ "$side" = rust2 ]; then RSDIR=/tmp/fz/rustdb2; RSBASE=17000; RSMC=${FZ_RSMC:-11216}; fi
if [ "$act" = down ]; then
  if [ "${side#rust}" = "$side" ]; then pkill ${FZ_SIG:+-$FZ_SIG} -f "ruby .*$RSTAGE/src" ; else pkill ${FZ_SIG:+-$FZ_SIG} -f "^[^ ]*unlight-server --service [a-z-]* --db $RSDIR/"; fi
  sleep 0.5; exit 0
fi
# FZ_FAKETIME=FILE: servers run under libfaketime with a shared offset file (+SECONDS), so a test can move every
# server's clock at once (monotonic clocks are left alone)
FTENV=""; [ -n "${FZ_FAKETIME:-}" ] && FTENV="LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1 FAKETIME_TIMESTAMP_FILE=$FZ_FAKETIME FAKETIME_CACHE_DURATION=1 FAKETIME_DONT_FAKE_MONOTONIC=1"
if [ "${side#rust}" = "$side" ]; then
  # FZ_KEEP_DB=1: restart on the database (and memcached contents) the stack already has; otherwise start from the
  # snapshot with this stack's memcached flushed, like Rust's
  RMC=$(sed -n "s/^ *MEMCACHE_CONFIG = 'localhost:\([0-9]*\)'.*/\1/p" $RSTAGE/src/db_config.rb)
  [ -n "${FZ_KEEP_DB:-}" ] || { cp "$snap" $RSTAGE/data/game_dev2.db; chan $RSTAGE/data/game_dev2.db $RBASE localhost; [ -z "${FZ_NO_MC:-}" ] && printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $RMC >/dev/null; }
  rm -f $RSTAGE/bin/pids/*.log $RSTAGE/data/*_mysqldb.log*
  cd $RSTAGE/bin
  for s in $SVCS; do IFS=: read n o f <<<"$s"
    # FZ_KERNEL_SRAND_ONLY=SERVICE: the per-command srand only in that service (Match quick-match stage) so duels keep their seed
    KSU=""; [ -n "${FZ_KERNEL_SRAND_ONLY:-}" ] && [ "$n" != "$FZ_KERNEL_SRAND_ONLY" ] && KSU="-u FZ_KERNEL_SRAND"
    env $KSU $FTENV nohup bundle exec ruby -rbundler/setup -roptparse -r/tmp/fz/blank.rb -r/tmp/fz/seedduel.rb $RSTAGE/src/$f -p $((RBASE+o)) > /tmp/fz/logs/$side-$n.out 2>&1 &
  done
  base=$RBASE
else
  # FZ_NO_MC=1: leave Rust's memcached as it is (bootmc.sh starts the stack without one)
  if [ -z "${FZ_NO_MC:-}" ]; then pgrep -f "memcached .*-p $RSMC " >/dev/null || memcached -u root -p $RSMC -d; [ -n "${FZ_KEEP_DB:-}" ] || printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $RSMC >/dev/null; fi
  mkdir -p $RSDIR; [ -n "${FZ_KEEP_DB:-}" ] || { cp "$snap" $RSDIR/game.db; chan $RSDIR/game.db $RSBASE ${FZ_RS_CH_HOST:-0.0.0.0}; }
  for s in $SVCS; do IFS=: read n o f <<<"$s"
    KS="${FZ_KERNEL_SRAND:-}"; [ -n "${FZ_KERNEL_SRAND_ONLY:-}" ] && [ "$n" != "$FZ_KERNEL_SRAND_ONLY" ] && KS=""
    env $FTENV ${FZ_DUEL_SEED:+UNLIGHT_DUEL_SEED=$FZ_DUEL_SEED UNLIGHT_WATCH_SEED=$FZ_DUEL_SEED} ${KS:+UNLIGHT_KERNEL_SRAND=$KS} UNLIGHT_MEMCACHE=localhost:$RSMC UNLIGHT_CONSTDATA_ENCRYPTKEY=fuzzconstkey0123 UNLIGHT_IMAGEFILE_HASHKEY=fuzzimagehash456 \
      nohup $RSBIN --service $n --db $RSDIR/game.db -p $((RSBASE+o)) > /tmp/fz/logs/$side-$n.out 2>&1 &
  done
  base=$RSBASE
fi
for s in $SVCS; do IFS=: read n o f <<<"$s"
  for i in $(seq 1 120); do (echo > /dev/tcp/127.0.0.1/$((base+o))) 2>/dev/null && break; sleep 0.25; done
done
echo up $side
