"""raidwatch.py ATTACKERS WATCHERS STEPS SEED OUT DB: Raid notices while the boss takes damage.
Attackers (fzNNNN, one after another) fight the shared boss in seeded lockstep duels (FZ_DUEL_SEED, so one duel at
a time is deterministic). Watchers sit on RaidChat and RaidData of the same profound; after every attacker step all
watchers poll at once (threads): cs_update_boss_hp on both services with the damage they last saw, and now and then
cs_set_comment / cs_request_comment / cs_request_ranking_list / cs_request_rank_info / cs_request_notice.
Replies are compared per watcher and step; a step counts as different only when both originals agree and Rust differs.
usage: raidwatch.py 23-26 27-34 80 5 OUT.jsonl /tmp/fz/raid_conc2.db"""
import sys, json, random, sqlite3, threading, time
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
from duelfuzz import Stack, View, pick, par, RUBY, RUST, RUBY2
from fuzzlib import auth_login, service_login, decode_reply
from difffuzz import norm_fields

a_lo, a_hi = map(int, sys.argv[1].split('-'))
w_lo, w_hi = map(int, sys.argv[2].split('-'))
steps, seed, outp, db = int(sys.argv[3]), int(sys.argv[4]), sys.argv[5], sys.argv[6]
duelfuzz.SVC = 'raid'
c = sqlite3.connect(db)
inv = {n: i for n, i in c.execute("select p.name, pi.id from profound_inventories pi join avatars a on a.id=pi.avatar_id join players p on p.id=a.player_id")}
BASES = (RUBY, RUST, RUBY2)


class Watcher:
    def __init__(self, user, k):
        self.user = user
        uid, key, self.ac, _ = auth_login('127.0.0.1', BASES[k], user, 'pw' + user)
        self.chat, _, ok1 = service_login('127.0.0.1', BASES[k], 'raid-chat', uid, key)
        self.data, _, ok2 = service_login('127.0.0.1', BASES[k], 'raid-data', uid, key)
        self.ok = ok1 and ok2
        self.dmg_chat = self.dmg_data = 0
        self.last_comment = 0

    def poll(self, plan):
        out = []
        for svc, name, args in plan:
            conn = self.chat if svc == 'raid-chat' else self.data
            if name == 'cs_update_boss_hp':
                args = [1, self.dmg_chat if svc == 'raid-chat' else self.dmg_data]
            if name == 'cs_request_comment':
                args = [1, self.last_comment]
            conn.send_named(name, *args)
            msgs, _ = conn.barrier()
            dec = [decode_reply(svc, m[0], m[1]) for m in msgs]
            for n, f in dec:
                d = dict(f)
                if n == 'sc_update_boss_hp':
                    if svc == 'raid-chat': self.dmg_chat = d.get('damage', 0)
                    else: self.dmg_data = d.get('damage', 0)
                if n == 'sc_update_comment':
                    self.last_comment = d.get('last_id', self.last_comment)
            out.append([svc, name, [norm_fields(n, f) for n, f in dec if n != 'sc_keep_alive']])
        return out

    def close(self):
        for x in (self.chat, self.data, self.ac):
            x.close()


rng = random.Random(seed)
ws = {}
for i in range(w_lo, w_hi + 1):
    u = 'fz%04d' % i
    ws[u] = par(*[lambda k=k: Watcher(u, k) for k in range(3)])
out = open(outp, 'w')
ndiff = nd = 0


def poll_all(tag):
    global ndiff, nd
    plans = {}
    for u in ws:
        plan = [['raid-chat', 'cs_update_boss_hp', []], ['raid-data', 'cs_update_boss_hp', []]]
        r = rng.random()
        if r < 0.40: plan.append(['raid-data', 'cs_request_ranking_list', [inv[u], 0, 10]])
        elif r < 0.50: plan.append(['raid-data', 'cs_request_rank_info', [inv[u]]])
        elif r < 0.55: plan.append(['raid-data', 'cs_request_notice', []])
        plans[u] = plan
    res = {}
    lock = threading.Lock()
    def go(u, k):
        r = ws[u][k].poll(plans[u])
        with lock: res[(u, k)] = r
    ts = [threading.Thread(target=go, args=(u, k)) for u in ws for k in range(3)]
    [t.start() for t in ts]; [t.join() for t in ts]
    # comments one watcher at a time (their order is the arrival order, which threads would make random)
    if rng.random() < 0.5:
        u = rng.choice(sorted(ws))
        plan = [['raid-chat', 'cs_set_comment', [1, rng.choice(['hi', 'ok', 'gg', '頑張れ']), 0]]] if rng.random() < 0.5 else [['raid-chat', 'cs_request_comment', []]]
        r3 = par(*[lambda k=k: ws[u][k].poll(plan) for k in range(3)])
        for k in range(3): res[(u, k)] = res[(u, k)] + r3[k]
    for u in ws:
        a, b, a2 = res[(u, 0)], res[(u, 1)], res[(u, 2)]
        if a != b:
            isnd = a != a2
            if isnd: nd += 1
            else: ndiff += 1
            out.write(json.dumps(dict(tag=tag, user=u, nd=isnd, ruby=a, rust=b, ruby2=a2), ensure_ascii=False, default=str) + '\n')
            out.flush()


for i in range(a_lo, a_hi + 1):
    user = 'fz%04d' % i
    st = [Stack(b) for b in BASES]
    oks = par(*[lambda s=s: s.login(user, 'pw' + user) for s in st])
    if not all(x is True for x in oks):
        print(user, 'login', oks); continue
    par(*[lambda s=s: s.send('cs_boss_duel_start', [inv[user], 5, 1]) for s in st])
    v = View(); v.feed(st[0].stream)
    arng = random.Random(seed * 1000 + i)
    for k in range(steps):
        if v.finished:
            break
        name, args = pick(arng, v, 0.08)
        par(*[lambda s=s: s.send(name, args) for s in st])
        v.feed(st[0].steps[-1])
        poll_all('%s:%d' % (user, k))
    par(*[lambda s=s: s.send('cs_keep_alive', [], quiet=2.0) for s in st])
    same = st[0].stream == st[1].stream
    print(user, 'duel same' if same else ('duel nd' if st[0].stream != st[2].stream else 'duel DIFF'), 'watch diffs', ndiff, 'nd', nd, flush=True)
    [s.close() for s in st]
    poll_all('%s:end' % user)
print('TOTAL watch diffs', ndiff, 'nd', nd)
