#!/bin/bash
# bonusdist.sh NAME N: login bonus distribution on ruby / rust / ruby2 (rich.db, fz0050-0052), then bonuscmp.py
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/rich.db >/dev/null; done
python3 bonusdist.py 13000 /tmp/fz/ruby/server/data/game_dev2.db fz0050 $2 $out/ruby.jsonl &
python3 bonusdist.py 14000 /tmp/fz/rustdb/game.db fz0050 $2 $out/rust.jsonl &
python3 bonusdist.py 15000 /tmp/fz/ruby2/server/data/game_dev2.db fz0050 $2 $out/ruby2.jsonl &
wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
python3 bonuscmp.py $out
