#!/bin/bash
# questdrop.sh NAME SNAPSHOT PLAYERS STEPS SEED MODE(quest|raid) [relogin]: CPU / boss duels (FZ_GREEDY) whose
# connection closes mid-duel (FZ_DROP); with relogin the player logs in again and starts the duel again. Main stacks;
# the three databases are compared afterwards
export FZ_DUEL_SEED=12345 FZ_GREEDY=1 FZ_CARD_DB=$2 FZ_DROP=${7:-1}
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $2 >/dev/null; done
python3 duelfuzz.py --mode $6 --db $2 --players $3 --steps $4 --seed $5 --out $out/duel.jsonl > $out/progress.txt 2>&1
sleep 5; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
cat $out/progress.txt
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt; tail -15 $out/dbdiff.txt
