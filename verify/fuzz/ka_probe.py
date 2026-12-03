"""Match login on Ruby and Rust (FZ_BASES first two), then list every message with its arrival time
for 4 s after the login barrier, to see whether Rust sends an extra sc_keep_alive."""
import os, sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
user = sys.argv[1]
for b in [int(x) for x in os.environ.get('FZ_BASES', '13000,14000').split(',')[:2]]:
    uid, key, ac, _ = auth_login('127.0.0.1', b, user, 'pw' + user)
    t = time.time()
    c, ml, ok = service_login('127.0.0.1', b, 'match', uid, key)
    login = [n for n, f in ml]
    fr = c.collect(quiet=4.0, maxwait=4.5)
    print(b, 'login:', login, 'after:', [decode_reply('match', m[0], m[1])[0] for m in fr], '%.2fs' % (time.time() - t))
    c.close(); ac.close()
