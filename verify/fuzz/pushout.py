"""Duplicate login (push-out) on every service: user logs in on connection 1, then again on
connection 2 (same Auth session, then a fresh Auth session), then both connections send
cs_keep_alive. Prints what each connection receives and whether it was closed, per stack.
usage: pushout.py USER [SERVICES]   (stacks from FZ_BASES, default 13000,14000,15000)"""
import os, sys, time, json
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields, par
user = sys.argv[1]
svcs = (sys.argv[2] if len(sys.argv) > 2 else 'lobby,data,quest,chat,match,game,watch,raid,raid-data,raid-rank,raid-chat,global-chat').split(',')
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]

def run(base, svc, fresh_auth):
    uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
    c1, l1, ok1 = service_login('127.0.0.1', base, svc, uid, key)
    if fresh_auth:
        uid, key, ac2, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
    c2, l2, ok2 = service_login('127.0.0.1', base, svc, uid, key)
    r1 = c1.collect(quiet=1.0, maxwait=3)
    out = {'login2': [n for n, f in l2 if n not in ('nego_cert', 'login_cert')], 'ok2': ok2}
    for name, c in (('c1', c1), ('c2', c2)):
        try:
            c.send(c.ka_id)
        except Exception:
            pass
    time.sleep(1.5)
    out['c1'] = [norm_fields(*decode_reply(svc, m[0], m[1]))[0] for m in r1 + c1.collect(quiet=0.8, maxwait=3)]
    out['c2'] = [norm_fields(*decode_reply(svc, m[0], m[1]))[0] for m in c2.collect(quiet=0.8, maxwait=3)]
    out['closed'] = [c1.closed, c2.closed]
    for c in (c1, c2, ac):
        c.close()
    return out

for svc in svcs:
    for fresh in (False, True):
        res = par(*[lambda b=b: run(b, svc, fresh) for b in bases])
        tag = 'SAME' if res[0] == res[1] else ('ND' if len(res) > 2 and res[0] != res[2] else 'DIFF')
        print('%-11s fresh_auth=%d %s' % (svc, fresh, tag))
        if tag != 'SAME':
            for b, r in zip(bases, res):
                print('   ', b, json.dumps(r, default=str)[:300])
