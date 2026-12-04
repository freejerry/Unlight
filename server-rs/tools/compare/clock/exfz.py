# exfz.py SEED [FROM] [TO]: card exchange (Lobby cs_request_exchange, CharaCardRequirement.exchange) for every chara card
# id, ten per login. cq's binder gets the target's requirements at random counts (one short, exact, one over) plus
# copies of a random c_id (coins, tips and high-rarity cards use c_id); both clocks pinned. Replies and all tables compared.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); rnd = random.Random(seed)
lo = int(sys.argv[2]) if len(sys.argv) > 2 else 0; hi = int(sys.argv[3]) if len(sys.argv) > 3 else 10 ** 9
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
c = sqlite3.connect(DBS[0])
ids = [r[0] for r in c.execute('select id from chara_cards order by id') if lo <= r[0] <= hi]
allids = [r[0] for r in c.execute('select id from chara_cards')]
rare = [r[0] for r in c.execute('select id from chara_cards where kind=0 and rarity>5')]
reqs = {}
for cc, rid, n in c.execute('select chara_card_id, require_chara_card_id, require_num from chara_card_requirements'):
    reqs.setdefault(cc, []).append((rid, n))
c.close()
BINDER = 1619
bad = 0
for b in range(0, len(ids), 10):
    batch = ids[b:b + 10]
    sq = "delete from card_inventories where chara_card_deck_id=%d or id >= 900000; delete from avatar_notices where avatar_id=2;" % BINDER
    inv = 900000
    sends = []
    for t in batch:
        cid = rnd.choice([0, rnd.choice(allids), rnd.choice(rare)] + [r for r, _ in reqs.get(t, [])])
        give = [(r, max(0, n + rnd.choice([-1, 0, 0, 1]))) for r, n in reqs.get(t, [])] + [(cid, rnd.randint(0, 12))]
        for r, n in give:
            for _ in range(n):
                sq += f"insert into card_inventories (id, chara_card_deck_id, chara_card_id, position, created_at, updated_at) values ({inv}, {BINDER}, {r}, 0, '2026-12-01 00:00:00.000000', '2026-12-01 00:00:00.000000');"
                inv += 1
        sends.append(f'cs_request_exchange={t};{cid}')
        if rnd.random() < 0.3: sends.append(f'cs_request_exchange={t};{cid}')
    for d in DBS:
        cn = sqlite3.connect(d, timeout=30); cn.executescript(sq); cn.commit(); cn.close()
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    a = ['bash', RUN, f'ex{batch[0]}', '2', '--lobby']
    for s in sends + ['cs_avatar_update_check']: a += ['--send', s]
    out = subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(batch[0], batch[-1], 'OK' if ok else 'CHECK', '' if ok else out.strip().replace('\n', ' | ')[:1500], flush=True)
print('bad', bad)
