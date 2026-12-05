#!/bin/bash
# chanrun.sh NAME MODE SNAP [difffuzz args...]: fresh stacks with FZ_CH_MODE=MODE (stack.sh: none, dup, wrong), then
# difffuzz, the database comparison, and the channels rows of each stack
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 mode=$2 snap=$3; shift 3; out=/tmp/fz/runs/$name; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do FZ_CH_MODE=$mode ./stack.sh up $s $snap >/dev/null; done
sleep 2
python3 difffuzz.py --out $out/steps.jsonl "$@" > $out/progress.txt 2>&1
for d in /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/rustdb/game.db /tmp/fz/ruby2/server/data/game_dev2.db; do echo "channels $d: $(sqlite3 $d 'select id,port,state,count from channels' | tr '\n' ' ')"; done > $out/channels.txt
for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
cat $out/channels.txt; grep -v "diffs=0" $out/progress.txt | tail -5; tail -6 $out/dbdiff.txt
