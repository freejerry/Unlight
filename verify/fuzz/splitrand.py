"""splitrand.py BASE USER SEED0 N: one Lobby connection; for each seed, 12 random frames (achievement info, keep-alive,
serial code with random strings, friend list, deck name update) are joined and written in 2-5 pieces cut at random
byte positions, 0.15 s apart, then a whole keep-alive; prints a hash of the reply names and contents per seed."""
import sys, time, random, hashlib, json
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, s0, n = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
names = CMDS[SERVICE_TABLE['lobby']]['send']
def fr(name, *a): return c.frame(recv_index('lobby', name), encode_args('lobby', name, a))
res = []
for sd in range(s0, s0 + n):
    r = random.Random(sd)
    frames = []
    for _ in range(12):
        k = r.randrange(4)
        if k == 0: frames.append(fr('cs_request_achievement_info'))
        elif k == 1: frames.append(fr('cs_keep_alive'))
        elif k == 2: frames.append(fr('cs_event_serial_code', ''.join(r.choice('AB\n\x00z') for _ in range(r.randrange(0, 30))), 'p'))
        else: frames.append(fr('cs_update_deck_name', r.randrange(3), 'n' * r.randrange(0, 12)))
    data = b''.join(frames)
    cuts = sorted(r.sample(range(1, len(data)), r.randrange(1, 5)))
    prev = 0
    for ct in cuts + [len(data)]:
        c.s.sendall(data[prev:ct]); prev = ct; time.sleep(0.15)
    c.s.sendall(fr('cs_keep_alive'))
    msgs = c.collect(quiet=0.8, maxwait=6)
    desc = [names[m[0]]['name'] if m[0] < len(names) else str(m[0]) for m in msgs]
    h = hashlib.md5(repr([(m[0], m[1]) for m in msgs]).encode()).hexdigest()[:6]
    res.append('%d:%d:%s%s' % (sd, len(desc), h, '!closed' if c.closed else ''))
    if c.closed: break
print(' '.join(res))
