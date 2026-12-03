"""Replay explicit steps on the Ruby, Rust (and second Ruby) stacks and print every reply.
usage: repro.py USER SERVICE 'cmd_name arg1 arg2 ...' ['raw:HEXPAYLOAD cmd_id'] ...
Args are parsed as int when they look like ints, else as strings; use s:TEXT to force a
string and x:HEX for raw bytes in a String field."""
import sys, json
from fuzzlib import *
from difffuzz import login_both, norm_msgs, par

user, service = sys.argv[1], sys.argv[2]
a, b, a2 = login_both(user, 'pw' + user, service)
for side, nm in ((a, 'ruby'), (b, 'rust')):
    print('login', nm, [x[0] for x in side.get('slog', [])])


def parse(tok):
    if tok.startswith('s:'):
        return tok[2:]
    if tok.startswith('x:'):
        return bytes.fromhex(tok[2:])
    try:
        return int(tok, 0)
    except ValueError:
        return tok


for step in sys.argv[3:]:
    if step.startswith('raw:'):
        parts = step[4:].split(); hexp, cid = (parts if len(parts) == 2 else ('', parts[0]))
        cid = int(cid); payload = bytes.fromhex(hexp); label = 'raw cmd %d %s' % (cid, hexp)
    else:
        parts = step.split(' ')
        cid = recv_index(service, parts[0])
        payload = encode_args(service, parts[0], [parse(t) for t in parts[1:]])
        label = step
    def go(conn):
        conn.send(cid, payload)
        msgs, ok = conn.barrier()
        return norm_msgs(service, msgs), ok, conn.closed
    ra, rb = par(lambda: go(a['conn']), lambda: go(b['conn']))
    print('>>', label)
    print('   ruby', json.dumps(ra, ensure_ascii=False)[:1500])
    print('   rust', json.dumps(rb, ensure_ascii=False)[:1500])
    print('   ' + ('SAME' if ra == rb else 'DIFFERENT'))
for side in (a, b, a2):
    for k in ('conn', 'ac'):
        if side.get(k):
            side[k].close()
