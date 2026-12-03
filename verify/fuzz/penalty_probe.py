"""Close A's Game connection mid-duel, then B's a second later; who gets penalty_id?"""
import sys, time, socket, subprocess, sqlite3
sys.path.insert(0, '/tmp/fz/work')
from pvpfuzz import Stack
from difffuzz import par
a, b = sys.argv[1], sys.argv[2]
order = sys.argv[3] if len(sys.argv) > 3 else 'AB'
st = [Stack(16000, a, b), Stack(17000, a, b)]
print(par(*[lambda s=s: s.setup(1) for s in st]))
for s in st:
    s.send(0, 'cs_start_ok', []); s.send(1, 'cs_start_ok', [])
first, second = (0, 1) if order == 'AB' else (1, 0)
for s in st:
    s.s[first].g.close()
time.sleep(1.5)
for s in st:
    s.s[second].g.close()
time.sleep(1.5)
def mc(key):
    so = socket.create_connection(('127.0.0.1', 11213)); so.sendall(b'get unlight:' + key.encode() + b'\r\n'); time.sleep(0.2)
    r = so.recv(4096); so.close(); return b'VALUE' in r
uid = dict(sqlite3.connect('/tmp/fz/rustdb2/game.db').execute("select name,id from players where name in (?,?)", (a, b)).fetchall())
rs = dict(sqlite3.connect('/tmp/fz/rustdb2/game.db').execute("select key, value from rs_cache where key like 'penalty_id:%'").fetchall())
for n in (a, b):
    print(n, 'ruby penalty', mc('penalty_id:%d' % uid[n]), 'rust penalty', ('penalty_id:%d' % uid[n]) in rs)
