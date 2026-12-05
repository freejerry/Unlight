#!/bin/bash
# qconc on the alt stacks (ruby3 16000, rust2 17000, ruby4 18000) with the c41323fa+ build
cd /tmp/fz/work
export FZ_KERNEL_SRAND=7 FZ_BASES=16000,17000,18000; unset FZ_DUEL_SEED
out=/tmp/fz/runs/qc${QB:-18}; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/duel.db >/dev/null; done; sleep 2
python3 qconc.py 0-5 80 3 $out/duel.jsonl > $out/progress.txt 2>&1
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
cat $out/progress.txt
