"""clockjump.py TIMEFILE JUMP USER SERVICE...: on each stack (ruby 13000, rust 14000, ruby2 15000) USER logs in to Auth
and to each SERVICE and sends cs_keep_alive every 10 s. After 30 s the servers' wall clock jumps by JUMP seconds
(libfaketime offset file, stack.sh FZ_FAKETIME); the monotonic clock is not faked. Prints, per stack and service,
when the server closed the connection (seconds after the jump) or 'open' after 150 s."""
import sys, time, threading
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
tf, jump, user, svcs = sys.argv[1], int(sys.argv[2]), sys.argv[3], sys.argv[4:]
open(tf, 'w').write('+0\n')
res = {}
t0 = time.time()
import os
KA_STOP = float(os.environ.get('FZ_KA_STOP', '1e9'))
END = float(os.environ.get('FZ_END', '180'))
def run(name, base):
    uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
    conns = {}
    for s in svcs:
        c, slog, ok = service_login('127.0.0.1', base, s, uid, key)
        conns[s] = c
    closed = {}
    while time.time() - t0 < END:
        for s, c in conns.items():
            if s in closed: continue
            if time.time() - t0 < KA_STOP: msgs, ok = c.barrier(maxwait=3)
            else: c.collect(quiet=0.2, maxwait=0.5)
            if c.closed:
                closed[s] = round(time.time() - t0 - 30)
        time.sleep(10 if time.time() - t0 < KA_STOP else 5)
    res[name] = {s: closed.get(s, 'open') for s in svcs}
ts = [threading.Thread(target=run, args=a) for a in (('ruby', 13000), ('rust', 14000), ('ruby2', 15000))]
for t in ts: t.start()
time.sleep(30); open(tf, 'w').write('%+d\n' % jump); print('jumped', jump, flush=True)
for t in ts: t.join()
for n in ('ruby', 'rust', 'ruby2'): print(n, res.get(n))
