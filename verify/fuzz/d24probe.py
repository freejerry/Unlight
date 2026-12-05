"""d24probe.py PLAYER_ID RUBY_DB RUST_DB: negotiate straight into Lobby with the session key stored in each stack's
database (no new Auth login), to show what a player left in ST_LOGIN after a SIGTERM restart can do."""
import sys, sqlite3
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import service_login
pid = int(sys.argv[1])
for base, db in ((13000, sys.argv[2]), (14000, sys.argv[3])):
    key = sqlite3.connect(db).execute('select session_key from players where id=?', (pid,)).fetchone()[0]
    c, log, ok = service_login('127.0.0.1', base, 'lobby', pid, key)
    print(base, ok, [n for n, f in log][:6])
