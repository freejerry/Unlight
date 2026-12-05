"""kill9.py SECS SERVICE...: on ruby/rust/ruby2 players fz0000..fz0019 log in to Auth and each SERVICE (one after
another, same order on every stack) and hold the connections for SECS seconds, so the servers can be killed with
everyone online. Prints the number of logins that worked per stack."""
import sys, time, threading
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
secs, svcs = float(sys.argv[1]), sys.argv[2:]
res = {}
def run(name, base):
    conns, n = [], 0
    for i in range(20):
        u = 'fz%04d' % i
        try:
            uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
            for s in svcs:
                c, slog, ok = service_login('127.0.0.1', base, s, uid, key)
                conns.append(c); n += ok
        except Exception as e:
            print(name, u, 'error', e)
    res[name] = n
    print(name, 'logged in', n, flush=True)
    time.sleep(secs)
ts = [threading.Thread(target=run, args=a) for a in (('ruby', 13000), ('rust', 14000), ('ruby2', 15000))]
for t in ts: t.start()
for t in ts: t.join()
