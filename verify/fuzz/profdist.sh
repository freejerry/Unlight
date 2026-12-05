#!/bin/bash
# profdist.sh NAME N: vortex discovery by item on ruby, rust and ruby2 (prof.db: fz0046 / avatar 48 holds 3000 α型渦探知機 II
# ), then profcmp.py compares the distributions
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; n=$2; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/prof.db >/dev/null; done
python3 profdist.py 13000 /tmp/fz/ruby/server/data/game_dev2.db fz0046 48 $n $out/ruby.jsonl &
python3 profdist.py 14000 /tmp/fz/rustdb/game.db fz0046 48 $n $out/rust.jsonl &
python3 profdist.py 15000 /tmp/fz/ruby2/server/data/game_dev2.db fz0046 48 $n $out/ruby2.jsonl &
wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
python3 profcmp.py $out
