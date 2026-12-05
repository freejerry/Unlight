"""pipeprobe.py BASE USER MODE N WAIT: one Lobby connection.
burst: N commands (cs_request_achievement_info / cs_event_serial_code / cs_keep_alive in turn) in one write, then
       nothing read for WAIT s, then everything read back; prints reply-name counts, order hash and close state.
half:  N commands, then shutdown(SHUT_WR); prints what arrives until the server closes (WAIT s max)."""
import sys, time, socket, hashlib, collections
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, mode, n, wait = int(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4]), float(sys.argv[5])
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
seq = [('cs_request_achievement_info',), ('cs_event_serial_code', 'ABCDEFGH', 'x'), ('cs_keep_alive',)]
data = b''
for i in range(n):
    s = seq[i % 3]
    data += c.frame(recv_index('lobby', s[0]), encode_args('lobby', s[0], s[1:]))
if mode == 'burst':
    c.s.settimeout(60); c.s.sendall(data)
    time.sleep(wait)
    msgs = c.collect(quiet=1.5, maxwait=120)
elif mode == 'lo':
    # the N commands and cs_logout in one write; the server closes the connection itself
    c.s.sendall(data + c.frame(recv_index('lobby', 'logout'), encode_args('lobby', 'logout', ())))
    msgs = c.collect(quiet=wait, maxwait=wait * 3)
elif mode == 'lo2':
    # the N commands in one write, cs_logout in a second write 0.5 s later
    c.s.sendall(data); time.sleep(0.5)
    c.s.sendall(c.frame(recv_index('lobby', 'logout'), encode_args('lobby', 'logout', ())))
    msgs = c.collect(quiet=wait, maxwait=wait * 3)
else:
    c.s.sendall(data); c.s.shutdown(socket.SHUT_WR)
    msgs = c.collect(quiet=wait, maxwait=wait * 3)
names = [str(decode_reply('lobby', m[0], m[1])[0]) if False else m[0] for m in msgs]
names = [CMDS[SERVICE_TABLE['lobby']]['send'][i]['name'] for i in names]
print(len(names), dict(collections.Counter(names)), hashlib.md5(' '.join(names).encode()).hexdigest()[:8], 'closed' if c.closed else 'open')
