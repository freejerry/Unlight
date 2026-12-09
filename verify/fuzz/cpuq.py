"""CPU quick match (ranked channel with cpu_matching_type, FZ_CH_RULE=4 FZ_CH_CPU=1 FZ_CH_CPU_COND='0~0:ROOM').
Every player registers with cs_add_quickmatch_list at once; cpuq.db spaces BPs so nobody pairs with another player,
so each one waits out the matching time limit (60-120 s) and is put in a CPU room. Then the duels are played one
player at a time (seeded duels share the original's Kernel RNG) on Game: cs_match_start, then View/pick (FZ_GREEDY,
FZ_LOGIC). Match and Game streams are compared per player.  usage: cpuq.py FIRST N STEPS SEED OUT"""
import os, sys, json, time, random
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
duelfuzz.SVC = 'game'
from duelfuzz import View, pick
from pvpfuzz import Side, Watcher, nm, compare
from fuzzlib import decode_reply
from difffuzz import par, norm_fields, RUBY, RUST, RUBY2
first, n, steps, seed, outp = int(sys.argv[1]), int(sys.argv[2]), int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
users = ['fz%04d' % (first + i) for i in range(n)]
NOISE = float(os.environ.get('CPQ_NOISE', 0.1))
DROP = ('sc_keep_alive', 'sc_matching_info_update', 'sc_delete_room_id')

class St:
    def __init__(self, base):
        self.base = base
        self.s = {u: Side(base, u) for u in users}
        self.rid = {}
        self.last_ka = 0
    def ka(self, force=False):
        if force or time.time() - self.last_ka > 20:
            self.last_ka = time.time()
            for x in self.s.values():
                for c in (getattr(x, 'm', None), getattr(x, 'g', None)):
                    if c: c.send(c.ka_id)
    def login(self):
        return [self.s[u].login() for u in users]
    def queue(self, wait):
        for u in users:
            self.s[u].m.send_named('cs_add_quickmatch_list', 1)
        t0 = time.time()
        while time.time() - t0 < wait and len(self.rid) < len(users):
            self.ka()
            for u in users:
                x = self.s[u]
                fr = x.m.collect(quiet=0.05, maxwait=0.2)
                for m in fr:
                    nme, f = decode_reply('match', m[0], m[1])
                    if nme == 'sc_match_join_ok':
                        self.rid[u] = dict(f).get('id')
                    x.match_stream.append(norm_fields(nme, f))
            time.sleep(0.5)
        for u in users:   # the Game side of everyone saw nothing yet; keep its greeting
            x = self.s[u]
            x.stream += nm('game', x.g.collect(quiet=0.3, maxwait=1))
        return len(self.rid)
    def start(self, u):
        self.ka(True)
        self.s[u].g.send_named('cs_match_start', self.rid[u])
        return self.col(u, 2.0)
    def col(self, u, quiet=1.0):
        self.ka()
        x = self.s[u]
        fr = nm('game', x.g.collect(quiet=quiet, maxwait=8))
        x.stream += fr
        return fr
    def send(self, u, name, args):
        self.s[u].g.send_named(name, *args)
        return self.col(u)
    def close(self):
        [x.close() for x in self.s.values()]

st = [St(RUBY), St(RUST), St(RUBY2)]
print('login', [all(r is True for r in x) for x in par(*[lambda s=s: s.login() for s in st])], flush=True)
print('matched', par(*[lambda s=s: s.queue(float(os.environ.get('CPQ_WAIT', 170))) for s in st]), flush=True)
recs = []
tainted = None   # an unfinished duel keeps drawing from the original's process-wide Kernel RNG
with open(outp, 'w') as out, open(outp.replace('.jsonl', '.streams.jsonl'), 'w') as sout:
    for i, u in enumerate(users):
        rec = dict(user=u, rid=[s.rid.get(u) for s in st])
        if any(u not in s.rid for s in st):
            rec['kind'] = 'no_cpu_room'
        else:
            rng = random.Random(seed * 1000 + i)
            v = View()
            v.feed(par(*[lambda s=s: s.start(u) for s in st])[0])
            cmds = []
            rep = None
            if os.environ.get('CPQ_REPLAY'):   # CPQ_REPLAY=streams.jsonl: send that run's commands for this user
                rep = next(json.loads(l)['cmds'] for l in open(os.environ['CPQ_REPLAY']) if json.loads(l)['user'] == u)
            WAT = os.environ.get('CPQ_WATCH')   # CPQ_WATCH=1: fz(first+50+i) watches the duel from a random step
            wat_at = rng.randint(2, 30) if WAT else -1
            if WAT:
                ws = [Watcher(s.base, 'fz%04d' % (150 + i)) for s in st]
                par(*[lambda w=w: w.login() for w in ws])
            for k in range(len(rep) if rep else steps):
                if WAT and k == wat_at:
                    par(*[lambda w=w, s=s: w.send('cs_watch_start', s.rid[u]) for w, s in zip(ws, st)])
                if WAT and k == wat_at + 1:
                    par(*[lambda w=w: (w.send('cs_watch_command_get_start'), w.send('cs_start_ok')) for w in ws])
                if WAT and k > wat_at:
                    par(*[lambda w=w: w.poll(0.05) for w in ws])
                    if k % 20 == 0:
                        [w.w.send(w.w.ka_id) for w in ws if w.w]
                if v.finished and not rep:
                    break
                name, args = rep[k] if rep else pick(rng, v, NOISE)
                cmds.append([name, args])
                v.feed(par(*[lambda s=s: s.send(u, name, args) for s in st])[0])
            par(*[lambda s=s: s.col(u, 3.0) for s in st])
            rec['phase'], rec['ncmd'] = v.phase, len(cmds)
            if WAT:
                par(*[lambda w=w: w.poll(2.0) for w in ws])
                rec['watch'] = compare(*[w.stream for w in ws]); rec['watch_len'] = [len(w.stream) for w in ws]
                wstreams = [w.stream for w in ws]
                [w.close() for w in ws]
            ms = [[m for m in s.s[u].match_stream if m[0] not in DROP] for s in st]
            rec['match'] = compare(*ms)
            rec['game'] = compare(*[s.s[u].stream for s in st])
            g, mm = rec['game'], rec['match']
            bad = lambda c: c['turn_diff'] >= 0 or (c['diff_at'] >= 0 and (c['nd_at'] < 0 or c['diff_at'] < c['nd_at']))
            rec['after_unfinished'] = tainted
            if not v.finished and tainted is None:
                tainted = u
            rec['kind'] = 'DIFF' if bad(g) or bad(mm) or (WAT and bad(rec['watch'])) else 'same'
            rec['len'] = [len(s.s[u].stream) for s in st]
            sout.write(json.dumps(dict(user=u, cmds=cmds, game=[s.s[u].stream for s in st], match=ms, watch=wstreams if WAT else None), ensure_ascii=False, default=str) + '\n')
        out.write(json.dumps(rec, ensure_ascii=False, default=str) + '\n'); out.flush()
        print(u, rec['kind'], 'taint=%s' % rec.get('after_unfinished'), rec.get('phase'), rec.get('ncmd'), rec.get('len'), rec.get('game'), rec.get('watch'), rec.get('watch_len'), flush=True)
[s.close() for s in st]
