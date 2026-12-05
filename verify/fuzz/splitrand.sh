#!/bin/bash
# splitrand.sh SNAP USER SEED0 N: fresh stacks, then splitrand.py on ruby, rust, ruby2 and a per-seed comparison
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; snap=$1 user=$2 s0=$3 n=$4
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
for x in ruby:13000 rust:14000 ruby2:15000; do IFS=: read nm b <<< "$x"
  timeout 900 python3 splitrand.py $b $user $s0 $n > /tmp/fz/runs/splitrand_$nm.txt 2>&1 & done; wait
for s in ruby ruby2 rust; do ./stack.sh down $s; done
python3 - <<'P'
a, b, c = (open('/tmp/fz/runs/splitrand_%s.txt' % s).read().split() for s in ('ruby', 'rust', 'ruby2'))
print('cases', len(a), len(b), len(c))
for x, y, z in zip(a, b, c):
    if x != y: print('DIFF', 'ruby', x, 'rust', y, 'ruby2', z, '(nd)' if x != z else '')
P
