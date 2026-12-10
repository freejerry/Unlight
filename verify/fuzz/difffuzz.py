import os
"""Differential fuzzer: drives the original Ruby stack and the Rust stack in lockstep with
the same random command sequences and compares every reply.

usage: difffuzz.py --seed S --players 2-300 --steps 40 --services lobby,data,quest,global-chat --out run.jsonl
Both stacks must have been started from the same snapshot (stack.sh)."""
import argparse, os, json, random, re, sqlite3, struct, sys, threading, time
from fuzzlib import *

H = '127.0.0.1'
RUBY, RUST, RUBY2 = (int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(','))
MASTER_DB = '/tmp/fz/master_pools.db'

# ------------------------------------------------------------------ value pools
def load_master():
    db = sqlite3.connect(MASTER_DB)
    q = lambda s: [r[0] for r in db.execute(s)]
    m = {
        'shop': q('select id from shops'),
        'item': q('select id from avatar_items'),
        'part': q('select id from avatar_parts'),
        'chara': q('select id from chara_cards'),
        'weapon': q('select id from weapon_cards'),
        'event': q('select id from event_cards'),
        'quest_map': q('select id from quest_maps'),
        'quest': q('select id from quests limit 400'),
        'achievement': q('select id from achievements'),
        'avatar': q('select id from avatars'),
        'player': q('select id from players'),
        'avatar_name': q('select name from avatars'),
        'player_name': q('select name from players'),
        'story': q('select id from chara_card_stories limit 300') if db.execute("select 1 from sqlite_master where name='chara_card_stories'").fetchone() else [1],
        'action': q('select id from action_cards limit 300'),
        'real_money': q('select id from real_money_items limit 300'),
        'lot': [0, 1, 2, 3, 4, 5],
        'shop_article': q('select article_id from shops'),
        'shop_type': q('select distinct shop_type from shops'),
        'art': {k: q('select article_id from shops where article_kind=%d' % k) for k in range(5)},
    }
    return m

LOGIC = bool(os.environ.get('FZ_LOGIC'))
BOUND_INT = [0, 1, -1, 2, 255, 256, 65535, 65536, 2**31 - 1, -2**31, 2**32 - 1, 10**9]
STRINGS = ['', 'a', '0', '1', '-1', '1,2,3', ',', ',,', '1,', ' 1', 'abc', '日本語テスト', "'; drop table players; --",
           '%s%n', '\x00', 'A' * 300, 'B' * 4000, '9' * 30, '1.5', 'null', 'nil', '0x10', '[1,2]', '{"a":1}',
           '1_2', 'true', '\n', '漢' * 50]
if os.environ.get('FZ_EXTRA_STRS'):
    STRINGS += json.load(open(os.environ['FZ_EXTRA_STRS']))


class Gen:
    def __init__(self, rng, master, state):
        self.r, self.m, self.st = rng, master, state

    def pick(self, lst, default=0):
        return self.r.choice(lst) if lst else default

    def pool_for(self, cmd, field):
        st, m, f, c = self.st, self.m, field.lower(), cmd.lower()
        inv = lambda k: st.get(k, [])
        if LOGIC and 'buy' in c:
            # coherent shop requests: shop type of the rows, article of the kind this command buys
            if f in ('shop', 'shop_id'): return m['shop_type']
            if f == 'kind' and 'slot' in c: return [1, 3]
            if f in ('inv_id', 'part_id'):
                k = 1 if 'part' in c else 4 if 'chara' in c else 0 if 'item' in c else None
                return m['art'][k] if k is not None else m['art'][2] + m['art'][3]
            if f == 'amount': return [1, 1, 1, 2, 3]
        if 'buy' in c and f in ('inv_id', 'part_id'):
            return m['shop_article']
        if 'buy' in c and f in ('shop', 'shop_id'):
            return m['shop_type'] + [0, 1, 2, 3]
        if 'buy' in c and f == 'amount':
            return [1, 1, 1, 2, 3, 0, 10]
        if f in ('inv_id', 'invid'):
            if 'part' in c or f == 'invid': return inv('part_inv')
            if 'slot' in c: return inv('slot_inv')
            if 'chara_card' in c or 'card_inventory' in c or 'copy' in c: return inv('card_inv')
            if 'quest' in c: return inv('quest_inv')
            if 'item' in c or 'buy' in c: return inv('item_inv') + inv('card_inv') + inv('slot_inv')
            return inv('item_inv') + inv('part_inv') + inv('card_inv') + inv('slot_inv') + inv('quest_inv')
        if f == 'shop_id': return m['shop']
        if f in ('quest_map_id', 'quest_map_no'): return m['quest_map']
        if f in ('avt_id', 'host_avatar_id', 'guest_pavatar_id'): return m['avatar']
        if f == 'c_id': return m['chara']
        if f in ('index', 'deck_index', 'position', 'deck_position', 'card_position', 'next_no', 'page'): return [0, 1, 2, 3, 4, 5, -1]
        if f in ('kind', 'type', 'region', 'shop_type', 'server_type', 'amount', 'image_no', 'find_time', 'dir', 'move'): return [0, 1, 2, 3, 4, 5, 6, 10]
        if f == 'number': return m['achievement']
        if f == 'id':
            if 'friend' in c or 'block' in c or 'other_avatar' in c: return m['avatar'] + m['player']
            if 'story' in c: return m['story']
            if 'achievement' in c: return m['achievement']
            if 'favorite' in c or 'result_image' in c: return m['chara'][:200] + list(range(0, 80))
            if 'copy' in c: return inv('card_inv')
            if 'exchange' in c: return m['chara']
            if 'set_avatar_part' in c: return inv('part_inv')
            if 'real_money' in c: return m['real_money']
            if 'actioncard' in c: return m['action']
            if 'quest_log' in c: return list(range(0, 30))
            return m['avatar'] + inv('item_inv')
        if f == 'uid': return m['player']
        return None

    def int_val(self, cmd, field, size):
        r = self.r.random()
        if field == 'num' and 'notice_clear' in cmd:
            # n.times loop in AvatarNotice#clear_body: a huge n (also -1 = 0xffffffff unsigned) hangs the original server (finding H)
            return self.r.randint(0, 12)
        pool = self.pool_for(cmd, field)
        if LOGIC:
            # FZ_LOGIC: game-logic mode, values a real client could send (known ids, small counts), no boundary junk
            return self.pick(pool) if pool and r < 0.85 else self.r.randint(0, 6)
        if pool and r < 0.65:
            return self.pick(pool)
        if r < 0.82:
            return self.r.randint(-2, 12)
        if r < 0.94:
            return self.pick(BOUND_INT)
        return self.r.getrandbits(32)

    def str_val(self, cmd, field):
        f, c, r = field.lower(), cmd.lower(), self.r.random()
        st, m = self.st, self.m
        if getattr(self, 'service', '') == 'auth':
            # never touch the fz* accounts (reregister would lock the other sequences out)
            if f in ('name', 'use_id', 'user_id') and r < 0.8:
                return self.pick(['au%d' % self.r.randint(0, 30), 'CPU', '', 'x' * 70, 'au 1'])
            if f in ('salt', 'verifire', 'client_pub_key', 'matcher') and r < 0.6:
                return '%x' % self.r.getrandbits(self.r.choice([8, 64, 160, 256]))
        if f == 'parts' and 'create_avatar' in c and r < 0.6:
            return ','.join(str(x) for x in self.r.sample([1, 2, 3, 5, 6, 7, 10, 11, 12, 15, 16, 17, 24, 25, 26, 27, 28, 29, 32, 33, 34, 37, 38, 39], 3))
        if f == 'cards' and 'create_avatar' in c and r < 0.6:
            return str(self.pick([1, 21, 31, 101, 111]))
        if f == 'inv_id_list' and r < 0.7:
            return ','.join(str(x) for x in self.r.sample(st.get('slot_inv', [0]), min(len(st.get('slot_inv', [0])), self.r.randint(1, 4))))
        if f in ('name', 'avatar_name') and r < 0.5:
            return self.pick(m['avatar_name'] + ['newname%d' % self.r.randint(0, 99), 'x', 'CPU', 'a' * 20])
        if f == 'uid' and r < 0.5:
            return self.pick([str(x) for x in m['player']] + m['player_name'])
        if f == 'args' and r < 0.5:
            return ','.join(str(self.r.randint(0, 50)) for _ in range(self.r.randint(1, 4)))
        if f == 'users' and r < 0.5:
            return ','.join(self.r.sample(m['player_name'], 2))
        if LOGIC:
            return self.pick(m['avatar_name'] + ['newname%d' % self.r.randint(0, 99), 'hello', 'テスト'])
        if r < 0.15:
            return ''.join(chr(self.r.randint(32, 126)) for _ in range(self.r.randint(1, 20)))
        return self.pick(STRINGS)

    def char_val(self):
        return self.pick([0, 1, 2, 3, 4, 5, -1, 6, 10, 127, -128])

    def bool_val(self):
        return self.pick([0, 1, 1, 0, 2, 255])

    def args(self, service, cmd):
        out = []
        for fname, typ, size in cmd['args']:
            size = int(size)
            if typ == 'int':
                out.append(self.int_val(cmd['name'], fname, size))
            elif typ == 'char':
                out.append(self.char_val())
            elif typ == 'Boolean':
                out.append(self.bool_val())
            else:
                out.append(self.str_val(cmd['name'], fname))
        return out


# ------------------------------------------------------------------ normalisation
TIME_FIELDS = re.compile(r'(remain_time|rest_time|_at$|time$|end_at|find_time|crypted_sign|server_pub_key|limit_rest)')
RID = re.compile(r'\b(?:(?=[0-9a-f]*[a-f])[0-9a-f]{10,11}|[0-9]{11})\b')  # room ids are hex; an all-digit one is 11 digits
PORTS = re.compile(r'\b(13|14|15|16|17|18)0(\d\d)\b')
DT = re.compile(r'\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(\.\d+)?( ?(UTC|\+0000|Z))?')


def norm_fields(name, fields):
    out = []
    for k, v in fields:
        if TIME_FIELDS.search(k):
            v = '<T>'
        elif isinstance(v, str):
            v = RID.sub('<RID>', PORTS.sub(lambda m: 'P' + m.group(2), DT.sub('<DT>', v)))
        elif isinstance(v, int) and 13000 <= v < 19000 and v % 1000 < 100 and 'port' in k:
            v = 'P%02d' % (v % 1000)
        if name == 'sc_channel_list_info' and k == 'host':
            v = ','.join('<HOST>' if h in ('0.0.0.0', 'localhost') else h for h in v.split(','))  # D14: per-stack channel row
        out.append((k, v))
    return [name, out]


def norm_msgs(service, msgs):
    return [norm_fields(*decode_reply(service, m[0], m[1])) for m in msgs]


def raw_msgs(service, msgs):
    return [[m[0], m[1].hex()] for m in msgs]


# ------------------------------------------------------------------ state extraction
def update_state(st, service, msgs):
    for m in msgs:
        name, f = decode_reply(service, m[0], m[1])
        d = dict(f)
        if name == 'sc_avatar_info':
            for key, fld in (('part_inv', 'part_inv_id'), ('item_inv', 'item_inv_id'), ('card_inv', 'card_inv_id'),
                             ('slot_inv', 'slot_inv_id'), ('quest_inv', 'quest_inv_id')):
                v = d.get(fld, '')
                if isinstance(v, str):
                    st[key] = [int(x) for x in v.split(',') if x.strip().lstrip('-').isdigit()]
        pool = {'sc_get_quest': 'quest_inv', 'sc_get_item': 'item_inv', 'sc_get_slot_card': 'slot_inv',
                'sc_get_chara_card': 'card_inv', 'sc_get_part': 'part_inv'}.get(name)
        v = d.get('inv_id')
        if pool and isinstance(v, int) and v > 0 and v not in st.setdefault(pool, []):
            st[pool].append(v)


# ------------------------------------------------------------------ lockstep driver
class Side:
    def __init__(self, base):
        self.base = base
        self.conn = None


def par(*fs):
    res = [None] * len(fs)
    def run(i, f):
        try:
            res[i] = f()
        except Exception as e:
            res[i] = ('EXC', repr(e))
    t = [threading.Thread(target=run, args=(i, f)) for i, f in enumerate(fs)]
    [x.start() for x in t]; [x.join() for x in t]
    return res


def login_both(user, pw, service):
    def go(base):
        uid, key, ac, alog = auth_login(H, base, user, pw)
        if uid is None:
            return dict(uid=None, alog=alog, ac=ac)
        if service == 'auth':
            return dict(uid=uid, key=key, conn=ac, alog=alog, slog=[], ok=True, raw=[])
        sc, slog, ok = service_login(H, base, service, uid, key)
        return dict(uid=uid, key=key, ac=ac, conn=sc, alog=alog, slog=slog, ok=ok)
    return par(lambda: go(RUBY), lambda: go(RUST), lambda: go(RUBY2))


PAYLOAD_MUTS = (0.1, 0.4, 0.5, 0.8)  # truncate, extra, badcmd, doubled


def mutate_frame(rng, cmd_id, payload, table_len, allowed=None):
    """Return (builder(conn)->bytes, description). The mutation is chosen once and
    applied to each connection with its own XOR key."""
    r = rng.random()
    if allowed is not None:
        # payload-level mutations only (stream framing stays intact)
        r = rng.choice(list(allowed))
    if r < 0.30:
        cut = rng.randint(0, max(0, len(payload) - 1)) if payload else 0
        return (lambda c: c.frame(cmd_id, payload[:cut])), 'truncate:%d/%d' % (cut, len(payload))
    if r < 0.45:
        extra = bytes(rng.getrandbits(8) for _ in range(rng.randint(1, 8)))
        return (lambda c: c.frame(cmd_id, payload + extra)), 'extra:%s' % extra.hex()
    if r < 0.60:
        bad = rng.choice([table_len, table_len + 1, table_len + 5, 0xffff, 0x7fff])
        return (lambda c: c.frame(bad, payload)), 'badcmd:%d' % bad
    if r < 0.70:
        return (lambda c: c.frame(cmd_id, payload)[:-1] + b'X'), 'no_newline'
    if r < 0.78 and allowed is None:
        return (lambda c: b'\x00\x00\n'), 'zero_len'
    if r < 0.90 or allowed is not None:
        return (lambda c: c.frame(cmd_id, payload) * 2), 'doubled'
    k = rng.randint(1, 3)
    def short(c):
        f = c.frame(cmd_id, payload)
        ln = struct.unpack('>H', f[:2])[0]
        return struct.pack('>H', max(0, ln - k)) + f[2:]
    return short, 'short_len:-%d' % k


def run_sequence(seq_seed, user, pw, service, steps, master, out, opts):
    rng = random.Random(seq_seed)
    table = CMDS[SERVICE_TABLE[service]]['recv']
    a, b, a2 = login_both(user, pw, service)
    rec = dict(kind='login', seed=seq_seed, user=user, service=service)
    if not all(isinstance(x, dict) for x in (a, b, a2)):
        rec.update(error=[str(x) if not isinstance(x, dict) else 'ok' for x in (a, b, a2)])
        out.write(json.dumps(rec, ensure_ascii=False) + '\n'); out.flush()
        if not isinstance(a, dict) or not isinstance(a2, dict):
            raise SystemExit('original stack unhealthy at %s' % user)
        for x in (a, b, a2):
            if isinstance(x, dict):
                for k in ('conn', 'ac'):
                    if x.get(k): x[k].close()
        return 0
    if a.get('uid') is None or b.get('uid') is None or a2.get('uid') is None or not a2.get('conn'):
        if bool(a.get('uid')) != bool(b.get('uid')):
            rec.update(diff=True, ruby=str(a.get('alog')), rust=str(b.get('alog')))
            out.write(json.dumps(rec, ensure_ascii=False) + '\n')
        return 0
    if not (a.get('ok') and b.get('ok') and a2.get('ok')):
        rec.update(kind='login_fail', ok=[a.get('ok'), b.get('ok'), a2.get('ok')], ruby=str(a.get('slog'))[:500], rust=str(b.get('slog'))[:500])
        out.write(json.dumps(rec, ensure_ascii=False) + '\n'); out.flush()
        if not (a.get('ok') and a2.get('ok')):
            raise SystemExit('original stack unhealthy at %s' % user)
    la = [norm_fields(n, f) for n, f in a['slog']]
    lb = [norm_fields(n, f) for n, f in b['slog']]
    la2 = [norm_fields(n, f) for n, f in a2.get('slog', [])]
    if la != lb:
        rec.update(diff=True, nd=(la != la2), ruby=la, rust=lb, ruby2=la2)
        out.write(json.dumps(rec, ensure_ascii=False) + '\n')
    st = {}
    update_state(st, service, [])
    # take the inventory from the login replies (Lobby/Data send sc_avatar_info)
    for n, f in a['slog']:
        if n == 'sc_avatar_info':
            d = dict(f)
            for key, fld in (('part_inv', 'part_inv_id'), ('item_inv', 'item_inv_id'), ('card_inv', 'card_inv_id'),
                             ('slot_inv', 'slot_inv_id'), ('quest_inv', 'quest_inv_id')):
                st[key] = [int(x) for x in str(d.get(fld, '')).split(',') if x.strip().lstrip('-').isdigit()]
    if opts.inv:
        st.update(opts.inv.get(user, {}))
    gen = Gen(rng, master, st)
    gen.service = service
    ca, cb, cc = a['conn'], b['conn'], a2['conn']
    ndiff = 0
    nd_seen = False
    skip = {'negotiation', 'login', 'logout'} if not opts.chaos else set()
    choices = [i for i, c in enumerate(table) if c['name'] not in skip and c['name'] != 'cs_keep_alive' and c['name'] not in opts.exclude]
    weights = None
    if opts.focus:
        weights = [int(os.environ.get('FZ_FOCUS_W', '5')) if table[i]['name'] in opts.focus else 1 for i in choices]
    midsql = os.environ.get('FZ_MIDSQL')
    midstep = int(os.environ.get('FZ_MIDSQL_STEP', '10'))
    middbs = os.environ.get('FZ_MIDSQL_DBS', '/tmp/fz/ruby/server/data/game_dev2.db,/tmp/fz/rustdb/game.db,/tmp/fz/ruby2/server/data/game_dev2.db').split(',')
    for step in range(steps):
        if midsql and step == midstep:
            # FZ_MIDSQL: the same SQL on every stack's database before this step ({user} is the player name), e.g.
            # rows deleted under a logged-in avatar
            import sqlite3 as _sq
            for _d in middbs:
                _c = _sq.connect(_d, timeout=30); _c.executescript(midsql.replace('{user}', user)); _c.commit(); _c.close()
        ci = rng.choices(choices, weights)[0] if weights else rng.choice(choices)
        cmd = table[ci]
        args = gen.args(service, cmd)
        payload = encode_args(service, cmd['name'], args)
        desc = 'ok'
        build = lambda c: c.frame(ci, payload)
        if rng.random() < opts.malformed:
            build, desc = mutate_frame(rng, ci, payload, len(table), None if opts.framing else (PAYLOAD_MUTS if opts.truncate else PAYLOAD_MUTS[1:]))
        fa_bytes, fb_bytes, fc_bytes = build(ca), build(cb), build(cc)
        cuts = []
        if os.environ.get('FZ_SPLIT') and len(fa_bytes) > 1:
            # FZ_SPLIT: write each frame in pieces cut at the same random byte positions on every stack, a few ms apart
            k = rng.randint(1, min(4, len(fa_bytes) - 1))
            cuts = sorted(rng.sample(range(1, len(fa_bytes)), k))
        def go(conn, data):
            if cuts and len(data) == len(fa_bytes):
                prev = 0
                for c in cuts + [len(data)]:
                    conn.send_raw(data[prev:c]); prev = c
                    time.sleep(float(os.environ.get('FZ_SPLIT_GAP', '0.03')))
            else:
                conn.send_raw(data)
            msgs, ok = conn.barrier()
            return msgs, ok, conn.closed
        (ma, oka, cla), (mb, okb, clb), (mc, okc, clc) = par(lambda: go(ca, fa_bytes), lambda: go(cb, fb_bytes), lambda: go(cc, fc_bytes))
        na, nb, nc = norm_msgs(service, ma), norm_msgs(service, mb), norm_msgs(service, mc)
        update_state(st, service, ma)
        if opts.cov:
            opts.cov.write(json.dumps([service, cmd['name'], desc.split(':')[0], [m[0] for m in na], args, payload.hex()], default=str) + '\n')
        ka, kb, kc = (na, oka, cla), (nb, okb, clb), (nc, okc, clc)
        nd_here = ka != kc
        nd_seen = nd_seen or nd_here
        same = ka == kb or (nd_here and kb == kc)
        if os.environ.get('FZ_ALLSTEPS'):
            print('   step %d %s %s %s same=%s' % (step, cmd['name'], args, desc, same), flush=True)
        if not same or os.environ.get('FZ_ALLREC'):
            ndiff += 0 if (nd_here or same) else 1
            out.write(json.dumps(dict(kind='step', same=same, seed=seq_seed, user=user, service=service, step=step, cmd=cmd['name'],
                                      nd=nd_here, nd_before=nd_seen, ruby2=nc,
                                      args=args, frame=desc, payload=payload.hex(), ruby=na, rust=nb,
                                      ruby_ok=oka, rust_ok=okb, ruby_closed=cla, rust_closed=clb,
                                      ruby_raw=raw_msgs(service, ma), rust_raw=raw_msgs(service, mb)), ensure_ascii=False, default=str) + '\n')
            out.flush()
        if not okb and not clb:
            break  # Rust stopped answering this connection (recorded above)
        if (not oka and not cla) or (not okc and not clc):
            out.write(json.dumps(dict(kind='ruby_stall', seed=seq_seed, user=user, step=step, cmd=cmd['name'], args=args, frame=desc), default=str) + '\n'); out.flush()
            raise SystemExit('original server stalled at %s step %d %s %s' % (user, step, cmd['name'], args))
        if cla or clb or clc:
            break
    for c in (ca, cb, cc):
        try:
            c.send_named('logout')
        except Exception:
            pass
    time.sleep(0.05)
    for s in (a, b, a2):
        for k in ('conn', 'ac'):
            if s.get(k):
                s[k].close()
    return ndiff


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--players', default='0-49')
    ap.add_argument('--steps', type=int, default=40)
    ap.add_argument('--services', default='lobby,data,quest,global-chat')
    ap.add_argument('--malformed', type=float, default=0.12)
    ap.add_argument('--framing', action='store_true', help='also break stream framing (zero length, missing newline, short length)')
    ap.add_argument('--truncate', action='store_true', help='include truncated payloads (Ruby calls handlers with nil)')
    ap.add_argument('--nul', action='store_true', help='include NUL bytes in strings (Ruby SQL literal breaks)')
    ap.add_argument('--chaos', action='store_true', help='also send negotiation/login/logout mid-sequence')
    ap.add_argument('--focus', default='')
    ap.add_argument('--exclude', default='', help='commands never sent (e.g. random ones: cs_draw_lot)')
    ap.add_argument('--out', default='run.jsonl')
    ap.add_argument('--stop-step', type=int, default=-1)
    opts = ap.parse_args()
    opts.focus = set(x for x in opts.focus.split(',') if x)
    opts.exclude = set(x for x in opts.exclude.split(',') if x)
    opts.inv = None
    lo, hi = map(int, opts.players.split('-'))
    master = load_master()
    if not opts.nul:
        STRINGS[:] = [x for x in STRINGS if '\x00' not in x]
    services = opts.services.split(',')
    rng = random.Random(opts.seed)
    total = 0
    opts.cov = open(opts.out.replace('steps.jsonl', 'cov.jsonl'), 'a') if opts.out.endswith('steps.jsonl') else None
    with open(opts.out, 'a') as out:
        for i in range(lo, hi + 1):
            user = 'fz%04d' % i
            service = random.Random(opts.seed * 7919 + i).choice(services)
            sseed = opts.seed * 100000 + i
            if os.environ.get('FZ_TIMEFILE'):
                # FZ_TIMEFILE / FZ_TIMETARGETS (epoch seconds, comma separated): before each player the servers'
                # clock (libfaketime offset file, stack.sh FZ_FAKETIME) jumps to FZ_TIME_LEAD seconds before the
                # next target, so the sequence runs across that boundary
                tg = [int(x) for x in os.environ['FZ_TIMETARGETS'].split(',')]
                target = tg[(i - lo) % len(tg)] - int(os.environ.get('FZ_TIME_LEAD', 20))
                open(os.environ['FZ_TIMEFILE'], 'w').write('%+d\n' % int(target - time.time()))
                time.sleep(1.5)
                print('time', time.strftime('%Y-%m-%d %H:%M:%S', time.gmtime(target)), flush=True)
            t0 = time.time()
            n = run_sequence(sseed, user, 'pw' + user, service, opts.steps, master, out, opts)
            total += n
            print('%s %s seed=%d diffs=%d %.1fs' % (user, service, sseed, n, time.time() - t0), flush=True)
    print('TOTAL step diffs', total)


if __name__ == '__main__':
    main()
