#!/bin/bash
# matchrace_alt.sh NAME SNAPSHOT FIRST ROOMS K SEED [RULE]: matchrace.sh on the alt stacks (ruby3 16000, rust2 17000, ruby4 18000)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s $2 >/dev/null; done
MR_DUMP=$out/res.json MR_BASES=16000,17000,18000 python3 matchrace.py $3 $4 $5 $6 ${7:-} > $out/progress.txt 2>&1
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
tail -1 $out/progress.txt
