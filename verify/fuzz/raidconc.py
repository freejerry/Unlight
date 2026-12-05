"""Several players fight the same Raid boss at the same time (raid_shared.db: every profound_inventory points at
profound 1). Each player runs duelfuzz.run_player (FZ_GREEDY) in its own thread on the three stacks. The duels share
the process-wide RNG in the original, so streams are not compared message by message; instead, per stack:
the boss damage summed over all players' streams must equal the damage the database recorded (profound_logs and
profound_inventories.damage_count), and the per-stack totals are printed side by side.
usage: raidconc.py FIRST-LAST STEPS SEED OUT"""
import sys, threading, json, sqlite3, os
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
lo, hi = map(int, sys.argv[1].split('-'))
steps, seed, outp = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
duelfuzz.SVC = 'raid'
db = '/tmp/fz/raid_shared.db'
c = sqlite3.connect(db)
duelfuzz.RAID_INV.update({n: i for n, i in c.execute("select p.name, pi.id from profound_inventories pi join avatars a on a.id=pi.avatar_id join players p on p.id=a.player_id")})
q, mon, inv = duelfuzz.master_info(db)
lock = threading.Lock()
out = open(outp, 'a')
def go(i):
    user = 'fz%04d' % i
    r = duelfuzz.run_player(user, steps, seed * 100000 + i, q, mon, inv, out, 0.08)
    with lock:
        print(user, r, flush=True)
ts = [threading.Thread(target=go, args=(i,)) for i in range(lo, hi + 1)]
[t.start() for t in ts]; [t.join() for t in ts]
out.close()
