#!/bin/bash
# mcdown.sh NAME SNAPSHOT [difffuzz args...]: fresh stacks, then the memcached of each main stack (11211 ruby,
# 11212 ruby2, 11215 rust) is stopped and difffuzz runs without a cache server; memcached is started again afterwards
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 snap=$2; shift 2; out=/tmp/fz/runs/$name; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
for p in 11211 11212 11215; do pkill -f "memcached .*-p $p( |$)"; done; sleep 1
pgrep -fa memcached > $out/memcached_left.txt
python3 difffuzz.py --out $out/steps.jsonl "$@" > $out/progress.txt 2>&1
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212 11215; do memcached -u root -p $p -d; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
tail -1 $out/progress.txt; tail -12 $out/dbdiff.txt
