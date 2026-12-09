# X's own read in the turn after W's (pages for X queued in W's turn): Logout (mode logout) or FIN (mode fin).
# order: pre = W sends cr first (pages before X's data), post = W sends KAs first, cr+exit at the end (X's data first).
import sys, time, os, socket
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
from collections import Counter
port = int(sys.argv[1]); trials = int(sys.argv[2]); nka = int(sys.argv[3]); d = float(sys.argv[4]) / 1000; mode = sys.argv[5]; order = sys.argv[6]
KA16 = frame(3, bytes(11)); res = Counter()
for t in range(trials):
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4); W.got = []
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4); X.got = []
    cr = frame(7, s2('q%04d' % (t % 10000)) + bytes([0, 0, 0, 0])); assert len(cr) == 16
    payload = (cr + KA16 * nka + frame(9)) if order == 'pre' else (KA16 * nka + cr + frame(9))
    W.s.sendall(payload); time.sleep(d)
    if mode == 'logout': X.s.sendall(frame(2))
    else: X.s.shutdown(socket.SHUT_WR)
    X.recv(1.5)
    seq = ' '.join(str(c) for c, b in X.got)
    res[seq] += 1
    for c in (W, X): c.s.close()
    time.sleep(0.3)
print(port, mode, order, 'nka', nka, 'd_ms', d * 1000, dict(res), flush=True)
