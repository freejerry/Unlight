#!/bin/bash
# pvpwatch_alt.sh NAME SNAPSHOT PAIRS STEPS SEED: 3vs3 PvP with a watcher joining mid-duel (pvpfuzz --watch, no drop),
# alt stacks; FZ_RSMC=11213 makes Rust share ruby3's memcached
export FZ_BASES=16000,17000,18000 FZ_DUEL_SEED=12345 FZ_NEGO_KEEP_RNG=1 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s $2 >/dev/null; done
python3 pvpfuzz.py --pairs $3 --steps $4 --rule ${PW_RULE:-1} --seed $5 ${PW_NOWATCH:-"--watch"} --out $out/pvp.jsonl > $out/progress.txt 2>&1
sleep 5; for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
cp /tmp/fz/ruby3/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby4/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb2/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
echo "$1: $(grep -c . $out/progress.txt) lines, $(grep -ci diff $out/progress.txt) diff | $(tail -1 $out/dbdiff.txt)"
