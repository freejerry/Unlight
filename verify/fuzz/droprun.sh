#!/bin/bash
# droprun.sh NAME SNAPSHOT PAIRS STEPS SEED [relogin]: 3vs3 PvP where one side's Game connection closes mid-duel
# (FZ_DROP), on the main stacks; then the three databases are compared (dbdiff.py)
export FZ_DUEL_SEED=12345 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server} FZ_DROP=${6:-1}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $2 >/dev/null; done
python3 pvpfuzz.py --pairs $3 --steps $4 --rule 1 --seed $5 ${FZ_WATCH:+--watch} --out $out/pvp.jsonl > $out/progress.txt 2>&1
sleep 5; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
cat $out/progress.txt
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt; tail -15 $out/dbdiff.txt
