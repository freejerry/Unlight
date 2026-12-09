# write-only event order vs a same-turn read: X (11) gets broadcasts from W's long turn C-1 (X not read),
# Y logs in as 11 during C-1 (after the broadcast). Turn C: EM runs Y (linked during C-1) before X's
# write (EPOLLOUT armed at C's _ModifyDescriptors), so the pushout's sc_channel_exit_success is written too.
import sys, time, threading, socket, os, signal
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
from collections import Counter
port = int(sys.argv[1]); trials = int(sys.argv[2]); nka = int(sys.argv[3]); d = float(sys.argv[4]) / 1000
KA16 = frame(3, bytes(11)); res = Counter()
for t in range(trials):
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4); W.got = []
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4); X.got = []
    Y = C(port); yl = Y.login(11); Y.got = []
    cr = frame(7, s2('q%04d' % (t % 10000)) + bytes([0, 0, 0, 0])); assert len(cr) == 16
    W.s.sendall(cr + KA16 * nka + frame(9)); time.sleep(d); Y.s.sendall(yl)
    X.recv(1.5)
    seq = ' '.join(str(c) for c, b in X.got)
    res[seq] += 1
    for c in (W, X, Y): c.s.close()
    time.sleep(0.3)
print(port, 'nka', nka, 'd_ms', d * 1000, dict(res), flush=True)
