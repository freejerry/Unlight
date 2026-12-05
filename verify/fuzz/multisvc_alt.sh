#!/bin/bash
# multisvc_alt.sh NAME SNAPSHOT PLAYERS STEPS SEED SERVICES [FOCUS]: one avatar on several services at once
# (multisvc.py) on the alt stacks, then the three databases are compared (dbdiff.py)
export FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
snap=$out/snap.db; cp $2 $snap; sqlite3 $snap "update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where name like 'fz%'"  # no random login bonus
for s in ruby3 ruby4 rust2; do ./stack.sh up $s $snap >/dev/null; done
python3 multisvc.py --players $3 --steps $4 --seed $5 --services $6 --focus "${7:-}" --out $out/run.jsonl > $out/progress.txt 2>&1
sleep 5; for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
cp /tmp/fz/ruby3/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby4/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb2/game.db $out/rust.db
cat $out/progress.txt
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt; tail -15 $out/dbdiff.txt
