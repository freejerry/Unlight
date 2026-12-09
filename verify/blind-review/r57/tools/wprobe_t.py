# wprobe with client-side realtime (time.time_ns, matches strace -ttt) and monotonic stamps and local ports.
# usage: wprobe_t.py port trials nka d_ms [stop_on_fail]
import sys, time, threading, socket, os
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
from collections import Counter
port = int(sys.argv[1]); trials = int(sys.argv[2]); nka = int(sys.argv[3]); d = float(sys.argv[4]) / 1000
stop = len(sys.argv) > 5
KA16 = frame(3, bytes(11)); res = Counter()
def tread(c, out, dur):
    c.s.settimeout(0.05); buf = b''; end = time.time() + dur
    while time.time() < end:
        try: x = c.s.recv(1 << 20)
        except socket.timeout: continue
        except OSError: out.append((time.time_ns()//1000, 'ERR')); break
        if not x: out.append((time.time_ns()//1000, 'EOF')); break
        buf += x; m, buf = parse(buf)
        for cmd, b in m: out.append((time.time_ns()//1000, cmd))
def us(): return time.time_ns()//1000, time.monotonic_ns()//1000
for t in range(trials):
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4)
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4)
    Y = C(port); yl = Y.login(11)
    cr = frame(7, s2('q%04d' % (t % 10000)) + bytes([0, 0, 0, 0]))
    xo = []; wo = []
    tx = threading.Thread(target=tread, args=(X, xo, 1.5)); tw = threading.Thread(target=tread, args=(W, wo, 1.5))
    tx.start(); tw.start()
    w0 = us(); W.s.sendall(cr + KA16 * nka + frame(9)); w1 = us(); time.sleep(d)
    y0 = us(); Y.s.sendall(yl); y1 = us()
    tx.join(); tw.join()
    seq = ' '.join(str(c) for _, c in xo); res[seq] += 1
    ports = {k: c.s.getsockname()[1] for k, c in (('W', W), ('X', X), ('Y', Y))}
    print('TRIAL', t, 'seq', repr(seq), 'ports', ports, 'W_send_rt', w0[0], w1[0], 'W_send_mono', w0[1], w1[1], 'Y_send_rt', y0[0], y1[0], 'Y_send_mono', y0[1], y1[1],
          'X_rx_rt', xo, 'W_first_last_rt', wo[:1], wo[-1:], flush=True)
    for c in (W, X, Y): c.s.close()
    time.sleep(0.3)
    if stop and seq.startswith('6 9') and '4' not in seq.split(): break
print(port, 'nka', nka, 'd_ms', d * 1000, dict(res), flush=True)
