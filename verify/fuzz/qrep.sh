#!/bin/bash
# qrep.sh STREAMS USER: fresh alt stacks (duel.db), replay_duel.py on ruby3 vs rust2; env FZ_KERNEL_SRAND / FZ_DUEL_SEED pass through
cd /tmp/fz/work; export FZ_BASES=16000,17000,18000
for s in ruby3 rust2; do ./stack.sh down $s; done
for s in ruby3 rust2; do ./stack.sh up $s /tmp/fz/duel.db >/dev/null; done; sleep 2
python3 replay_duel.py $1 $2 16000 17000
for s in ruby3 rust2; do ./stack.sh down $s; done
