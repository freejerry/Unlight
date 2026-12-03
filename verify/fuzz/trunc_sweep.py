"""Send every command of a service with an empty payload and with its payload cut one byte short
(Ruby's unpack leaves the missing fields nil), on Ruby, Rust and the second Ruby; print the commands
whose replies differ.  usage: trunc_sweep.py USER SERVICE"""
import os, sys, json
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
from difffuzz import login_both, norm_msgs, par
user, svc = sys.argv[1], sys.argv[2]
table = CMDS[SERVICE_TABLE[svc]]['recv']
sides = login_both(user, 'pw' + user, svc)
def full(args):
    out = []
    for n, t, sz in args:
        out.append(1 if t in ('int', 'char', 'short') else (True if t == 'Boolean' else 'a'))
    return out
bad = 0
for i, cmd in enumerate(table):
    if cmd['name'] in ('negotiation', 'login', 'logout', 'cs_keep_alive') or not cmd['args']:
        continue
    pay = encode_args(svc, cmd['name'], full(cmd['args']))
    for label, p in (('empty', b''), ('short', pay[:-1])):
        def go(s):
            if not s.get('conn') or s['conn'].closed:
                return None
            s['conn'].send(i, p)
            m, ok = s['conn'].barrier()
            return norm_msgs(svc, m), ok, s['conn'].closed
        r = par(*[lambda s=s: go(s) for s in sides])
        if r[0] != r[1] and r[0] == r[2]:
            bad += 1
            print('DIFF %-40s %s ruby=%s rust=%s' % (cmd['name'], label, json.dumps(r[0], ensure_ascii=False)[:150], json.dumps(r[1], ensure_ascii=False)[:150]))
        elif r[0] != r[2]:
            print('nd   %-40s %s' % (cmd['name'], label))
print(svc, 'done, diffs', bad)
