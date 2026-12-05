"""Simultaneous quick-match registration (ranked channel, FZ_CH_RULE=4). N players send cs_add_quickmatch_list at
the same instant, then everyone waits while the matching tick pairs them (BP order; qm.db gives each avatar a
distinct BP so the pairing does not depend on arrival order). Each player's messages (names, with room ids and
avatar names normalised) are compared across stacks.  usage: qmrace.py FIRST N WAIT"""
import os, sys, json, threading, time, re
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields
first, n, wait = int(sys.argv[1]), int(sys.argv[2]), float(sys.argv[3])
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]
users = [u for u in ('fz%04d' % (first + i) for i in range(n + 2)) if u not in ('fz0120', 'fz0121')][:n]

def run(base):
    conns = {}
    for u in users:
        uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
        c, _, ok = service_login('127.0.0.1', base, 'match', uid, key)
        conns[u] = c
    for c in conns.values():
        c.collect(quiet=0.5, maxwait=2)
    bar = threading.Barrier(len(users))
    res = {}
    rooms = {}
    def go(u):
        bar.wait()
        c = conns[u]
        c.send_named('cs_add_quickmatch_list', 1)
        got = []
        t0 = time.time()
        while time.time() - t0 < wait:
            got += c.collect(quiet=1.0, maxwait=2.0)
            if time.time() - t0 > 25:
                c.send(c.ka_id)
        res[u] = [norm_fields(*decode_reply('match', m[0], m[1])) for m in got]
        raw = [decode_reply('match', m[0], m[1]) for m in got]
        rooms[u] = sorted({str(dict(f).get('id')) for nme, f in raw if nme in ('sc_create_room_id', 'sc_match_join_ok', 'sc_quickmatch_join_ok')})
    ts = [threading.Thread(target=go, args=(u,)) for u in users]
    [t.start() for t in ts]; [t.join() for t in ts]
    for c in conns.values():
        c.close()
    by_room = {}
    for u, rs in rooms.items():
        for r in rs:
            by_room.setdefault(r, []).append(u)
    out = {'PAIRS': sorted(json.dumps(sorted(v)) for v in by_room.values())}
    for u in users:
        ms = [m for m in res[u] if m[0] not in ('sc_keep_alive', 'sc_matching_info_update', 'sc_delete_room_id')]
        out[u] = [json.dumps(m, ensure_ascii=False) for m in ms]
    return out

res = [run(b) for b in bases]
diff = nd = 0
print('pairs ruby ', res[0]['PAIRS'])
print('pairs rust ', res[1]['PAIRS'])
print('pairs ruby2', res[2]['PAIRS'])
print('PAIRS', 'same' if res[0]['PAIRS'] == res[1]['PAIRS'] else ('nd' if res[0]['PAIRS'] != res[2]['PAIRS'] else 'DIFF'))
for u in users:
    a, b, a2 = (sorted(r[u]) for r in res)  # creator / joiner role in a pair is arrival order (timing)
    a, b, a2 = ([x.replace('sc_create_room_id', 'R').replace('sc_match_join_ok', 'R').replace('sc_quickmatch_join_ok', 'R') for x in y] for y in (a, b, a2))
    if a != a2:
        nd += 1; print('nd', u, a[:4], a2[:4])
    elif a != b:
        diff += 1; print('DIFF', u, '\n   ruby', a[:6], '\n   rust', b[:6])
    else:
        print('same', u, [json.loads(x)[0] for x in a])
print('players', len(users), 'diff', diff, 'nd', nd)
