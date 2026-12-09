# wpush with timestamps: X frames and W's first reply, relative to Y's login send
import sys, time, threading, socket, os
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
port = int(sys.argv[1]); trials = int(sys.argv[2]); nka = int(sys.argv[3]); d = float(sys.argv[4]) / 1000
KA16 = frame(3, bytes(11))
def tread(c, out, t0, dur):
    c.s.settimeout(0.05); buf = b''; end = time.time() + dur
    while time.time() < end:
        try: x = c.s.recv(1 << 20)
        except socket.timeout: continue
        except OSError: out.append((round((time.time()-t0[0])*1000,1), 'ERR')); break
        if not x: out.append((round((time.time()-t0[0])*1000,1), 'EOF')); break
        buf += x; m, buf = parse(buf)
        for cmd, b in m: out.append((round((time.time()-t0[0])*1000,1), cmd))
for t in range(trials):
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4)
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4)
    Y = C(port); yl = Y.login(11)
    cr = frame(7, s2('q%04d' % (t % 10000)) + bytes([0, 0, 0, 0]))
    t0 = [time.time()]; xo = []; wo = []
    tx = threading.Thread(target=tread, args=(X, xo, t0, 1.5)); tw = threading.Thread(target=tread, args=(W, wo, t0, 1.5))
    tx.start(); tw.start()
    W.s.sendall(cr + KA16 * nka + frame(9)); time.sleep(d); t0[0] = time.time(); Y.s.sendall(yl)
    tx.join(); tw.join()
    print('X', xo, 'W first/last', wo[:1], wo[-1:], 'W n', len(wo), flush=True)
    for c in (W, X, Y): c.s.close()
    time.sleep(0.3)
