# itemsweep.py [FROM] [TO]: every avatar_items id used by cq on the clock stage (pinned clock, kernel-srand), ten per
# login: Lobby cs_avatar_use_item for each, then Quest cs_avatar_use_item=inv;1 for a second copy (ITEM_SVCS adds
# RaidData, Raid and Game). Replies and all tables
# (time columns too) compared after each batch.
import subprocess, sqlite3, os, sys, datetime as dt
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
ids = [r[0] for r in sqlite3.connect(DBS[0]).execute('select id from avatar_items order by id')]
lo = int(sys.argv[1]) if len(sys.argv) > 1 else 0; hi = int(sys.argv[2]) if len(sys.argv) > 2 else 10 ** 9
ids = [i for i in ids if lo <= i <= hi]
ALL = {'L': ('L', 2, '--lobby', '', ['cs_avatar_update_check']), 'Q': ('Q', 5, '--quest', ';1', ['cs_avatar_update_check']),
       'RD': ('RD', 100, '--proto raid_data', '', ['cs_request_notice']), 'R': ('R', 50, '--proto raid', '', ['cs_request_notice']),
       'G': ('G', 4, '--proto game', '', ['cs_keep_alive'])}
# ITEM_SVCS=L,Q,RD,R,G picks the services each item is used in (default Lobby and Quest).
SVCS = [ALL[x] for x in os.environ.get('ITEM_SVCS', 'L,Q').split(',')]
bad = 0
for b in range(0, len(ids), 10):
    batch = ids[b:b + 10]
    sq = "delete from item_inventories where id >= 60000; update avatars set energy=3, gems=5000, exp=100, free_duel_count=1 where id=2;"
    for k, i in enumerate(batch):
        for c in range(len(SVCS)):
            sq += f"insert into item_inventories (id, avatar_id, avatar_item_id, state, server_type, created_at, updated_at) values ({60000 + k * 8 + c}, 2, {i}, 0, 0, '2026-12-01 00:00:00.000000', '2026-12-01 00:00:00.000000');"
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(sq); c.commit(); c.close()
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    outs = []
    for c, (name, port, fl, suffix, tail) in enumerate(SVCS):
        tag = f'it{batch[0]}{name}'
        sends = [f'cs_avatar_use_item={60000 + k * 8 + c}{suffix}' for k in range(len(batch))] + tail
        a = ['bash', RUN, tag, str(port), fl]
        for s in sends: a += ['--send', s]
        outs.append(subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout)
    open('/tmp/accept/clock/now', 'w').close()
    ok = all('reply differences 0' in o and 'tables differing: 0' in o for o in outs)
    bad += not ok
    print(batch, 'OK' if ok else 'CHECK', ' || '.join(o.strip().replace('\n', ' | ')[:1200] for o in outs if not ('reply differences 0' in o and 'tables differing: 0' in o)), flush=True)
print('bad', bad)
