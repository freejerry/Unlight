#!/bin/bash
# cpuq.sh NAME ROOM FIRST N STEPS SEED: CPU quick match on the main stacks (cpuq.db), then the DB diff
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new37_target/release/unlight-server} FZ_CH_RULE=4 FZ_CH_CPU=1 FZ_CH_CPU_COND="0~0:$2"
export FZ_DUEL_SEED=${FZ_DUEL_SEED:-4242} FZ_GREEDY=1 FZ_LOGIC=1 FZ_CARD_DB=/tmp/fz/cpuq.db FZ_NEGO_KEEP_RNG=1 FZ_WAIT_FOE=1
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/cpuq.db >/dev/null; done
cp -f "${CPQ_REPLAY:-/dev/null}" /tmp/fz/cpq_rep.jsonl 2>/dev/null; [ -n "$CPQ_REPLAY" ] && export CPQ_REPLAY=/tmp/fz/cpq_rep.jsonl
python3 cpuq.py $3 $4 $5 $6 $out/cpuq.jsonl > $out/progress.txt 2>&1
sleep 2; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
cp /tmp/fz/logs/rust-game.out /tmp/fz/logs/rust-match.out /tmp/fz/logs/ruby-game.out $out/ 2>/dev/null
cat $out/progress.txt
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt; tail -15 $out/dbdiff.txt
