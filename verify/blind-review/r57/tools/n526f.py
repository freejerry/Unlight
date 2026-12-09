# N52-6 (Lobby): X has a page queued in turn C-1 (its own keep-alive, read with W's long load turn). In turn C,
# Y's login pushes X out, then X's cs_change_favorite_chara_id arrives. EM reads X (Read before Write): DB applied.
# Rust with backlog: the write-turn path breaks on closing without reading. mode: backlog / ctl (X sends nothing in C-1)
import sys, time, struct, sqlite3, random, os, signal, threading, collections
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
port = int(sys.argv[1]); db = sys.argv[2]; trials = int(sys.argv[3]); pid = int(sys.argv[4]); load = int(sys.argv[5]); d = float(sys.argv[6]) / 1000; mode = sys.argv[7]; FRZ = len(sys.argv) > 8 and sys.argv[8] == 'frz'
def bw(sec):
    e = time.perf_counter() + sec
    while time.perf_counter() < e: pass
def fav():
    c = sqlite3.connect(db, timeout=10); v = c.execute('select favorite_chara_id from avatars where id=1').fetchone()[0]; c.close(); return v
def drain(c):
    c.s.settimeout(3)
    try:
        while c.s.recv(1 << 20): pass
    except OSError: pass
res = collections.Counter()
base = random.randint(1000, 900000)
for t in range(trials):
    val = base + t
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4); X.got = []
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4)
    threading.Thread(target=drain, args=(W,), daemon=True).start()
    Y = C(port); yl = Y.login(11); Y.got = []
    os.kill(pid, signal.SIGSTOP); time.sleep(0.005)
    if mode == 'backlog': X.s.sendall(frame(3))
    W.s.sendall(frame(3, bytes(11)) * load)
    os.kill(pid, signal.SIGCONT); bw(d)
    if FRZ: os.kill(pid, signal.SIGSTOP); bw(0.001)
    Y.s.sendall(yl); bw(0.001)
    X.s.sendall(frame(43, struct.pack('>I', val)))
    if FRZ: bw(0.002); os.kill(pid, signal.SIGCONT)
    Y.recv(1.0); X.recv(0.4); time.sleep(0.2)
    res['n'] += 1; res['db_applied'] += (fav() == val)
    res['X_ka_reply'] += any(g[0] == 35 for g in X.got)
    res['X_fav_reply'] += any(g[0] == 63 for g in X.got)
    res['Y_login_ok'] += any(g[0] == 1 for g in Y.got)
    for c in (X, Y, W):
        try: c.s.close()
        except OSError: pass
    time.sleep(0.2)
print(port, mode, 'frz' if FRZ else '', 'load', load, 'd_ms', d * 1000, dict(res), flush=True)
