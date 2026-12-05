"""hugeprobe.py BASE USER: log in to Lobby, print each reply's name and payload size (big ones), and the total"""
import sys
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user = int(sys.argv[1]), sys.argv[2]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, sys.argv[3] if len(sys.argv)>3 else 'lobby', uid, key)
tot = 0
for m in slog:
    n = repr(m)
    tot += len(n)
    if len(n) > 2000: print(str(m)[:60], len(n), __import__('hashlib').md5(n.encode()).hexdigest()[:8])
print('login msgs', len(slog), 'chars', tot)
for cmd in ('cs_request_avater_info', 'cs_request_friend_info'):
    try:
        c.send_named(cmd)
    except Exception as e:
        print(cmd, 'send error', e); continue
    msgs, ok = c.barrier(maxwait=30)
    import hashlib
    print(cmd, ok, [(m[0], len(m[1])) for m in msgs][:8], hashlib.md5(repr(msgs).encode()).hexdigest()[:8])
