#!/bin/bash
# kaburst.sh: many short PvP setups (create room, join, match start, 1 step) on fresh alt stacks,
# to count stray sc_keep_alive in the Match streams per stack.
export FZ_DUEL_SEED=12345 FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; out=/tmp/fz/runs/ka; rm -rf $out; mkdir -p $out
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/pvp.db >/dev/null; done
for r in 1 2; do python3 pvpfuzz.py --pairs 100-142 --steps 1 --seed $r --out $out/r$r.jsonl > $out/r$r.progress 2>&1; done
python3 - <<'P'
import json, glob
cnt = [0, 0, 0]; n = 0
for f in glob.glob('/tmp/fz/runs/ka/r*.streams.jsonl'):
    for l in open(f):
        s = json.loads(l); n += 1
        for k in (0, 1):
            for i, st in enumerate(s['match'][k]):
                cnt[i] += sum(1 for m in st if m[0] == 'sc_keep_alive')
print('pairs', n, 'stray sc_keep_alive in Match streams: ruby', cnt[0], 'rust', cnt[1], 'ruby2', cnt[2])
P
