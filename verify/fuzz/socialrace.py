"""Simultaneous friend operations in Lobby. Players are paired (A, B); in each phase every player of every pair
sends its command at the same instant (one barrier for all), e.g. A and B apply to each other at once, then both
confirm, then one deletes while the other blocks, ... Each player's replies per phase are compared across stacks as
multisets; the friend link table is compared afterwards by the caller (msetcmp.py).
usage: socialrace.py FIRST PAIRS SNAPSHOT"""
import os, sys, json, threading, collections, sqlite3
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields
first, pairs, snap = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]
skip = {'fz0120', 'fz0121'}
users = [u for u in ('fz%04d' % (first + i) for i in range(pairs * 2 + 4)) if u not in skip][:pairs * 2]
pid = dict(sqlite3.connect(snap).execute("select name, id from players where name like 'fz%'"))
P = [(users[2 * i], users[2 * i + 1]) for i in range(pairs)]
# phases: (command for A, command for B), arguments name the other player's id
PH = [('cs_friend_apply', 'cs_friend_apply'),        # both apply to each other
      ('cs_friend_confirm', 'cs_friend_confirm'),    # both confirm
      ('cs_friend_delete', 'cs_block_apply'),        # A deletes while B blocks
      ('cs_friend_apply', 'cs_friend_confirm'),      # A applies again, B confirms at once
      ('cs_block_apply', 'cs_block_apply'),          # both block
      ('cs_friend_apply', 'cs_friend_delete'),
      ('cs_request_friend_info', 'cs_request_friend_list')]

def run(base):
    conns = {}
    for u in users:
        uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
        c, _, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
        conns[u] = c
    for c in conns.values():
        c.collect(quiet=0.5, maxwait=3)
    out = []
    for a_cmd, b_cmd in PH:
        bar = threading.Barrier(len(users))
        res = {}
        def go(u, cmd, other):
            args = [] if cmd in ('cs_request_friend_info', 'cs_request_friend_list') else [pid[other]]
            bar.wait()
            conns[u].send_named(cmd, *args)
            res[u] = [norm_fields(*decode_reply('lobby', m[0], m[1])) for m in conns[u].collect(quiet=1.0, maxwait=6)]
        ts = []
        for a, b in P:
            ts.append(threading.Thread(target=go, args=(a, a_cmd, b)))
            ts.append(threading.Thread(target=go, args=(b, b_cmd, a)))
        [t.start() for t in ts]; [t.join() for t in ts]
        out.append({u: sorted(json.dumps(m, ensure_ascii=False) for m in res[u] if m[0] != 'sc_keep_alive') for u in users})
    for c in conns.values():
        c.close()
    return out

res = [run(b) for b in bases]
if os.environ.get('SR_OUT'):
    json.dump(res, open(os.environ['SR_OUT'], 'w'), ensure_ascii=False)
# per pair outcome (A replies, B replies): a Rust outcome no original run shows is a difference; which outcome a
# pair gets depends on which command the server reads first (timing)
import re
def key(lst):
    return tuple(re.sub(r'\[\"id\", \d+\]', '["id", N]', x) for x in lst)
seen_only = 0
for k, ph in enumerate(PH):
    orig = collections.Counter(); rs = collections.Counter()
    for a, b in P:
        for r in (res[0], res[2]):
            orig[(key(r[k][a]), key(r[k][b]))] += 1
        rs[(key(res[1][k][a]), key(res[1][k][b]))] += 1
    new = [o for o in rs if o not in orig]
    seen_only += len(new)
    print('phase', k, ph, 'orig outcomes', len(orig), 'rust outcomes', len(rs), 'rust-only', new[:3])
print('rust-only outcomes', seen_only)
diff = nd = 0
for k, ph in enumerate(PH):
    for u in users:
        a, b, a2 = (r[k][u] for r in res)
        if a != a2:
            nd += 1
            print('nd', k, ph, u, a[:3], a2[:3])
        elif a != b:
            diff += 1
            print('DIFF', k, ph, u, '\n   ruby', a[:6], '\n   rust', b[:6])
print('pairs', pairs, 'phases', len(PH), 'diff', diff, 'nd', nd)
