"""D16: cache TTL granularity. Comment A on profound 777; ~5 min later request the comments (the list,
still holding A, is cached for 10 s); 9.5 s later request again. memcached counts expiry on a whole-second
clock, so the original's entry is already gone and the DB query (created_at > now-5min) drops A; Rust's
microsecond expiry still serves the cached list with A."""
import sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import par
user = sys.argv[1]; prf = int(sys.argv[2]) if len(sys.argv) > 2 else 777
import os
bases = [int(x) for x in os.environ.get("FZ_BASES", "13000,14000").split(",")[:2]]
conns = []
for b in bases:
    uid, key, ac, _ = auth_login('127.0.0.1', b, user, 'pw' + user)
    c, _, ok = service_login('127.0.0.1', b, 'raid-chat', uid, key)
    conns.append(c)
def req(name, *a):
    out = []
    for c in conns:
        c.send_named(name, *a)
    for c in conns:
        m, ok = c.barrier()
        out.append([(decode_reply('raid-chat', x[0], x[1])[1]) for x in m])
    return out
print('set A', req('cs_set_comment', prf, 'A-old', 0))
t0 = time.time()
# wait until 5 min minus ~1 s, then align to .9 of a second
target = t0 + 298.0
while time.time() < target:
    time.sleep(0.5)
    for c in conns:  # keep sockets alive
        c.send(c.ka_id); c.collect(quiet=0.05, maxwait=0.2)
t1 = time.time()
print('t+%.1f request 1' % (time.time() - t0), req('cs_request_comment', prf, 0))
while time.time() < t1 + 9.85:
    time.sleep(0.01)
print('t+%.1f request 2' % (time.time() - t0), req('cs_request_comment', prf, 0))
