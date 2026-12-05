#!/bin/bash
# combdist.sh NAME N: weapon synthesis distributions on ruby, rust and ruby2 (prof.db, fz0047), then combcmp.py
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; n=$2; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s ${FZ_COMB_DB:-/tmp/fz/prof.db} >/dev/null; done
python3 combdist.py 13000 fz0047 $n $out/ruby.jsonl &
python3 combdist.py 14000 fz0047 $n $out/rust.jsonl &
python3 combdist.py 15000 fz0047 $n $out/ruby2.jsonl &
wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
python3 combcmp.py $out
