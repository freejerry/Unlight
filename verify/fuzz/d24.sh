#!/bin/bash
# d24.sh SNAPSHOT USER SERVICE: a player logged in to SERVICE (and authenticated) when the servers get SIGTERM
# (stack.sh down = pkill, i.e. TERM). Prints the player's row on each stack afterwards.
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $1 >/dev/null; done
python3 d24.py $2 $3 20 &
sleep 12
for s in ruby ruby2 rust; do ./stack.sh down $s; done
sleep 3; wait
q="select id,name,state,logout_at from players where name='$2'"
echo "ruby : $(sqlite3 /tmp/fz/ruby/server/data/game_dev2.db "$q")"
echo "ruby2: $(sqlite3 /tmp/fz/ruby2/server/data/game_dev2.db "$q")"
echo "rust : $(sqlite3 /tmp/fz/rustdb/game.db "$q")"
grep -h "trap context" /tmp/fz/logs/ruby-*.out | sort | uniq -c
