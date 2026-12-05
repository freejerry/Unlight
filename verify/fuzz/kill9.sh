#!/bin/bash
# kill9.sh NAME SIG SNAP [difffuzz args]: fresh stacks, 20 players online in lobby/data/quest/match, every server
# killed with SIG while they are online, restarted on the same databases and memcached (FZ_KEEP_DB=1), then
# difffuzz and the database comparison
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 sig=$2 snap=$3; shift 3; out=/tmp/fz/runs/$name; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
python3 kill9.py 600 lobby data quest match > $out/kill9.txt 2>&1 &
kp=$!
for i in $(seq 1 400); do [ $(grep -c "logged in" $out/kill9.txt) = 3 ] && break; sleep 1; done
sleep 2
for s in ruby ruby2 rust; do FZ_SIG=$sig ./stack.sh down $s; done
sleep 2; kill $kp 2>/dev/null; wait $kp 2>/dev/null
for d in /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/rustdb/game.db /tmp/fz/ruby2/server/data/game_dev2.db; do echo "after kill $d: $(sqlite3 $d 'select id,state,count from channels' | tr '\n' ' ')"; done >> $out/kill9.txt
for s in ruby ruby2 rust; do FZ_KEEP_DB=1 ./stack.sh up $s $snap >/dev/null; done
sleep 2
python3 difffuzz.py --out $out/steps.jsonl "$@" > $out/progress.txt 2>&1
for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
cat $out/kill9.txt; grep -v "diffs=0" $out/progress.txt | tail -5; tail -6 $out/dbdiff.txt
