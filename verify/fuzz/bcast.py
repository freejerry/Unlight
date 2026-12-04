"""Many simultaneous clients on Chat and GlobalChat. N users log in to Chat (and GlobalChat) on each
of the three stacks, join channels / audience rooms, then in R rounds every user sends one message
(channel, room, duel room, audience, or a GlobalChat help) from its own thread at the same moment.
Each user's received messages are compared across stacks as multisets (delivery order between
senders is timing).  usage: bcast.py FIRST N ROUNDS SEED"""
import os, re, sys, json, random, threading, collections, time
COUNT = re.compile(r'\[参加人数:\d+\]')  # join notice carries the member count at that instant (timing)
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields, par
first, n, rounds, seed = (int(x) for x in sys.argv[1:5])
bases = [int(x) for x in os.environ.get('FZ_BASES', '13000,14000,15000').split(',')]
users = ['fz%04d' % (first + i) for i in range(n)]
rng = random.Random(seed)
plan = []
for r in range(rounds):
    step = []
    for i, u in enumerate(users):
        k = rng.random()
        if k < 0.3:
            step.append((i, 'chat', 'cs_message_channel', ['c%d-%s' % (r, u), 1]))
        elif k < 0.5:
            step.append((i, 'chat', 'cs_message', ['m%d-%s' % (r, u)]))
        elif k < 0.65:
            step.append((i, 'chat', 'cs_message_room', ['r%d-%s' % (r, u), i % 3 + 1]))
        elif k < 0.8:
            step.append((i, 'chat', 'cs_message_audience', ['a%d-%s' % (r, u)]))
        elif k < 0.9:
            step.append((i, 'chat', 'cs_message_duel', ['d%d-%s' % (r, u), i % 3 + 1]))
        else:
            step.append((i, 'global-chat', 'cs_add_help_list', ['k%d%s' % (r, u), 'help%d' % r]))
    plan.append(step)

def stack(base):
    conns = {}
    for u in users:
        uid, key, ac, _ = auth_login('127.0.0.1', base, u, 'pw' + u)
        c, _, ok = service_login('127.0.0.1', base, 'chat', uid, key)
        g, _, ok2 = service_login('127.0.0.1', base, 'global-chat', uid, key)
        conns[u] = {'chat': c, 'global-chat': g, 'ac': ac}
    for i, u in enumerate(users):
        conns[u]['chat'].send_named('cs_channel_in', 1)
        conns[u]['chat'].send_named('cs_audience_channel_in', 'aud%d' % (i % 2))
    time.sleep(1.5)
    got = collections.defaultdict(list)
    def drain():
        for u in users:
            for svc in ('chat', 'global-chat'):
                for m in conns[u][svc].collect(quiet=0.05, maxwait=0.3):
                    nm = norm_fields(*decode_reply(svc, m[0], m[1]))
                    if nm[0] != 'sc_keep_alive':
                        got[u].append(COUNT.sub('[参加人数:N]', json.dumps(nm, ensure_ascii=False)))
    drain()
    for step in plan:
        bar = threading.Barrier(len(step))
        def send(i, svc, name, args):
            bar.wait()
            conns[users[i]][svc].send_named(name, *args)
        ts = [threading.Thread(target=send, args=a) for a in step]
        [t.start() for t in ts]; [t.join() for t in ts]
        time.sleep(0.4)
        drain()
    time.sleep(1.5); drain()
    for u in users:
        for c in conns[u].values():
            c.close()
    return {u: collections.Counter(v) for u, v in got.items()}

res = par(*[lambda b=b: stack(b) for b in bases])
for b, r in zip(bases, res):
    if isinstance(r, tuple):
        print("stack", b, "failed:", r); sys.exit(1)
bad = nd = 0
for u in users:
    a, b, c = (r.get(u, collections.Counter()) for r in res)
    if a != c:
        nd += 1
        if nd <= 2:
            print('nd', u, 'ruby-only', list((a - c).items())[:2], 'ruby2-only', list((c - a).items())[:2])
    elif a != b:
        bad += 1
        print('DIFF', u, 'ruby-only', list((a - b).items())[:3], 'rust-only', list((b - a).items())[:3])
print('users', len(users), 'messages', sum(sum(r.get(u, {}).values()) for u in users for r in res[:1]), 'diff', bad, 'nd', nd)
