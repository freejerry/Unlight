#!/bin/bash
# termrun.sh NAME MODE(quest|raid|pvp) SNAPSHOT SEED ID...: for each player (quest/raid) or pair start (pvp), fresh
# stacks, a seeded lockstep duel, and at a random step every server of all three stacks gets SIGTERM (FZ_DROP=term,
# termall.sh). Then the after-TERM databases are compared (dbdiff.py) and the processes still alive are listed.
export FZ_DUEL_SEED=12345 FZ_GREEDY=1 FZ_CARD_DB=$3 FZ_DROP=term FZ_DROP_MAX=${FZ_DROP_MAX:-40} FZ_QUIET=${FZ_QUIET:-2.5}
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 mode=$2 snap=$3 seed=$4; shift 4
for id in "$@"; do
  out=/tmp/fz/runs/$name/$id; rm -rf $out; mkdir -p $out
  for s in ruby ruby2 rust; do ./stack.sh down $s; done
  for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
  for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
  export TERM_OUT=$out/alive.txt
  if [ $mode = pvp ]; then python3 pvpfuzz.py --pairs $id-$((id+1)) --steps 120 --rule 1 --seed $seed ${FZ_WATCH:+--watch} --out $out/duel.jsonl > $out/progress.txt 2>&1
  else python3 duelfuzz.py --mode $mode --db $snap --players $id-$id --steps 120 --seed $seed --out $out/duel.jsonl > $out/progress.txt 2>&1; fi
  sleep 2; for s in ruby ruby2 rust; do ./stack.sh down $s; done
  cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
  grep -h "trap context\|ShutDown" /tmp/fz/logs/ruby-*.out /tmp/fz/ruby/server/bin/pids/*.log 2>/dev/null | sed 's/^.*\] //' | sort | uniq -c > $out/trap.txt
  python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
  for d in ruby rust ruby2; do echo "players $d: $(sqlite3 $out/$d.db "select id||'|'||state||'|'||substr(logout_at,1,16) from players where state<>0 or logout_at>'2026-12-04' order by id" | paste -sd' ')"; done > $out/players.txt
  echo "== $id: $(tail -1 $out/progress.txt) | $(tail -1 $out/dbdiff.txt)"; cat $out/alive.txt $out/players.txt
done
