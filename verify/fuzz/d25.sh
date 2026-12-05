#!/bin/bash
# d25.sh SNAPSHOT: Match servers get SIGTERM; prints channels.state on each stack afterwards (0 DSS_OK, 1 DSS_DOWN)
# and the Ruby Match log lines about the trap
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s ${1:-/tmp/fz/seed4.db} >/dev/null; done
sleep 3
q="select id,port,state from channels"
for p in "ruby /tmp/fz/ruby/server/data/game_dev2.db" "ruby2 /tmp/fz/ruby2/server/data/game_dev2.db" "rust /tmp/fz/rustdb/game.db"; do set -- $p; echo "running $1: $(sqlite3 $2 "$q")"; done
pkill -TERM -f "ruby .*/tmp/fz/ruby/server/src/matching.rb"; pkill -TERM -f "ruby .*/tmp/fz/ruby2/server/src/matching.rb"; pkill -TERM -f "unlight-server --service match --db /tmp/fz/rustdb/"
sleep 3
for p in "ruby /tmp/fz/ruby/server/data/game_dev2.db" "ruby2 /tmp/fz/ruby2/server/data/game_dev2.db" "rust /tmp/fz/rustdb/game.db"; do set -- $p; echo "after Match TERM $1: $(sqlite3 $2 "$q")"; done
grep -h "matching.rb\|channel.rb\|threaded.rb:282" /tmp/fz/logs/ruby-match.out | tail -4
for s in ruby ruby2 rust; do ./stack.sh down $s; done
