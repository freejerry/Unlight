"""flashdec.py LOG DB [USER...]: decode the Flash relay log written by serve_fz.py (FZ_RELAY_LOG).
Each WebSocket connection is one TCP stream; after the first client frame (negotiation) both directions are
XORed with the player's session key, read from players.session_key of DB after the run. A connection is
assigned the key whose decoding gives a valid nego_cert/first server reply. Prints JSON per connection."""
import sys, json, struct, sqlite3, collections
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import CMDS, SERVICE_TABLE, decode_reply
from difffuzz import norm_fields
SVC = {12001: 'auth', 12002: 'lobby', 12003: 'data', 12005: 'quest', 12006: 'chat', 12007: 'match', 12008: 'game',
       12009: 'watch', 12020: 'global-chat'}

def xor(d, k):
    return bytes(b ^ k[i % len(k)] for i, b in enumerate(d)) if k else d

def frames(buf, hl):
    out = []
    while len(buf) >= hl:
        ln = struct.unpack('>I' if hl == 4 else '>H', buf[:hl])[0]
        if len(buf) < hl + ln + 1:
            break
        out.append(buf[hl:hl + ln]); buf = buf[hl + ln + 1:]
    return out, buf

def load(log):
    conns = collections.OrderedDict()
    for line in open(log):
        t, cid, d, n, *h = line.split()
        c = conns.setdefault(cid, {'port': int(cid.split('-')[0]), 'c2s': b'', 's2c': b'', 't0': float(t)})
        c[d] += bytes.fromhex(h[0]) if h else b''
    return conns

def decode(c, keys):
    svc = SVC.get(c['port'], '?')
    cf, _ = frames(c['c2s'], 2); sf, _ = frames(c['s2c'], 4)
    rt = CMDS[SERVICE_TABLE[svc]]['recv'] if svc in SERVICE_TABLE else []
    best = None
    for k in ([None] if svc == 'auth' else keys):
        ok = 0; msgs = []
        for i, f in enumerate(sf):
            b = xor(f, k)
            cid = struct.unpack('>H', b[:2])[0]
            n, fl = decode_reply(svc, cid, b[2:])
            if not n.startswith('?') and not any(x[0] in ('decode_error', 'trailing', 'zlib_error') for x in fl):
                ok += 1
            msgs.append(norm_fields(n, fl))
        if best is None or ok > best[0]:
            best = (ok, k, msgs)
    k = best[1]
    sent = []
    for i, f in enumerate(cf):
        b = xor(f, k if i > 0 else None)
        cid = struct.unpack('>H', b[:2])[0]
        sent.append(rt[cid]['name'] if cid < len(rt) else '?%d' % cid)
    return dict(svc=svc, sent=sent, recv=best[2], valid=best[0], n=len(sf))

if __name__ == '__main__':
    log, db = sys.argv[1], sys.argv[2]
    q = sqlite3.connect(db)
    keys = [bytes.fromhex(r[0]) for r in q.execute('select session_key from players where session_key is not null and session_key != ""')
            if r[0] and len(r[0]) % 2 == 0]
    if len(sys.argv) > 3:
        keys = [bytes.fromhex(r[0]) for u in sys.argv[3:] for r in q.execute('select session_key from players where name=?', (u,))]
    print(json.dumps([decode(c, keys) for c in load(log).values()], ensure_ascii=False, default=str))
