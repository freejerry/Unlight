"""qconc.py FIRST-LAST STEPS SEED OUT [--mode quest|raid] [--db DB]: duelfuzz.run_player for several players at
once, one thread each, so their duels run side by side in one Quest (or Raid) process. Every par() call (one
command to all three stacks and its replies) holds one global lock, so the stacks see the players' commands in
the same interleaving. With FZ_KERNEL_SRAND / UNLIGHT_KERNEL_SRAND set, all draws restart from a known state at
each command; without FZ_DUEL_SEED the duels draw from the process generator, which they share."""
import sys, threading, time, argparse, sqlite3
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
ap = argparse.ArgumentParser()
ap.add_argument('players'); ap.add_argument('steps', type=int); ap.add_argument('seed', type=int); ap.add_argument('out')
ap.add_argument('--mode', default='quest'); ap.add_argument('--db', default='/tmp/fz/duel.db'); ap.add_argument('--noise', type=float, default=0.08)
o = ap.parse_args()
lock = threading.Lock()
orig_par = duelfuzz.par
def par(*fs):
    with lock:
        return orig_par(*fs)
duelfuzz.par = par
if o.mode == 'raid':
    duelfuzz.SVC = 'raid'
    c = sqlite3.connect(o.db)
    duelfuzz.RAID_INV.update({n: i for n, i in c.execute("select p.name, pi.id from profound_inventories pi join avatars a on a.id=pi.avatar_id join players p on p.id=a.player_id")})
q, mon, inv = duelfuzz.master_info(o.db)
lo, hi = map(int, o.players.split('-'))
out = open(o.out, 'a')
def run(i):
    user = 'fz%04d' % i
    t = time.time()
    r = duelfuzz.run_player(user, o.steps, o.seed * 100000 + i, q, mon, inv, out, o.noise)
    print(user, r, '%.0fs' % (time.time() - t), flush=True)
ts = [threading.Thread(target=run, args=(i,)) for i in range(lo, hi + 1)]
for t in ts: t.start(); time.sleep(0.3)
for t in ts: t.join()
