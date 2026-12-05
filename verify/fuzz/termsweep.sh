#!/bin/bash
# termsweep.sh NAME SNAPSHOT USER SERVICE...: for each service, USER is logged in to Auth and that service on the three
# stacks when every server gets SIGTERM (d24.sh); then the after-TERM databases are compared (dbdiff.py)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; name=$1 snap=$2 user=$3; shift 3
for svc in "$@"; do
  out=/tmp/fz/runs/$name/$svc; rm -rf $out; mkdir -p $out
  ./d24.sh $snap $user $svc > $out/d24.txt 2>&1
  cp /tmp/fz/ruby/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby2/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb/game.db $out/rust.db
  python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 > $out/dbdiff.txt
  grep -l "trap context (ThreadError)" /tmp/fz/logs/ruby-*.out | xargs -n1 basename | paste -sd' ' > $out/trapfail.txt
  echo "== $svc: $(grep -E '^(ruby|rust|ruby2) *:' $out/d24.txt | sed 's/  */ /g' | paste -sd' ') | $(tail -1 $out/dbdiff.txt) | trap fail: $(cat $out/trapfail.txt)"
done
