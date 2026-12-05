#!/bin/bash
# questpick.sh NAME N: quest draw distribution by timer on ruby / rust / ruby2 (questpick.db, fz0050 on map 4)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/questpick.db >/dev/null; done
python3 questpick.py 13000 fz0050 4 $2 $out/ruby.json & python3 questpick.py 14000 fz0050 4 $2 $out/rust.json & python3 questpick.py 15000 fz0050 4 $2 $out/ruby2.json & wait
sleep 2; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 questpickcmp.py $out
