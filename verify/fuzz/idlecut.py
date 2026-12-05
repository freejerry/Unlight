"""idlecut.py USER: log in to Match on each stack, create a room, then stay silent and print when the server's
idle check logs the player out (sc_room_exit_success / sc_channel_exit_success), seconds after the last send."""
import sys, time, threading
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import RUBY, RUST, RUBY2
user = sys.argv[1]
def go(base, out):
    uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
    c, _, ok = service_login('127.0.0.1', base, 'match', uid, key)
    c.send_named('cs_create_room', 'idle', 0, 1, 0, 0)
    t0 = time.time()
    seen = []
    while time.time() - t0 < 260:
        for m in c.collect(quiet=0.5, maxwait=1.0):
            n = decode_reply('match', m[0], m[1])[0]
            if n not in ('sc_matching_info_update', 'sc_create_room_id'):
                seen.append((round(time.time() - t0), n))
    out[base] = seen
out = {}
ts = [threading.Thread(target=go, args=(b, out)) for b in (RUBY, RUST, RUBY2)]
[t.start() for t in ts]; [t.join() for t in ts]
for b in (RUBY, RUST, RUBY2):
    print(b, out.get(b))
