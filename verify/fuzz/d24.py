"""d24.py USER SERVICE: log USER in to SERVICE on each main stack and keep the connection open (the caller then
stops the servers with SIGTERM via stack.sh down)."""
import sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login
from difffuzz import RUBY, RUST, RUBY2
user, svc = sys.argv[1], sys.argv[2]
keep = []
for b in (RUBY, RUST, RUBY2):
    uid, key, ac, _ = auth_login('127.0.0.1', b, user, 'pw' + user)
    c, _, ok = service_login('127.0.0.1', b, svc, uid, key)
    keep.append((ac, c)); print(b, uid, ok, flush=True)
time.sleep(float(sys.argv[3]) if len(sys.argv) > 3 else 30)
