"""Independent Unlight wire client, written from app/server/src (protocol/ulserver.rb,
protocol/command/command.rb, net/srp.rb, protocol/authserver.rb). No code from the
rust-backend comparison tools is used."""
import hashlib, json, os, random, socket, struct, time, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
CMDS = json.load(open(os.path.join(HERE, 'cmds.json')))

SERVICE_TABLE = {
    'auth': 'authcommand', 'lobby': 'lobbycommand', 'data': 'datacommand',
    'quest': 'questcommand', 'global-chat': 'globalchatcommand', 'chat': 'chatcommand',
    'match': 'matchcommand', 'game': 'gamecommand', 'watch': 'watchcommand',
    'raid': 'raidcommand', 'raid-chat': 'raidchatcommand', 'raid-data': 'raiddatacommand',
    'raid-rank': 'raidrankcommand',
}
PORT_OFFSET = {'auth': 1, 'lobby': 2, 'data': 3, 'quest': 5, 'chat': 6, 'match': 7, 'game': 8, 'watch': 9, 'raid': 10, 'raid-chat': 11, 'raid-data': 12, 'raid-rank': 13, 'global-chat': 20}


def recv_index(service, name):
    t = CMDS[SERVICE_TABLE[service]]['recv']
    for i, c in enumerate(t):
        if c['name'] == name:
            return i
    raise KeyError(name)


# ---------------------------------------------------------------- encoding (client -> server)
def enc_field(typ, size, v):
    size = int(size)
    if size == 0:  # variable: u16 length prefix (receiver reads 'n')
        if isinstance(v, str):
            v = v.encode('utf-8')
        return struct.pack('>H', len(v) & 0xffff) + v
    if typ == 'int':
        if size == 4:
            return struct.pack('>I', v & 0xffffffff)
        return (v & ((1 << (8 * size)) - 1)).to_bytes(size, 'big')
    if typ == 'char':
        return struct.pack('>B', v & 0xff)
    if typ == 'Boolean':
        return struct.pack('>B', v & 0xff)
    if typ == 'String':
        b = v.encode() if isinstance(v, str) else v
        return b[:size].ljust(size, b'\0')
    raise ValueError(typ)


def encode_args(service, name, values):
    spec = CMDS[SERVICE_TABLE[service]]['recv'][recv_index(service, name)]['args']
    out = b''
    for (fname, typ, size), v in zip(spec, values):
        out += enc_field(typ, size, v)
    return out


# ---------------------------------------------------------------- decoding (server -> client)
def decode_reply(service, cmd_id, body):
    """Return (name, fields) ; fields list of (name, value). Compressed bodies are inflated."""
    table = CMDS[SERVICE_TABLE[service]]['send']
    if cmd_id >= len(table):
        return ('?%d' % cmd_id, [('raw', body.hex())])
    c = table[cmd_id]
    raw_body = body
    if c['zip']:
        try:
            body = zlib.decompress(body)
        except Exception as e:
            return (c['name'], [('zlib_error', str(e)), ('raw', raw_body.hex())])
    pos = 0
    fields = []
    try:
        for fname, typ, size in c['args']:
            size = int(size)
            if size == 0 and typ != 'int':
                ln = struct.unpack_from('>I', body, pos)[0]; pos += 4
                v = body[pos:pos + ln]; pos += ln
                try:
                    v = v.decode('utf-8')
                except UnicodeDecodeError:
                    v = 'hex:' + v.hex()
            elif typ == 'int':
                v = struct.unpack_from('>i', body, pos)[0]; pos += 4
            elif typ == 'char':
                v = struct.unpack_from('>b', body, pos)[0]; pos += 1
            elif typ == 'Boolean':
                v = body[pos]; pos += 1
            else:
                ln = size
                v = body[pos:pos + ln]; pos += ln
            fields.append((fname, v))
        if pos != len(body):
            fields.append(('trailing', body[pos:].hex()))
    except Exception as e:
        fields.append(('decode_error', '%s @%d body=%s' % (e, pos, body.hex())))
    return (c['name'], fields)


# ---------------------------------------------------------------- SRP client (mirror of net/srp.rb)
N = int("115b8b692e0e045692cf280b436735c77a5a9e8a9e7ed56c965f87db5b2a2ece3", 16)
G = 2


def hex2array(h):
    return [int(h[i:i + 2], 16) for i in range(0, len(h), 2)]


def sha1_hash_hex(h):
    return hashlib.sha1(bytes(hex2array(h))).hexdigest()


def tohex(n):
    return format(n, 'x')


def _k():
    nhex = tohex(N)
    hashin = nhex if len(nhex) % 2 == 0 else '0' + nhex
    ghex = tohex(G)
    hashin += '0' * (len(nhex) - len(ghex)) + ghex
    k = int(sha1_hash_hex(hashin), 16)
    return k if k < N else k % N


K_SRP = _k()
_tn = tohex(N)
if len(_tn) % 2:
    _tn = '0' + _tn
_a1 = hex2array(sha1_hash_hex(_tn)); _a2 = hex2array(sha1_hash_hex(tohex(G)))
M_ARR = [_a1[i] ^ _a2[i % len(_a2)] for i in range(len(_a1))]
M_HEX = ''.join('%02x' % i for i in M_ARR)
NLEN = 2 * ((N.bit_length() + 7) >> 3)


def srp_x(user, pw, salt):
    ih = hashlib.sha1((user + ':' + pw).encode()).hexdigest()
    oh = int(sha1_hash_hex(salt + ih), 16)
    return oh if oh < N else oh % (N - 1)


def srp_u(ahex, bhex):
    hashin = '0' * (NLEN - len(ahex)) + ahex + '0' * (NLEN - len(bhex)) + bhex
    u = sha1_hash_hex(hashin)
    return u if int(u, 16) < N else None


def make_verifier(user, pw, salt):
    return tohex(pow(G, srp_x(user, pw, salt), N))


class SrpClient:
    def __init__(self, user, pw, rnd=None):
        self.user, self.pw = user, pw
        self.a = rnd or random.getrandbits(256)
        self.A = tohex(pow(G, self.a, N))

    def finish(self, salt, bhex):
        x = srp_x(self.user, self.pw, salt)
        u = int(srp_u(self.A, bhex), 16)
        bb = int(bhex, 16)
        bx = pow(G, x, N)
        btmp = bb + N * K_SRP - (bx * K_SRP) % N
        S = pow(btmp, x * u + self.a, N)
        self.strong = sha1_hash_hex(tohex(S))
        self.matcher = sha1_hash_hex(M_HEX + hashlib.sha1(self.user.encode()).hexdigest() + salt + self.A + bhex + self.strong)
        return self.matcher


# ---------------------------------------------------------------- connection
class Conn:
    def __init__(self, host, port, service, timeout=5.0):
        self.service = service
        self.s = socket.create_connection((host, port), timeout=timeout)
        self.s.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.key = None
        self.buf = b''
        self.closed = False
        self.ka_id = recv_index(service, 'cs_keep_alive')
        self.ka_reply = [i for i, c in enumerate(CMDS[SERVICE_TABLE[service]]['send']) if c['name'] == 'sc_keep_alive']
        self.ka_reply = self.ka_reply[0] if self.ka_reply else None

    def xor(self, data):
        if not self.key:
            return data
        k = self.key
        return bytes(b ^ k[i % len(k)] for i, b in enumerate(data))

    def frame(self, cmd_id, payload):
        d = self.xor(struct.pack('>H', cmd_id) + payload)
        return struct.pack('>H', len(d) & 0xffff) + d + b'\n'

    def send_raw(self, data):
        try:
            self.s.sendall(data)
        except OSError:
            self.closed = True

    def send(self, cmd_id, payload=b''):
        self.send_raw(self.frame(cmd_id, payload))

    def send_named(self, name, *values):
        self.send(recv_index(self.service, name), encode_args(self.service, name, values))

    def _read_frames(self, deadline):
        out = []
        while True:
            while len(self.buf) >= 4:
                ln = struct.unpack('>I', self.buf[:4])[0]
                if len(self.buf) < 4 + ln + 1:
                    break
                body = self.xor(self.buf[4:4 + ln])
                tail = self.buf[4 + ln:5 + ln]
                self.buf = self.buf[5 + ln:]
                out.append((struct.unpack('>H', body[:2])[0], body[2:], tail))
            if out:
                return out
            rem = deadline - time.time()
            if rem <= 0 or self.closed:
                return out
            self.s.settimeout(rem)
            try:
                d = self.s.recv(65536)
            except socket.timeout:
                return out
            except OSError:
                self.closed = True
                return out
            if not d:
                self.closed = True
                return out
            self.buf += d

    def collect(self, quiet=0.15, maxwait=3.0):
        """Read replies until `quiet` seconds without data."""
        msgs = []
        end = time.time() + maxwait
        while time.time() < end:
            fr = self._read_frames(min(end, time.time() + quiet))
            if not fr:
                break
            msgs += fr
        return msgs

    def barrier(self, maxwait=8.0):
        """Send cs_keep_alive and read until its sc_keep_alive arrives. Returns replies before it."""
        self.send(self.ka_id)
        msgs = []
        end = time.time() + maxwait
        while time.time() < end:
            fr = self._read_frames(end)
            if not fr:
                break
            for m in fr:
                if m[0] == self.ka_reply:
                    # Rust can write the keep-alive reply ahead of the previous command's own
                    # reply (D15); pick up what follows within a short window.
                    rest = [x for x in fr[fr.index(m) + 1:] if x[0] != self.ka_reply]
                    if BARRIER_DRAIN:
                        rest += [x for x in self.collect(quiet=BARRIER_DRAIN, maxwait=1.0) if x[0] != self.ka_reply]
                    self.after_ka = rest
                    return msgs + rest, True
                msgs.append(m)
            if self.closed and not self.buf:
                break
        return msgs, False

    def close(self):
        try:
            self.s.close()
        except OSError:
            pass
        self.closed = True


AUTH_QUIET = 0.4
BARRIER_DRAIN = 0.25


def auth_login(host, base, user, pw, srp_rand=None):
    """Full SRP login on Auth. Returns (uid, strong_key_hex, auth_conn, log)."""
    c = Conn(host, base + PORT_OFFSET['auth'], 'auth')
    cl = SrpClient(user, pw, srp_rand)
    c.send_named('auth_start', user, cl.A)
    log = []
    fr = c.collect(quiet=AUTH_QUIET, maxwait=10)
    log += [decode_reply('auth', m[0], m[1]) for m in fr]
    ret = [m for m in fr if m[0] == 1]
    if not ret:
        return None, None, c, log
    name, f = decode_reply('auth', 1, ret[0][1])
    salt, B = f[0][1], f[1][1]
    c.send_named('auth_get_matcher', cl.finish(salt, B))
    fr = c.collect(quiet=AUTH_QUIET, maxwait=10)
    log += [decode_reply('auth', m[0], m[1]) for m in fr]
    cert = [m for m in fr if m[0] == 2]
    if not cert:
        return None, None, c, log
    name, f = decode_reply('auth', 2, cert[0][1])
    return f[1][1], cl.strong, c, log


def service_login(host, base, service, uid, strong, wait=3.0):
    c = Conn(host, base + PORT_OFFSET[service], service)
    c.send_named('negotiation', uid)
    c.key = bytes.fromhex(strong)
    fr = c.collect(quiet=1.0, maxwait=wait)
    nego = [m for m in fr if decode_reply(service, m[0], m[1])[0] == 'nego_cert']
    if not nego:
        return c, [decode_reply(service, m[0], m[1]) for m in fr], False
    sign = decode_reply(service, nego[0][0], nego[0][1])[1][0][1]
    c.send_named('login', 'ok', sign)
    msgs, ok = c.barrier()
    return c, [decode_reply(service, m[0], m[1]) for m in fr + msgs], ok
