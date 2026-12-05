"""bonusdist.py BASE DB USER N OUT: N Lobby logins of USER, each after setting players.login_at to 2000-01-01 in the
running server's database, so every login pays the random login bonus; one JSON line per login (sc_login_bonus)."""
import sys, json, sqlite3, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, dbp, user, n, outp = int(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4]), sys.argv[5]
with open(outp, 'w') as out:
    for i in range(n):
        db = sqlite3.connect(dbp, timeout=30)
        db.execute("update players set login_at='2000-01-01 00:00:00.000000' where name=?", (user,)); db.commit(); db.close()
        uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
        c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
        b = [dict(f) for nm, f in slog if nm == 'sc_login_bonus']
        out.write(json.dumps(b) + '\n'); out.flush()
        try: c.send_named('logout')
        except Exception: pass
        c.close(); ac.close()
