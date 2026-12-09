"""Simultaneous Match room joins. R rooms are opened (one creator each); then K joiners per room send
cs_room_join for the same room at the same instant (one barrier per stack, all three stacks in turn).
Per room and per stack, every joiner's replies are summarised (accepted / error) and the creator's
notices counted; compared across stacks as multisets (which joiner wins is timing).
usage: matchrace.py FIRST ROOMS K SEED [RULE]"""
import os, sys, json, random, threading, collections, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields, par
first, rooms, k, seed = (int(x) for x in sys.argv[1:5])
rule = int(sys.argv[5]) if len(sys.argv) > 5 else 1
bases = [int(x) for x in os.environ.get('MR_BASES', os.environ.get('FZ_BASES', '13000,14000,15000')).split(',')]
creators = ['fz%04d' % (first + i) for i in range(rooms)]
joiners = [['fz%04d' % (first + rooms + r * k + j) for j in range(k)] for r in range(rooms)]
skip = {'fz0120', 'fz0121'}

def nm(fr):
    return [norm_fields(*decode_reply('match', m[0], m[1])) for m in fr]

def run(base):
    conns = {}
    for u in creators + [x for js in joiners for x in js]:
        if u in skip:
            continue
        uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
        c, _, ok = service_login('127.0.0.1', base, 'match', uid, key)
        conns[u] = c
    rids = []
    for u in creators:
        c = conns[u]
        c.send_named('cs_create_room', 'race', 0, rule, 0, 0)
        ms = [decode_reply('match', m[0], m[1]) for m in c.collect(quiet=0.8, maxwait=4)]
        rid = [dict(f).get('id') for n, f in ms if n == 'sc_create_room_id']
        rids.append(rid[0] if rid else None)
        if os.environ.get("MR_DEBUG"): print(base, u, ms, rid, file=sys.stderr)
    for u, c in conns.items():
        c.collect(quiet=0.5, maxwait=2)  # drop room list broadcasts
    out = []
    for r, rid in enumerate(rids):
        js = [u for u in joiners[r] if u in conns]
        host = os.environ.get('MR_HOST')   # close / exit / delete / logout: the creator does it at the joiners' instant
        bar = threading.Barrier(len(js) + (1 if host else 0))
        def hostgo():
            bar.wait()
            hc = conns[creators[r]]
            if os.environ.get('MR_HOST_DELAY'): time.sleep(float(os.environ['MR_HOST_DELAY']))
            if host == 'close': hc.close()
            elif host == 'exit': hc.send_named('cs_room_exit')
            elif host == 'delete': hc.send_named('cs_room_delete', rid)
            elif host == 'logout': hc.send_named('logout')
            if os.environ.get("MR_DEBUG"): print(base, 'host %s sent at %.6f' % (host, time.time()), file=sys.stderr)
        ht = threading.Thread(target=hostgo) if host else None
        if ht: ht.start()
        res = {}
        def go(u):
            bar.wait()
            try:
                conns[u].send_named('cs_room_join', rid)
                if os.environ.get("MR_DEBUG"): print(base, u, 'join sent at %.6f' % time.time(), file=sys.stderr)
                res[u] = nm(conns[u].collect(quiet=1.5, maxwait=6))
            except Exception as e:
                res[u] = [('EXC:' + type(e).__name__, [])]
            if os.environ.get("MR_DEBUG"): print(base, u, res[u], file=sys.stderr)
        ts = [threading.Thread(target=go, args=(u,)) for u in js]
        [t.start() for t in ts]; [t.join() for t in ts]
        if ht: ht.join()
        try:
            cr = nm(conns[creators[r]].collect(quiet=1.0, maxwait=4)) if host != 'close' else []
        except Exception as e:
            cr = []
            if os.environ.get("MR_DEBUG"): print(base, 'creator EXC', repr(e), file=sys.stderr)
        if os.environ.get("MR_DEBUG"): print(base, 'creator', creators[r], cr, file=sys.stderr)
        summ = collections.Counter()
        for u in js:
            names = tuple(sorted(n + ('' if n != 'sc_error_no' else ':%s' % dict(f).get('error_type')) for n, f in res[u]
                                 if n not in ('sc_keep_alive', 'sc_matching_info_update', 'sc_delete_room_id', 'sc_create_room_id')))
            summ[names] += 1
        out.append(dict(room=r, joiners=sorted(summ.items()), creator=sorted(collections.Counter(n for n, f in cr if n not in ('sc_keep_alive', 'sc_matching_info_update', 'sc_delete_room_id', 'sc_create_room_id')).items())))
        par(*[lambda c=c: c.collect(quiet=0.3, maxwait=2) for c in conns.values()])  # drain broadcasts before the next room
    for c in conns.values():
        c.close()
    return out

res = [run(b) for b in bases]
if os.environ.get('MR_DUMP'): json.dump(res, open(os.environ['MR_DUMP'], 'w'), ensure_ascii=False)
diff = nd = 0
for r in range(rooms):
    a, b, a2 = (x[r] for x in res)
    if a != a2:
        nd += 1; tag = 'nd'
    elif a != b:
        diff += 1; tag = 'DIFF'
    else:
        tag = 'same'
    print(r, tag, json.dumps(a, ensure_ascii=False)[:400])
    if tag == 'DIFF':
        print('   rust', json.dumps(b, ensure_ascii=False)[:400])
print('rooms', rooms, 'diff', diff, 'nd', nd)
