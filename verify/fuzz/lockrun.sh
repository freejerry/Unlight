#!/bin/bash
# lockrun.sh NAME SNAP DELAY HOLD [difffuzz args...]: fresh stacks; another process holds an exclusive lock on all three
# databases for HOLD s starting DELAY s into the difffuzz run (Ruby Sequel busy_timeout 5 s, compare the Rust side)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 snap=$2 delay=$3 hold=$4; shift 4; out=/tmp/fz/runs/$name; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
python3 dblock.py $delay $hold /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/ruby2/server/data/game_dev2.db /tmp/fz/rustdb/game.db > $out/lock.txt 2>&1 &
python3 difffuzz.py --out $out/steps.jsonl "$@" > $out/progress.txt 2>&1
wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
cat $out/lock.txt; tail -1 $out/progress.txt; tail -12 $out/dbdiff.txt
