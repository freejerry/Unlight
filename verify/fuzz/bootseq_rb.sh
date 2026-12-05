#!/bin/bash
# bootseq_rb.sh [empty]: original services started one at a time on a missing (or, with "empty", 0-byte) database
cd /tmp/fz/work; ./stack.sh down ruby; RSTAGE=/tmp/fz/ruby/server
rm -f $RSTAGE/data/game_dev2.db $RSTAGE/bin/pids/*.log; [ "${1:-}" = empty ] && : > $RSTAGE/data/game_dev2.db
export BUNDLE_GEMFILE=/tmp/fz/gems/Gemfile
cd $RSTAGE/bin
for s in auth:1:authentication.rb lobby:2:lobby.rb data:3:data_lobby.rb quest:5:quest.rb chat:6:chat.rb match:7:matching.rb game:8:game.rb watch:9:watch.rb raid:10:raid.rb raid-chat:11:raid_chat.rb raid-data:12:raid_data.rb raid-rank:13:raid_rank.rb global-chat:20:global_chat.rb; do IFS=: read n o f <<< "$s"
  nohup bundle exec ruby -rbundler/setup -roptparse -r/tmp/fz/blank.rb -r/tmp/fz/seedduel.rb $RSTAGE/src/$f -p $((13000+o)) > /tmp/fz/logs/ruby-$n.out 2>&1 &
  ok=no; for i in $(seq 80); do (echo > /dev/tcp/127.0.0.1/$((13000+o))) 2>/dev/null && { ok=yes; break; }; sleep 0.25; done
  echo "$n $ok $(grep -v 'warning\|DEPRECATION\|^\s*from\|schema.rb\|base.rb' /tmp/fz/logs/ruby-$n.out | grep -m1 -i 'error' | cut -c1-150)"
done
ls -la $RSTAGE/data/game_dev2.db
sqlite3 $RSTAGE/data/game_dev2.db "select id,name,role from players; select count(*) from cpu_card_datas; select count(*) from avatars"
cd /tmp/fz/work; ./stack.sh down ruby
