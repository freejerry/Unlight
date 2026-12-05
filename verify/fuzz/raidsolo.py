"""raidsolo.py FIRST-LAST STEPS SEED OUT DB: like raidconc.py, but each stack plays from its own view (the duels draw
from a shared RNG in the original, so hands differ between stacks and lockstep commands would be invalid on the others).
Every (player, stack) pair runs in its own thread; streams are written per stack for raidcheck.py / raidinv.py."""
import sys, threading, json, sqlite3, os, random
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
from duelfuzz import Stack, View, pick
lo, hi = map(int, sys.argv[1].split('-'))
steps, seed, outp, db = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4], sys.argv[5]
duelfuzz.SVC = 'raid'
c = sqlite3.connect(db)
inv = {n: i for n, i in c.execute("select p.name, pi.id from profound_inventories pi join avatars a on a.id=pi.avatar_id join players p on p.id=a.player_id")}
res = {}
lock = threading.Lock()
def go(i, k, base):
    user = 'fz%04d' % i
    rng = random.Random(seed * 100000 + i * 10 + k)
    s = Stack(base)
    if s.login(user, 'pw' + user) is not True:
        with lock: res[(user, k)] = ['LOGINFAIL']
        return
    s.send('cs_boss_duel_start', [inv[user], 5, 1])
    v = View(); v.feed(s.stream)
    for _ in range(steps):
        if v.finished:
            break
        name, args = pick(rng, v, 0.08)
        s.send(name, args)
        v.feed(s.steps[-1])
    s.send('cs_keep_alive', [], quiet=3.0)
    s.close()
    with lock:
        res[(user, k)] = s.stream
ts = [threading.Thread(target=go, args=(i, k, b)) for i in range(lo, hi + 1) for k, b in enumerate((duelfuzz.RUBY, duelfuzz.RUST, duelfuzz.RUBY2))]
[t.start() for t in ts]; [t.join() for t in ts]
with open(outp, 'w') as f:
    for i in range(lo, hi + 1):
        u = 'fz%04d' % i
        f.write(json.dumps(dict(user=u, ruby=res.get((u, 0), []), rust=res.get((u, 1), []), ruby2=res.get((u, 2), [])), ensure_ascii=False) + '\n')
print('done', len(res))
