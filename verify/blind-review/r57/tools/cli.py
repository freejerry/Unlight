import socket, struct, time
KEY = bytes.fromhex('0123456789abcdef')
def xor(b): return bytes(x ^ KEY[i % len(KEY)] for i, x in enumerate(b))
def s2(v): v = v.encode() if isinstance(v, str) else v; return struct.pack('>H', len(v)) + v
def frame(cmd, body=b'', enc=True):
    p = struct.pack('>H', cmd) + body
    if enc: p = xor(p)
    return struct.pack('>H', len(p)) + p + b'\n'
def parse(buf, enc=True):
    out = []; i = 0
    while i + 4 <= len(buf):
        ln = struct.unpack('>I', buf[i:i+4])[0]
        if i + 4 + ln + 1 > len(buf): break
        p = buf[i+4:i+4+ln]
        if enc: p = xor(p)
        out.append((struct.unpack('>H', p[:2])[0], p[2:])); i += 4 + ln + 1
    return out, buf[i:]
class C:
    def __init__(s, port):
        s.s = socket.create_connection(('127.0.0.1', port)); s.s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1); s.buf = b''; s.got = []
    def recv(s, t=0.5):
        s.s.settimeout(t); end = time.time() + t
        try:
            while time.time() < end:
                d = s.s.recv(65536)
                if not d: s.got.append(('EOF', b'')); break
                s.buf += d; m, s.buf = parse(s.buf); s.got += m
        except socket.timeout: pass
        except OSError as e: s.got.append(('ERR', str(e).encode()))
        return s.got
    def login(s, uid):
        s.s.sendall(frame(0, struct.pack('>I', uid), enc=False))
        for _ in range(20):
            s.recv(0.2)
            nc = [g for g in s.got if g[0] == 0]
            if nc: break
        body = nc[0][1]; ln = struct.unpack('>I', body[:4])[0]; sign = body[4:4+ln]
        s.got = []
        return frame(1, s2('ok') + s2(sign))
