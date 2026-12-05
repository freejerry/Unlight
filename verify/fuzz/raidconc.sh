#!/bin/bash
# raidconc.sh NAME PLAYERS STEPS SEED: concurrent boss duels on one shared profound (main stacks), then per-stack
# damage totals from the streams and from the databases
export FZ_DUEL_SEED=12345 FZ_GREEDY=1 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
[ -n "${RC_NOSEED:-}" ] && unset FZ_DUEL_SEED
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s ${RC_DB:-/tmp/fz/raid_shared.db} >/dev/null; done
python3 raidconc.py $2 $3 $4 $out/duel.jsonl > $out/progress.txt 2>&1
sleep 5; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
cat $out/progress.txt
python3 raidcheck.py $out
