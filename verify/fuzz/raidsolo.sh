#!/bin/bash
# raidsolo.sh NAME PLAYERS STEPS SEED DB: concurrent boss duels, each stack driven from its own view (raidsolo.py), then raidcheck.py
export FZ_GREEDY=1 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $5 >/dev/null; done
python3 raidsolo.py $2 $3 $4 $out/duel.streams.jsonl $5 > $out/progress.txt 2>&1
sleep 5; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
cat $out/progress.txt
python3 raidcheck.py $out
