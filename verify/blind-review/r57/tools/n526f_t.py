# n526f (backlog frz) with client realtime/monotonic stamps (µs) and local ports; stops at the first trial that
# loses X's keep-alive reply (35) or favourite reply (63). usage: n526f_t.py port db trials server_pid load d_ms backlog|ctl frz
import sys, time, struct, sqlite3, random, os, signal, threading, collections, socket
sys.path.insert(0, os.path.dirname(__file__))
from cli import *
port = int(sys.argv[1]); db = sys.argv[2]; trials = int(sys.argv[3]); pid = int(sys.argv[4]); load = int(sys.argv[5]); d = float(sys.argv[6]) / 1000; mode = sys.argv[7]; FRZ = len(sys.argv) > 8 and sys.argv[8] == 'frz'
def bw(sec):
    e = time.perf_counter() + sec
    while time.perf_counter() < e: pass
def fav():
    c = sqlite3.connect(db, timeout=10); v = c.execute('select favorite_chara_id from avatars where id=1').fetchone()[0]; c.close(); return v
def drain(c, out):
    c.s.settimeout(3); buf = b''
    try:
        while True:
            x = c.s.recv(1 << 20)
            if not x: break
            buf += x; m, buf = parse(buf)
            if m: out.append((time.time_ns()//1000, len(m)))
    except OSError: pass
def us(): return (time.time_ns()//1000, time.monotonic_ns()//1000)
def tread(c, out, dur):
    c.s.settimeout(0.05); buf = b''; end = time.time() + dur
    while time.time() < end:
        try: x = c.s.recv(1 << 20)
        except socket.timeout: continue
        except OSError: out.append((time.time_ns()//1000, 'ERR')); break
        if not x: out.append((time.time_ns()//1000, 'EOF')); break
        buf += x; m, buf = parse(buf)
        for cmd, b in m: out.append((time.time_ns()//1000, cmd))
res = collections.Counter(); base = random.randint(1000, 900000)
for t in range(trials):
    val = base + t; ev = {}
    X = C(port); X.s.sendall(X.login(11)); X.recv(0.4); X.got = []
    W = C(port); W.s.sendall(W.login(12)); W.recv(0.4)
    wo = []; threading.Thread(target=drain, args=(W, wo), daemon=True).start()
    Y = C(port); yl = Y.login(11); Y.got = []
    xo = []; tx = threading.Thread(target=tread, args=(X, xo, 2.0)); tx.start()
    ev['stop1'] = us(); os.kill(pid, signal.SIGSTOP); time.sleep(0.005)
    if mode == 'backlog': ev['X_ka_send'] = us(); X.s.sendall(frame(3))
    ev['W_load_send0'] = us(); W.s.sendall(frame(3, bytes(11)) * load); ev['W_load_send1'] = us()
    ev['cont1'] = us(); os.kill(pid, signal.SIGCONT); bw(d)
    if FRZ: ev['stop2'] = us(); os.kill(pid, signal.SIGSTOP); bw(0.001)
    ev['Y_login_send'] = us(); Y.s.sendall(yl); bw(0.001)
    ev['X_fav_send'] = us(); X.s.sendall(frame(43, struct.pack('>I', val)))
    if FRZ: bw(0.002); ev['cont2'] = us(); os.kill(pid, signal.SIGCONT)
    Y.recv(1.0); tx.join(); time.sleep(0.2)
    ok_db = fav() == val; ka = any(c == 35 for _, c in xo); fv = any(c == 63 for _, c in xo)
    res['n'] += 1; res['db_applied'] += ok_db; res['X_ka_reply'] += ka; res['X_fav_reply'] += fv; res['Y_login_ok'] += any(g[0] == 1 for g in Y.got)
    ports = {k: c.s.getsockname()[1] for k, c in (('W', W), ('X', X), ('Y', Y))}
    print('TRIAL', t, 'db', ok_db, 'ka', ka, 'fav', fv, 'ports', ports, 'events(rt,mono)', ev, 'X_rx_rt', xo, 'W_rx_bursts(rt,frames)', [w for w in wo if w[0] >= ev['stop1'][0]][:3], '...', [w for w in wo if w[0] >= ev['stop1'][0]][-2:], 'W_frames_after_stop1', sum(n for t_, n in wo if t_ >= ev['stop1'][0]), flush=True)
    for c in (X, Y, W):
        try: c.s.close()
        except OSError: pass
    time.sleep(0.2)
    if os.environ.get('STOPSIG') and ((ka and not fv) or not ok_db): break
    if not (ka and fv and ok_db) and not os.environ.get('NOSTOP') and not os.environ.get('STOPSIG'): break
print(port, mode, 'frz' if FRZ else '', 'load', load, 'd_ms', d * 1000, dict(res), flush=True)
