"""saltprobe.py BASE DB USER: auth_start, then auth_get_matcher with a dummy matcher even without auth_return;
prints the replies and the player's state/penalty after each step"""
import sys, sqlite3, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, db, user = int(sys.argv[1]), sys.argv[2], sys.argv[3]
def row(): return sqlite3.connect(db).execute("select state,penalty,salt from players where name=?", (user,)).fetchone()
c = Conn('127.0.0.1', base + PORT_OFFSET['auth'], 'auth')
cl = SrpClient(user, 'pw' + user)
c.send_named('auth_start', user, cl.A)
fr = c.collect(quiet=0.5, maxwait=5)
print('start', [decode_reply('auth', m[0], m[1])[0] for m in fr], 'closed', c.closed, row())
c.send_named('auth_get_matcher', '0' * 40)
fr = c.collect(quiet=0.5, maxwait=5)
print('matcher', [decode_reply('auth', m[0], m[1])[0] for m in fr], 'closed', c.closed, row())
