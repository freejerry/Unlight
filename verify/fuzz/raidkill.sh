#!/bin/bash
# raidkill.sh NAME SNAPSHOT PLAYERS STEPS SEED: greedy raid boss duels (FZ_GREEDY) on the alt stacks
export FZ_DUEL_SEED=12345 FZ_BASES=16000,17000,18000 FZ_GREEDY=1
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s $2 >/dev/null; done
python3 duelfuzz.py --mode raid --db $2 --players $3 --steps $4 --seed $5 --out $out/duel.jsonl > $out/progress.txt 2>&1
cp /tmp/fz/ruby3/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby4/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb2/game.db $out/rust.db
cat $out/progress.txt
for d in ruby ruby2 rust; do echo "$d defeated: $(sqlite3 $out/$d.db 'select count(*) from profounds where state<>0')"; done
