#!/bin/bash
# friendrace.sh NAME FIRST PAIRS: fresh main stacks from seed4_nb.db (login_at now), friendrace.py, dbdiff of the databases
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
snap=$out/snap.db; cp /tmp/fz/seed4_nb.db $snap; sqlite3 $snap "update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where name like 'fz%'"
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
python3 friendrace.py $2 $3 > $out/progress.txt 2>&1
sleep 2; for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
tail -1 $out/progress.txt; tail -1 $out/dbdiff.txt
