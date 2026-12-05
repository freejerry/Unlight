#!/bin/bash
# d24b.sh SNAPSHOT SEED PLAYERS SERVICES: run difffuzz, print players.state rows that are not 0 while the servers
# still run, then again after SIGTERM (stack.sh down)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $1 >/dev/null; done
python3 difffuzz.py --seed $2 --players $3 --steps 60 --services $4 --exclude cs_draw_lot,cs_clamps_click --out /tmp/fz/runs/d24b.jsonl > /tmp/fz/runs/d24b.txt 2>&1
sleep 3
q="select id,state from players where state<>0 order by id"
for p in "ruby /tmp/fz/ruby/server/data/game_dev2.db" "ruby2 /tmp/fz/ruby2/server/data/game_dev2.db" "rust /tmp/fz/rustdb/game.db"; do set -- $p; echo "running $1: $(sqlite3 $2 "$q" | tr '\n' ' ')"; done
for s in ruby ruby2 rust; do ./stack.sh down $s; done; sleep 3
for p in "ruby /tmp/fz/ruby/server/data/game_dev2.db" "ruby2 /tmp/fz/ruby2/server/data/game_dev2.db" "rust /tmp/fz/rustdb/game.db"; do set -- $p; echo "after TERM $1: $(sqlite3 $2 "$q" | tr '\n' ' ')"; done
# restart each stack from its own after-TERM database and show the states once Auth has started again
cp /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/d24_ruby_after.db; cp /tmp/fz/rustdb/game.db /tmp/fz/d24_rust_after.db
./stack.sh up ruby /tmp/fz/d24_ruby_after.db >/dev/null; ./stack.sh up rust /tmp/fz/d24_rust_after.db >/dev/null; sleep 3
echo "after restart ruby: $(sqlite3 /tmp/fz/ruby/server/data/game_dev2.db "$q" | tr '\n' ' ')"
echo "after restart rust: $(sqlite3 /tmp/fz/rustdb/game.db "$q" | tr '\n' ' ')"
./stack.sh down ruby; ./stack.sh down rust
