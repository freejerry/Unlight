"""multisvc.py: one avatar logged in to several services at once (Lobby, Quest, Data, ...), random commands
interleaved across those connections in lockstep on ruby / rust / ruby2. Each service keeps its own copy of the
avatar in Ruby (separate processes), so a change made through one connection and read or saved through another
shows how the stale copies behave. After every step each other connection is drained with a keep-alive barrier,
so pushes caused on other services are compared too.
  python3 multisvc.py --players 0-19 --steps 60 --seed 1 --services lobby,quest,data --out run.jsonl"""
import argparse, json, os, random, sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
import difffuzz as F
from difffuzz import Gen, par, norm_msgs, raw_msgs, update_state, load_master, encode_args

H = '127.0.0.1'


def login_all(user, pw, services):
    def go(base):
        uid, key, ac, alog = auth_login(H, base, user, pw)
        if uid is None:
            return dict(uid=None, alog=alog, ac=ac)
        conns, logs = {}, {}
        for s in services:
            c, slog, ok = service_login(H, base, s, uid, key)
            if not ok:
                c.close(); continue
            conns[s], logs[s] = c, slog
        return dict(uid=uid, ac=ac, conns=conns, logs=logs)
    return par(lambda: go(F.RUBY), lambda: go(F.RUST), lambda: go(F.RUBY2))


def run(seed, user, services, steps, master, out, focus):
    rng = random.Random(seed)
    sides = login_all(user, 'pw' + user, services)
    if not all(isinstance(x, dict) and x.get('uid') for x in sides):
        out.write(json.dumps(dict(kind='login', user=user, err=[str(x)[:200] for x in sides])) + '\n')
        return 0
    a, b, c = sides
    open_svcs = [s for s in services if s in a['conns'] and s in c['conns']]
    if sorted(open_svcs) != sorted(s for s in services if s in b['conns']):
        out.write(json.dumps(dict(kind='login_set', user=user, ruby=sorted(a['conns']), rust=sorted(b['conns']))) + '\n')
    for s in open_svcs:
        la = [F.norm_fields(n, f) for n, f in a['logs'][s]]
        lb = [F.norm_fields(n, f) for n, f in b['logs'][s]]
        lc = [F.norm_fields(n, f) for n, f in c['logs'][s]]
        if la != lb and lb != lc:
            out.write(json.dumps(dict(kind='login_diff', user=user, service=s, nd=la != lc, ruby=la, rust=lb), ensure_ascii=False, default=str) + '\n')
    st = {}
    for s in open_svcs:
        for n, f in a['logs'][s]:
            if n == 'sc_avatar_info':
                d = dict(f)
                for key, fld in (('part_inv', 'part_inv_id'), ('item_inv', 'item_inv_id'), ('card_inv', 'card_inv_id'),
                                 ('slot_inv', 'slot_inv_id'), ('quest_inv', 'quest_inv_id')):
                    st[key] = [int(x) for x in str(d.get(fld, '')).split(',') if x.strip().lstrip('-').isdigit()]
    gen = Gen(rng, master, st)
    skip = {'negotiation', 'login', 'logout', 'cs_keep_alive'}
    ndiff, nd_seen = 0, False
    for step in range(steps):
        svc = rng.choice(open_svcs)
        table = CMDS[SERVICE_TABLE[svc]]['recv']
        choices = [i for i, x in enumerate(table) if x['name'] not in skip]
        w = [8 if table[i]['name'] in focus else 1 for i in choices]
        ci = rng.choices(choices, w)[0]
        cmd = table[ci]
        gen.service = svc
        args = gen.args(svc, cmd)
        payload = encode_args(svc, cmd['name'], args)

        def go(side):
            conn = side['conns'][svc]
            conn.send_raw(conn.frame(ci, payload))
            msgs, ok = conn.barrier()
            others = {}
            for s2 in open_svcs:
                if s2 != svc and not side['conns'][s2].closed:
                    m2, _ = side['conns'][s2].barrier()
                    others[s2] = m2
            return msgs, ok, conn.closed, others
        ra, rb, rc = par(lambda: go(a), lambda: go(b), lambda: go(c))
        if any(not isinstance(x, tuple) for x in (ra, rb, rc)):
            out.write(json.dumps(dict(kind='exc', user=user, step=step, r=[str(x)[:300] for x in (ra, rb, rc)])) + '\n')
            break

        def key(r):
            return (norm_msgs(svc, r[0]), r[1], r[2], {s2: norm_msgs(s2, m) for s2, m in sorted(r[3].items())})
        ka, kb, kc = key(ra), key(rb), key(rc)
        update_state(st, svc, ra[0])
        nd_here = ka != kc
        nd_seen = nd_seen or nd_here
        same = ka == kb or (nd_here and kb == kc)
        if os.environ.get('FZ_ALLSTEPS'):
            print('   step %d %s %s %s same=%s' % (step, svc, cmd['name'], args, same), flush=True)
            if os.environ.get('FZ_ALLSTEPS') == '2':
                for nm, kk in (('ruby', ka), ('rust', kb), ('ruby2', kc)):
                    print('      %s %s' % (nm, json.dumps(kk, ensure_ascii=False, default=str)[:600]), flush=True)
        if not same:
            ndiff += 0 if nd_here else 1
            out.write(json.dumps(dict(kind='step', seed=seed, user=user, service=svc, step=step, cmd=cmd['name'], args=args,
                                      payload=payload.hex(), nd=nd_here, nd_before=nd_seen,
                                      ruby=ka, rust=kb, ruby2=kc, ruby_raw=raw_msgs(svc, ra[0]), rust_raw=raw_msgs(svc, rb[0])),
                                 ensure_ascii=False, default=str) + '\n')
            out.flush()
        if ra[2] or rb[2] or rc[2]:
            break
    for s in (a, b, c):
        for conn in s['conns'].values():
            try:
                conn.send_named('logout')
            except Exception:
                pass
    time.sleep(0.1)
    for s in (a, b, c):
        for conn in list(s['conns'].values()) + [s['ac']]:
            conn.close()
    return ndiff


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--players', default='0-19')
    ap.add_argument('--steps', type=int, default=60)
    ap.add_argument('--services', default='lobby,quest,data')
    ap.add_argument('--focus', default='')
    ap.add_argument('--out', default='multisvc.jsonl')
    o = ap.parse_args()
    master = load_master()
    F.STRINGS[:] = [x for x in F.STRINGS if '\x00' not in x]
    lo, hi = map(int, o.players.split('-'))
    focus = set(x for x in o.focus.split(',') if x)
    total = 0
    with open(o.out, 'a') as out:
        for i in range(lo, hi + 1):
            user = 'fz%04d' % i
            t0 = time.time()
            n = run(o.seed * 100000 + i, user, o.services.split(','), o.steps, master, out, focus)
            total += n
            print('%s diffs=%d %.1fs' % (user, n, time.time() - t0), flush=True)
    print('TOTAL step diffs', total)


if __name__ == '__main__':
    main()
