# dblock.py DELAY HOLD DB...: after DELAY s, take an exclusive lock on every DB at once and hold it HOLD s
import sqlite3, sys, time, threading
delay, hold = float(sys.argv[1]), float(sys.argv[2])
time.sleep(delay)
cs = []
for p in sys.argv[3:]:
    c = sqlite3.connect(p, timeout=30, isolation_level=None); cs.append(c)
for c in cs: c.execute('BEGIN EXCLUSIVE')
print('locked', time.time(), flush=True)
time.sleep(hold)
for c in cs: c.execute('COMMIT')
print('unlocked', time.time(), flush=True)
