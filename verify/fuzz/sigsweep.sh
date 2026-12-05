#!/bin/bash
# sigsweep.sh NAME SIGNAL SNAPSHOT USER SERVICE...: like termsweep.sh, but every server gets SIGNAL (INT, HUP, QUIT…)
# instead of TERM while USER is logged in to Auth and SERVICE; prints the player row, channels.state, the processes
# still alive after 4 s, and the database comparison
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 sig=$2 snap=$3 user=$4; shift 4
pat() { case $1 in ruby) echo "ruby .*/tmp/fz/ruby/server/src";; ruby2) echo "ruby .*/tmp/fz/ruby2/server/src";; rust) echo "unlight-server --service [a-z-]* --db /tmp/fz/rustdb/";; esac; }
for svc in "$@"; do
  out=/tmp/fz/runs/$name/$svc; rm -rf $out; mkdir -p $out
  for s in ruby ruby2 rust; do ./stack.sh down $s; done
  for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
  for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
  python3 d24.py $user $svc 20 > $out/login.txt 2>&1 &
  sleep 12
  for s in ruby rust ruby2; do pkill -$sig -f "$(pat $s)" & done; wait %2 %3 %4 2>/dev/null; sleep 4
  for s in ruby rust ruby2; do echo "$s alive: $(pgrep -fa "$(pat $s)" | grep -o -- '--service [a-z-]*\|src/[a-z_]*\.rb' | sed 's/--service //;s/src\///' | sort | paste -sd' ')"; done > $out/alive.txt
  # the player row before the cleanup below (servers that survived the signal get TERM there)
  for p in "ruby /tmp/fz/ruby/server/data/game_dev2.db" "rust /tmp/fz/rustdb/game.db" "ruby2 /tmp/fz/ruby2/server/data/game_dev2.db"; do set -- $p; echo "$1 before cleanup: $(sqlite3 $2 "select state||'|'||substr(logout_at,1,19) from players where name='$user'")"; done > $out/pre.txt
  for s in ruby ruby2 rust; do ./stack.sh down $s; pkill -9 -f "$(pat $s)"; done; sleep 1; wait
  cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
  for d in ruby rust ruby2; do echo "$d: $(sqlite3 $out/$d.db "select state||'|'||substr(logout_at,1,19) from players where name='$user'") ch $(sqlite3 $out/$d.db 'select state from channels')"; done > $out/rows.txt
  python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
  echo "== $sig $svc | $(paste -sd' ' $out/rows.txt) | $(tail -1 $out/dbdiff.txt)"; cat $out/alive.txt $out/pre.txt
done
