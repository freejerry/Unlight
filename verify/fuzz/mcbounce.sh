#!/bin/bash
# mcbounce.sh NAME SNAP MODE PERIOD [difffuzz args...]: fresh stacks; while difffuzz runs, every PERIOD s the memcached of
# ruby (11211), ruby2 (11212) and rust (11215) is restarted at once (MODE=restart) or emptied with flush_all (MODE=flush)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 snap=$2 mode=$3 period=$4; shift 4; out=/tmp/fz/runs/$name; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
( while true; do sleep $period
    if [ $mode = restart ]; then
      # the old process must be gone before the new one binds, or `memcached -d` exits quietly
      for p in 11211 11212 11215; do pkill -f "memcached .*-p $p( |$)" & done; wait
      while pgrep -f "memcached .*-p 1121[125]( |$)" >/dev/null; do sleep 0.02; done; sleep 0.3
      for p in 11211 11212 11215; do memcached -u root -p $p -d & done; wait
      for p in 11211 11212 11215; do for i in $(seq 50); do pgrep -f "memcached .*-p $p( |$)" >/dev/null && break; memcached -u root -p $p -d; sleep 0.05; done; done
    else
      for p in 11211 11212 11215; do (printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null) & done; wait
    fi
    echo "$mode $(date +%s.%N)" >> $out/bounce.txt
  done ) & bpid=$!
python3 difffuzz.py --out $out/steps.jsonl "$@" > $out/progress.txt 2>&1
kill $bpid; pkill -P $bpid; wait $bpid 2>/dev/null; sleep 0.5
for p in 11211 11212 11215; do for i in $(seq 100); do pgrep -f "memcached .*-p $p( |$)" >/dev/null && break; memcached -u root -p $p -d; sleep 0.1; done; done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
wc -l < $out/bounce.txt; tail -1 $out/progress.txt; tail -12 $out/dbdiff.txt
