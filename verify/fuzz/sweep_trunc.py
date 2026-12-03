"""Systematic sweep: for every command of a service, send its payload cut at every byte
boundary inside the fixed-size fields (and one past the end of a String length prefix),
then compare the replies of Ruby, Rust and the second Ruby.
usage: sweep_trunc.py SERVICE USER_INDEX OUT.jsonl"""
import json, random, sys
from fuzzlib import *
from difffuzz import login_both, norm_msgs, par

service, uidx, outp = sys.argv[1], int(sys.argv[2]), sys.argv[3]
mode = sys.argv[4] if len(sys.argv) > 4 else 'trunc'
table = CMDS[SERVICE_TABLE[service]]['recv']
SKIP = {'negotiation', 'login', 'logout', 'cs_keep_alive'}
user = 'fz%04d' % uidx
sess = None


def fresh():
    global sess
    if sess:
        for side in sess:
            if isinstance(side, dict):
                for k in ('conn', 'ac'):
                    if side.get(k): side[k].close()
    sess = login_both(user, 'pw' + user, service)
    return sess


out = open(outp, 'a')
fresh()
for ci, cmd in enumerate(table):
    if cmd['name'] in SKIP or not cmd['args']:
        continue
    vals = []
    for fname, typ, size in cmd['args']:
        vals.append(1 if typ in ('int', 'char', 'Boolean') else '1')
    full = encode_args(service, cmd['name'], vals)
    if mode == 'trunc':
        variants = [(cut, full[:cut]) for cut in range(0, len(full))]
    else:  # nul: put a NUL byte into each String field in turn
        variants = []
        for k, (fname, typ, size) in enumerate(cmd['args']):
            if typ == 'String' and int(size) == 0:
                v2 = list(vals); v2[k] = 'a\x00b'
                variants.append((fname, encode_args(service, cmd['name'], v2)))
    for cut, payload in variants:
        def go(side):
            c = side['conn']
            c.send(ci, payload)
            msgs, ok = c.barrier(maxwait=4)
            return norm_msgs(service, msgs), ok, c.closed
        ra, rb, rc = par(*(lambda s=s: go(s) for s in sess))
        nd = ra != rc
        if ra != rb:
            rec = dict(service=service, cmd=cmd['name'], args=cmd['args'], cut=cut, full=len(full), payload=payload.hex(), nd=nd, ruby=ra, rust=rb, ruby2=rc)
            out.write(json.dumps(rec, ensure_ascii=False) + '\n'); out.flush()
            print('DIFF %-40s cut %s/%d nd=%s ruby=%s rust=%s' % (cmd['name'], cut, len(full), nd, [m[0] for m in ra[0]], [m[0] for m in rb[0]]), flush=True)
        if any(x[2] for x in (ra, rb, rc)) or not all(x[1] for x in (ra, rb, rc)):
            fresh()
print('done', service)
