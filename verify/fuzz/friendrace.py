"""Simultaneous friend-link commands from two players at the same barrier instant (one stack at a time, all three
stacks in turn). Per pair, phases: apply/apply, confirm/confirm, delete/block, apply(Lobby)/friend list(Data),
confirm/delete. Replies of both players per phase compared across stacks as sorted tuples.
usage: friendrace.py FIRST PAIRS"""
import os, sys, json, threading, sqlite3, collections
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields
first, pairs = int(sys.argv[1]), int(sys.argv[2])
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]
db = sqlite3.connect(os.environ.get('FR_DB', '/tmp/fz/seed4_nb.db'))
pid = {n: i for i, n in db.execute("select id, name from players where name like 'fz%'")}
PH = [('apply', 'apply'), ('confirm', 'confirm'), ('delete', 'block'), ('apply', 'dlist'), ('confirm', 'delete'), ('block', 'block')]
def nm(svc, fr):
    return [n for n, f in (norm_fields(*decode_reply(svc, m[0], m[1])) for m in fr) if n != 'sc_keep_alive']

def run(base):
    out = []
    for p in range(pairs):
        a, b = 'fz%04d' % (first + 2 * p), 'fz%04d' % (first + 2 * p + 1)
        cs = {}
        for u in (a, b):
            uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
            cs[u] = (service_login('127.0.0.1', base, 'lobby', uid, key)[0], service_login('127.0.0.1', base, 'data', uid, key)[0])
        for u in (a, b):
            cs[u][0].collect(quiet=0.5, maxwait=3); cs[u][1].collect(quiet=0.3, maxwait=2)
        rec = []
        for ph in PH:
            bar = threading.Barrier(2); res = {}
            def go(u, o, act):
                lc, dc = cs[u]
                bar.wait()
                if act == 'dlist':
                    dc.send_named('cs_request_friend_list', 0, 0, 10); res[u] = nm('data', dc.collect(quiet=0.8, maxwait=4)); return
                lc.send_named({'apply': 'cs_friend_apply', 'confirm': 'cs_friend_confirm', 'delete': 'cs_friend_delete', 'block': 'cs_block_apply'}[act], pid[o])
                res[u] = nm('lobby', lc.collect(quiet=0.8, maxwait=4))
            ts = [threading.Thread(target=go, args=(a, b, ph[0])), threading.Thread(target=go, args=(b, a, ph[1]))]
            [t.start() for t in ts]; [t.join() for t in ts]
            rec.append([ph, res[a], res[b]])
        out.append(rec)
        for u in (a, b):
            for c in cs[u]: c.close()
    return out

res = [run(b) for b in bases]
diff = nd = 0
for p in range(pairs):
    for k in range(len(PH)):
        x, y, z = (r[p][k] for r in res)
        tag = 'nd' if x != z else ('DIFF' if x != y else 'same')
        diff += tag == 'DIFF'; nd += tag == 'nd'
        print(p, k, tag, json.dumps(x, ensure_ascii=False)[:300])
        if tag == 'DIFF': print('   rust', json.dumps(y, ensure_ascii=False)[:300])
print('pairs', pairs, 'diff', diff, 'nd', nd)
