"""splitprobe.py BASE USER CASES: one Lobby connection; each case "cmd@cut" writes the frame of cmd
(achv = cs_request_achievement_info, ka = cs_keep_alive, ser = cs_event_serial_code) in two writes split at byte cut,
0.3 s apart, followed (0.3 s later) by a whole achv frame; prints the reply names per case."""
import sys, time
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, cases = int(sys.argv[1]), sys.argv[2], sys.argv[3]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
F = {'achv': ('cs_request_achievement_info',), 'ka': ('cs_keep_alive',), 'ser': ('cs_event_serial_code', 'ABCDEFGH', 'x')}
def fr(k):
    s = F[k]; return c.frame(recv_index('lobby', s[0]), encode_args('lobby', s[0], s[1:]))
names = CMDS[SERVICE_TABLE['lobby']]['send']
out = []
for case in cases.split(','):
    k, cut = case.split('@'); cut = int(cut)
    d = fr(k)
    for part in (d[:cut], d[cut:]):
        if part: c.s.sendall(part)
        time.sleep(0.3)
    c.s.sendall(fr('achv'))
    msgs = c.collect(quiet=0.8, maxwait=4)
    out.append(case + '=' + '+'.join(names[m[0]]['name'].replace('sc_', '') for m in msgs) + ('!closed' if c.closed else ''))
    if c.closed: break
print(' '.join(out))
