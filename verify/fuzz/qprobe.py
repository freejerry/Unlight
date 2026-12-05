"""qprobe.py BASE USER MAP TIME N: cs_get_quest N times on one Quest connection, then list the new quest rows."""
import sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, m, t, n = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5])
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'quest', uid, key)
for i in range(n):
    c.send_named('cs_get_quest', m, t)
    msgs, _ = c.barrier()
    print([decode_reply('quest', x[0], x[1]) for x in msgs])
c.close(); ac.close()
