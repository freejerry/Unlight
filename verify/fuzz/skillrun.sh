#!/bin/bash
# skillrun.sh N [main|alt] [PAIRS]: fresh stacks from /tmp/fz/skillsN.db, one pvpfuzz worker over fz0100..fz0163.
# One worker only: the original's duels share the process-global Kernel RNG, so with the per-duel srand
# of seedduel.rb concurrent duels reset each other's sequence (Rust has one RNG per duel).
export FZ_DUEL_SEED=12345
cd /tmp/fz/work; n=$1; out=/tmp/fz/runs/sk$n; mkdir -p $out
if [ "${2:-main}" = alt ]; then S="ruby3 ruby4 rust2"; M="11213 11214"; export FZ_BASES=16000,17000,18000; else S="ruby ruby2 rust"; M="11211 11212"; fi
for s in $S; do ./stack.sh down $s; done
for p in $M; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in $S; do ./stack.sh up $s /tmp/fz/skills$n.db >/dev/null; done
python3 pvpfuzz.py --pairs ${3:-100-162} --steps 160 --seed $((n+7)) --out $out/pvp.jsonl > $out/progress.txt 2>&1
