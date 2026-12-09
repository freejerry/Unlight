# stparse.py strace_file t_from_rt_us t_to_rt_us fdmap(name=fd,...) [rt_minus_mono_us]
# Prints the server syscalls on the named fds in the window, in µs (realtime as strace -ttt, and monotonic if an offset is given),
# with kernel receive stamps (SO_TIMESTAMPNS cmsg of the server's own MSG_PEEK recvmsg) and a per-fd summary.
import sys, re
f, a, b, fm = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
off = int(sys.argv[5]) if len(sys.argv) > 5 else None
fds = {int(v): k for k, v in (x.split('=') for x in fm.split(','))}
pend = {}
rx = re.compile(r'^(\d+) (\d+)\.(\d+) (.*)$')
def name(fd): return fds.get(fd)
out = []
for line in open(f):
    m = rx.match(line.rstrip('\n'))
    if not m: continue
    tid, s, us_, rest = m.groups(); t = int(s) * 1000000 + int(us_)
    if '<unfinished ...>' in rest:
        pend[tid] = rest.split('<unfinished')[0]; continue
    if 'resumed>' in rest:
        rest = pend.pop(tid, '') + rest.split('resumed>', 1)[1]
    if t < a or t > b: continue
    mm = re.match(r'(\w+)\((\d+)', rest)
    if not mm: continue
    sc, fd = mm.group(1), int(mm.group(2))
    if sc.startswith('epoll') or name(fd) is None: continue
    ret = rest.rsplit('=', 1)[-1].strip()
    if 'EAGAIN' in ret: continue
    k = re.search(r'tv_sec=(\d+), tv_nsec=(\d+)', rest)
    kst = int(k.group(1)) * 1000000 + int(k.group(2)) // 1000 if k else None
    peek = 'MSG_PEEK' in rest
    out.append((t, name(fd), sc + ('(peek)' if peek else ''), ret, kst))
def fmt(t): return f'{t} rt' + (f' / {t - off} mono' if off is not None else '')
for t, n, sc, ret, kst in out:
    if n == 'W' and sc == 'recvfrom' : pass
    print(fmt(t), n, sc, '=', ret, ('kernel_rx ' + fmt(kst)) if kst else '')
