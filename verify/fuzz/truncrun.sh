#!/bin/bash
# truncrun.sh: on fresh alt stacks, the per-command truncation sweep over all services, then PvP duels
# where 15% of the duel commands arrive with their payload cut short (FZ_TRUNC)
export FZ_DUEL_SEED=12345 FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
up() { for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
  for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
  for s in ruby3 ruby4 rust2; do ./stack.sh up $s $1 >/dev/null; done; }
up /tmp/fz/raid.db
i=0; for s in raid raid-data raid-rank raid-chat chat match game watch global-chat lobby data quest auth; do
  u=$(printf fz%04d $((30+i))); i=$((i+1)); echo "== $s $u"; timeout 900 python3 trunc_sweep.py $u $s 2>&1 | grep -v "^nd " | tail -12; done
up /tmp/fz/pvp.db
out=/tmp/fz/runs/tr1; rm -rf $out; mkdir -p $out
FZ_TRUNC=0.15 python3 pvpfuzz.py --pairs 100-118 --steps 150 --seed 21 --out $out/pvp.jsonl
