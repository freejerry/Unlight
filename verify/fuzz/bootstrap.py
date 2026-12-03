"""Create test players through the Ruby Auth/Lobby (protocol only), so the snapshot is
an ordinary state of the original server. Usage: bootstrap.py BASE N_WITH_AVATAR N_BARE"""
import random, sys
from fuzzlib import *

base = int(sys.argv[1]); n_av = int(sys.argv[2]); n_bare = int(sys.argv[3]); start = int(sys.argv[4]) if len(sys.argv) > 4 else 0
H = '127.0.0.1'
rng = random.Random(1234)
PARTS = [1, 2, 3, 5, 6, 7, 10, 11, 12, 15, 16, 17, 24, 25, 26, 27, 28, 29, 32, 33, 34, 37, 38, 39]
CARDS = [1, 21, 31, 101, 111]

def register(name, pw):
    salt = '%016x' % rng.getrandbits(64)
    c = Conn(H, base + 1, 'auth')
    c.send_named('register', name, name + '@x', salt, make_verifier(name, pw, salt), 0)
    r = c.collect(quiet=0.3, maxwait=5)
    c.close()
    return [decode_reply('auth', m[0], m[1]) for m in r]

for i in range(start, n_av + n_bare):
    name = 'fz%04d' % i
    print(name, register(name, 'pw' + name))
    if i < n_av:
        uid, key, ac, log = auth_login(H, base, name, 'pw' + name)
        lc, llog, ok = service_login(H, base, 'lobby', uid, key)
        parts = ','.join(str(p) for p in rng.sample(PARTS, 3))
        card = rng.choice(CARDS)
        lc.send_named('cs_create_avatar', 'av%04d' % i, parts, str(card), 0)
        msgs, ok2 = lc.barrier()
        print('  ', uid, ok, [decode_reply('lobby', m[0], m[1])[0] for m in msgs])
        lc.send_named('logout'); lc.close(); ac.close()
