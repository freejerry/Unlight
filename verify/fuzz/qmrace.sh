#!/bin/bash
# qmrace.sh NAME SNAPSHOT FIRST N WAIT: fresh main stacks with a ranked channel (rule 4), then qmrace.py
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server} FZ_CH_RULE=4
cd /tmp/fz/work; out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $2 >/dev/null; done
python3 qmrace.py $3 $4 $5 > $out/progress.txt 2>&1
cat $out/progress.txt
