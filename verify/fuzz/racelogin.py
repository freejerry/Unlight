"""racelogin.py USER SERVICES TRIALS: re-login races per service, TRIALS times on every stack (FZ_BASES):
  sim  - two connections negotiate and log in at the same moment (two threads, same Auth session)
  burst- c1 logged in sends 6 keep-alives/commands back to back and c2 logs in while they are in flight
  out  - c1 sends logout and c2 logs in right behind it
Each trial gives an outcome (what each connection got, by message name, and which were closed); prints the set of
outcomes per stack and marks a variant DIFF when Rust shows an outcome neither original ever showed or the other way
round (originals' outcomes pooled)."""
import os, sys, time, json, threading, collections
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply, Conn, PORT_OFFSET
from difffuzz import par
user, svcs, trials = sys.argv[1], sys.argv[2].split(','), int(sys.argv[3])
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]

def names(svc, msgs):
    return tuple(sorted(collections.Counter(decode_reply(svc, m[0], m[1])[0] for m in msgs if decode_reply(svc, m[0], m[1])[0] not in ('nego_cert', 'login_cert', 'sc_keep_alive')).items()))

def trial(base, svc, var):
    uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
    res = {}
    if var == 'sim':
        out = [None, None]
        def lg(i): out[i] = service_login('127.0.0.1', base, svc, uid, key)
        ts = [threading.Thread(target=lg, args=(i,)) for i in (0, 1)]
        [t.start() for t in ts]; [t.join() for t in ts]
        (c1, l1, ok1), (c2, l2, ok2) = out
        oks = tuple(sorted([ok1, ok2]))
        first = (l1, l2)
    else:
        c1, l1, ok1 = service_login('127.0.0.1', base, svc, uid, key)
        if var == 'burst':
            for _ in range(6):
                c1.send(c1.ka_id)
        else:
            c1.send_named('logout')
        c2, l2, ok2 = service_login('127.0.0.1', base, svc, uid, key)
        oks = (ok1, ok2)
        first = None
    time.sleep(0.5)
    for c in (c1, c2):
        try: c.send(c.ka_id)
        except Exception: pass
    time.sleep(1.0)
    r1 = c1.collect(quiet=0.6, maxwait=3); r2 = c2.collect(quiet=0.6, maxwait=3)
    if var == 'sim':
        # the two connections are symmetric: order the pair
        a = (names(svc, [m for m in []]),)
        pair = sorted([(c1.closed, names(svc, r1)), (c2.closed, names(svc, r2))], key=repr)
        o = ('sim', oks, tuple(pair))
    else:
        o = (var, oks, (c1.closed, names(svc, r1)), (c2.closed, names(svc, r2)), names(svc, [m for m in []]))
    for c in (c1, c2, ac):
        try: c.close()
        except Exception: pass
    return json.dumps(o, default=str)

for svc in svcs:
    for var in ('sim', 'burst', 'out'):
        seen = [collections.Counter() for _ in bases]
        for t in range(trials):
            res = par(*[lambda b=b: trial(b, svc, var) for b in bases])
            for i, r in enumerate(res): seen[i][r] += 1
            time.sleep(0.3)
        ruby = set(seen[0]) | (set(seen[2]) if len(bases) > 2 else set())
        rust = set(seen[1])
        tag = 'SAME' if rust == ruby else ('SUBSET' if rust < ruby else 'DIFF')
        print('%-11s %-5s %s' % (svc, var, tag), flush=True)
        if tag == 'DIFF' or os.environ.get('RL_ALL'):
            for b, s in zip(bases, seen):
                for k, v in s.items(): print('   ', b, v, k[:400])
