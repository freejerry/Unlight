"""Two-player duel (Match -> Game) differential fuzzer.

For a pair of players (A, B) on each of the three stacks: both log in to Match and Game, A creates a
3vs3 room, B joins, A sends cs_match_start with the room id on Game. Then each step picks a side and a
command from that side's view (duelfuzz.View/pick), sends it to that side's Game connection on all
three stacks, and collects from both sides. Each side's whole stream is compared at the end, also as
per-turn multisets (interleaving of the two players' messages is timing).

The pvp snapshot (mk in README) gives fz0100..fz0144 a 3-card current deck.
usage: pvpfuzz.py --pairs 100-119 --steps 200 --seed 1 --out DIR/pvp.jsonl
"""
import argparse, json, os, random, sys, time
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
from duelfuzz import View, pick, turns, first_diff
from fuzzlib import auth_login, service_login, decode_reply, encode_args, recv_index
from difffuzz import par, norm_fields, H, RUBY, RUST, RUBY2

QUIET = float(os.environ.get('FZ_QUIET', 1.0))


def nm(svc, fr):
    out = [norm_fields(*decode_reply(svc, m[0], m[1])) for m in fr]
    return [m for m in out if m[0] != 'sc_keep_alive']


class Side:
    """One player on one stack."""
    def __init__(self, base, user):
        self.base, self.user = base, user
        self.stream = []
        self.match_stream = []

    def login(self):
        uid, key, self.ac, _ = auth_login(H, self.base, self.user, 'pw' + self.user)
        if uid is None:
            return 'auth'
        self.m, ml, ok1 = service_login(H, self.base, 'match', uid, key)
        self.g, gl, ok2 = service_login(H, self.base, 'game', uid, key)
        self.match_stream += [norm_fields(n, f) for n, f in ml if n not in ('nego_cert', 'login_cert')]
        return ok1 and ok2

    def close(self):
        for c in ('m', 'g', 'ac', 'ac2'):
            if getattr(self, c, None):
                getattr(self, c).close()


class Watcher:
    def __init__(self, base, user):
        self.base, self.user, self.stream, self.w = base, user, [], None

    def login(self):
        uid, key, self.ac, _ = auth_login(H, self.base, self.user, 'pw' + self.user)
        self.w, wl, ok = service_login(H, self.base, 'watch', uid, key)
        return ok

    def send(self, name, *args):
        self.w.send_named(name, *args)

    def poll(self, quiet=0.3):
        self.stream += nm('watch', self.w.collect(quiet=quiet, maxwait=3))

    def close(self):
        for c in (self.w, getattr(self, 'ac', None)):
            if c:
                c.close()


class Stack:
    def __init__(self, base, a, b, w=None):
        self.base = base
        self.s = [Side(base, a), Side(base, b)]
        self.wt = Watcher(base, w) if w else None

    def setup(self, rule):
        A, B = self.s
        if not (A.login() is True and B.login() is True):
            return 'login'
        if os.environ.get('PVP_QM'):   # PVP_QM=1: ranked quick match (FZ_CH_RULE=4); A registers 1 s before B so A creates
            return self.setup_qm(rule)
        A.m.send_named('cs_create_room', 'fz', 0, rule, 0, 0)
        fr = A.m.collect(quiet=0.8, maxwait=4)
        msgs = [decode_reply('match', x[0], x[1]) for x in fr]
        A.match_stream += [norm_fields(*x) for x in msgs]
        rid = [dict(f).get('id') for n, f in msgs if n == 'sc_create_room_id']
        if not rid:
            return 'no room: %s' % [n for n, f in msgs]
        self.rid = rid[0]
        B.m.send_named('cs_room_join', self.rid)
        for side in (A, B):
            fr = side.m.collect(quiet=0.8, maxwait=4)
            side.match_stream += [norm_fields(*decode_reply('match', x[0], x[1])) for x in fr]
        if self.wt and self.wt.login() is not True:
            return 'watch login'
        A.g.send_named('cs_match_start', self.rid)
        self.collect()
        return 'ok'

    def setup_qm(self, rule):
        A, B = self.s
        A.m.send_named('cs_add_quickmatch_list', rule)
        time.sleep(1.0)
        B.m.send_named('cs_add_quickmatch_list', rule)
        got = {0: [], 1: []}
        t0 = time.time()
        ok = lambda k: any(n in ('sc_match_join_ok', 'sc_quickmatch_join_ok') for n, f in got[k])
        while time.time() - t0 < 20 and not (ok(0) and ok(1)):
            for k, side in enumerate((A, B)):
                fr = side.m.collect(quiet=0.2, maxwait=0.5)
                msgs = [decode_reply('match', x[0], x[1]) for x in fr]
                got[k] += msgs
                side.match_stream += [norm_fields(*x) for x in msgs]
        rid = [dict(f).get('id') for n, f in got[0] if n == 'sc_create_room_id']
        if not rid or not ok(1):
            return 'no qm: %s / %s' % ([n for n, f in got[0]], [n for n, f in got[1]])
        self.rid = rid[0]
        if self.wt and self.wt.login() is not True:
            return 'watch login'
        A.g.send_named('cs_match_start', self.rid)
        self.collect()
        return 'ok'

    def keepalive(self):
        # the original cuts a connection after 3 minutes without traffic (GAME_CHECK_CONNECT_TIME_INTERVAL);
        # Match and Watch connections are idle during the duel
        now = time.time()
        if now - getattr(self, 'last_ka', now - 1000) > 30:
            self.last_ka = now
            for x in self.s:
                for c in (x.m, x.g):
                    if c:
                        c.send(c.ka_id)
            if self.wt and self.wt.w:
                self.wt.w.send(self.wt.w.ka_id)

    def collect(self, quiet=QUIET):
        self.keepalive()
        res = par(*[lambda x=x: x.g.collect(quiet=quiet, maxwait=8) if x.g else [] for x in self.s])
        for x, fr in zip(self.s, res):
            if isinstance(fr, list):
                x.stream += nm('game', fr)
        if self.wt and self.wt.w:
            self.wt.poll()

    def send(self, who, name, args, cut=None):
        if cut is None:
            self.s[who].g.send_named(name, *args)
        else:  # FZ_TRUNC: the same command with its last `cut` payload bytes removed (Ruby reads nil fields)
            pay = encode_args('game', name, args)
            self.s[who].g.send(recv_index('game', name), pay[:max(0, len(pay) - cut)])
        self.collect()

    def drop(self, who):
        x = self.s[who]
        x.g.close(); x.g = None
        x.stream.append(['DROP', []])
        self.collect()

    def relogin(self, who):
        x = self.s[who]
        uid, key, x.ac2, _ = auth_login(H, self.base, x.user, 'pw' + x.user)
        x.g, gl, ok = service_login(H, self.base, 'game', uid, key)
        x.stream += [norm_fields(n, f) for n, f in gl if n not in ('nego_cert', 'login_cert')]
        self.collect()
        return ok is True

    def close(self):
        # PVP_CLOSE_GAP: seconds between the two players' closes; PVP_CLOSE_REV=1 closes the joiner first
        order = self.s[::-1] if os.environ.get('PVP_CLOSE_REV') else self.s
        for i, x in enumerate(order):
            if i and os.environ.get('PVP_CLOSE_GAP'): time.sleep(float(os.environ['PVP_CLOSE_GAP']))
            if os.environ.get('PVP_CLOSE_MODE') == 'logout' and getattr(x, 'g', None):
                x.g.send_named('logout')   # PVP_CLOSE_MODE=logout: a logout command on Game instead of a bare close
            else:
                x.close()
        if os.environ.get('PVP_CLOSE_MODE') == 'logout':
            time.sleep(1.0)
            [x.close() for x in self.s]
        if self.wt:
            self.wt.close()


def compare(a, b, a2):
    di, ndi = first_diff(a, b), first_diff(a, a2)
    td, tnd = duelfuzz.turn_diff(a, b, a2)
    return dict(diff_at=di, nd_at=ndi, turn_diff=td, turn_nd=tnd)


def run_pair(i, steps, seed, rule, out, watch=False):
    rng = random.Random(seed)
    a, b = 'fz%04d' % i, 'fz%04d' % (i + 1)
    w = 'fz%04d' % (i + 50) if watch else None
    st = [Stack(RUBY, a, b, w), Stack(RUST, a, b, w), Stack(RUBY2, a, b, w)]
    watch_at = rng.randint(3, 60) if watch else -1
    r = par(*[lambda s=s: s.setup(rule) for s in st])
    rec = dict(pair=[a, b], seed=seed, setup=r)
    if r[0] != 'ok' or r[2] != 'ok':
        rec['kind'] = 'setup_orig_fail'
    elif r[1] != 'ok':
        rec['kind'] = 'SETUP_DIFF'
    else:
        views = [View(), View()]
        if os.environ.get('FZ_FEATS'):
            import sqlite3
            fdb = sqlite3.connect(os.environ['FZ_FEATS'])
            for k, u in enumerate((a, b)):
                views[k].feat_req = duelfuzz.feat_reqs(fdb, 'av' + u[2:])
        for k in (0, 1):
            views[k].feed(st[0].s[k].stream)
        cmds = []
        # FZ_DROP: at a random step one side's Game connection closes (all three stacks at once) and the other
        # side plays on; FZ_DROP=relogin: the dropped side logs in to Game again a few steps later and plays on
        drop_at = rng.randint(3, int(os.environ.get('FZ_DROP_MAX', 60))) if os.environ.get('FZ_DROP') else -1
        drop_who, dropped, back_at = rng.choice([0, 1]), False, -1
        for k in range(steps):
            if views[0].finished and views[1].finished:
                break
            if k == drop_at and os.environ.get('FZ_DROP') == 'term':
                import subprocess
                subprocess.run(['/tmp/fz/work/termall.sh'])
                cmds.append(['X', 'term', []])
                break
            if k == drop_at:
                par(*[lambda s=s: s.drop(drop_who) for s in st])
                cmds.append(['X', 'drop', [drop_who]]); dropped = True
                views[drop_who].finished = True
                if os.environ.get('FZ_DROP') == 'relogin':
                    back_at = k + rng.randint(1, 6)
            if k == back_at:
                r2 = par(*[lambda s=s: s.relogin(drop_who) for s in st])
                cmds.append(['X', 'relogin', [drop_who, r2]])
                views[drop_who] = View()
                views[drop_who].feed(st[0].s[drop_who].stream[-50:])
            if dropped and back_at < 0 or k < back_at:
                who = 1 - drop_who
                name, args = pick(rng, views[who], 0.06)
                if name in ('cs_quest_abort',):
                    continue
                cmds.append([who, name, args])
                n0 = [len(st[0].s[0].stream), len(st[0].s[1].stream)]
                par(*[lambda s=s: s.send(who, name, args) for s in st])
                views[0].feed(st[0].s[0].stream[n0[0]:])
                views[1].feed(st[0].s[1].stream[n0[1]:])
                continue
            if k == watch_at:
                par(*[lambda s=s: s.wt.send('cs_watch_start', s.rid) for s in st])
                cmds.append(['W', 'cs_watch_start', []])
            if k == watch_at + 1:
                par(*[lambda s=s: (s.wt.send('cs_watch_command_get_start'), s.wt.send('cs_start_ok')) for s in st])
                cmds.append(['W', 'cs_watch_command_get_start+cs_start_ok', []])
            who = rng.choice([0, 1])
            name, args = pick(rng, views[who], 0.06)
            if name in ('cs_quest_abort',):
                continue
            cut = None
            if os.environ.get('FZ_TRUNC') and args and rng.random() < float(os.environ['FZ_TRUNC']):
                cut = rng.choice([1, 2, 3, 4, 5, 8, 100])
            cmds.append([who, name, args] + ([cut] if cut is not None else []))
            n0 = [len(s.s[0].stream) for s in st[:1]] + [len(st[0].s[1].stream)]
            par(*[lambda s=s: s.send(who, name, args, cut) for s in st])
            views[0].feed(st[0].s[0].stream[n0[0]:])
            views[1].feed(st[0].s[1].stream[n0[1]:])
        par(*[lambda s=s: s.collect(quiet=2.0) for s in st])
        rec['ncmd'] = len(cmds)
        rec['phase'] = [v.phase for v in views]
        rec['match'] = [compare(st[0].s[k].match_stream, st[1].s[k].match_stream, st[2].s[k].match_stream) for k in (0, 1)]
        rec['game'] = [compare(st[0].s[k].stream, st[1].s[k].stream, st[2].s[k].stream) for k in (0, 1)]
        if watch:
            rec['watch'] = compare(st[0].wt.stream, st[1].wt.stream, st[2].wt.stream)
            rec['watch_len'] = [len(x.wt.stream) for x in st]
        bad = any(g['turn_diff'] >= 0 or (g['diff_at'] >= 0 and (g['nd_at'] < 0 or g['diff_at'] < g['nd_at'])) for g in rec['game'] + rec['match'] + ([rec['watch']] if watch else []))
        rec['kind'] = 'DIFF' if bad else 'same'
        with open(out.name.replace('.jsonl', '.streams.jsonl'), 'a') as f:
            f.write(json.dumps(dict(pair=[a, b], cmds=cmds,
                                    game=[[s.s[k].stream for s in st] for k in (0, 1)],
                                    match=[[s.s[k].match_stream for s in st] for k in (0, 1)],
                                    watch=[s.wt.stream for s in st] if watch else None), ensure_ascii=False, default=str) + '\n')
    out.write(json.dumps(rec, ensure_ascii=False, default=str) + '\n')
    out.flush()
    [s.close() for s in st]
    return rec['kind']


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--pairs', default='100-101')
    ap.add_argument('--steps', type=int, default=150)
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--rule', type=int, default=1)
    ap.add_argument('--out', default='/tmp/fz/pvp.jsonl')
    ap.add_argument('--watch', action='store_true')
    o = ap.parse_args()
    lo, hi = map(int, o.pairs.split('-'))
    with open(o.out, 'a') as out:
        for i in range(lo, hi + 1, 2):
            t = time.time()
            r = run_pair(i, o.steps, o.seed * 100000 + i, o.rule, out, o.watch)
            print(i, r, '%.0fs' % (time.time() - t), flush=True)


if __name__ == '__main__':
    main()
