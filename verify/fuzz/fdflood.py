"""fdflood.py BASE N: open N idle TCP connections to the Lobby port of a stack, then (holding them) log fz0019 in
to Lobby and run a keep-alive barrier; prints whether that worked, then closes the idle ones and tries again."""
import sys, socket, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, n = int(sys.argv[1]), int(sys.argv[2])
socks = []
for i in range(n):
    try:
        s = socket.create_connection(('127.0.0.1', base + 2), timeout=5); socks.append(s)
    except OSError as e:
        print('connect fail at', i, e); break
time.sleep(3)
def tryit():
    try:
        uid, key, ac, _ = auth_login('127.0.0.1', base, 'fz0019', 'pwfz0019')
        c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key, wait=5)
        msgs, ok2 = c.barrier(maxwait=5)
        r = 'login %s barrier %s' % (ok, ok2)
        c.close(); ac.close()
        return r
    except Exception as e:
        return 'error %r' % e
print('held', len(socks), '->', tryit())
for s in socks: s.close()
time.sleep(3)
print('released ->', tryit())
