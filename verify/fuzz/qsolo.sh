#!/bin/bash
# qsolo.sh NAME PLAYERS STEPS SEED: duelfuzz alone (players one after another) on the alt stacks, Kernel#rand reseeded per command
cd /tmp/fz/work
export FZ_KERNEL_SRAND=${FZ_KERNEL_SRAND:-7} FZ_BASES=16000,17000,18000; unset FZ_DUEL_SEED
out=/tmp/fz/runs/$1; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/duel.db >/dev/null; done; sleep 2
python3 duelfuzz.py --players $2 --steps $3 --seed $4 --db /tmp/fz/duel.db --out $out/duel.jsonl > $out/progress.txt 2>&1
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
cat $out/progress.txt
