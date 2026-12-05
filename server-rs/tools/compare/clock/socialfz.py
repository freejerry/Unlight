# socialfz.py SEED N: friend links on the clock stage. Per case random friend_links among cq, cq2 and the fake players
# 500-519 (every link type, both directions, duplicates) and a random friend_max; then random Lobby friend commands
# (apply, confirm, delete, block, friend list / info) and Data friend lists, invites, comeback, other avatar info and
# avatar search. Replies and all tables compared.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()
P = [2, 3] + list(range(500, 520))
bad = 0
for case in range(n):
    q = f"delete from friend_links; delete from avatar_notices where avatar_id in (2,3); update avatars set friend_max={rnd.choice([0, 1, 3, 10, 50])} where id=2;"
    for i in range(rnd.randint(0, 25)):
        a, b = rnd.sample(P, 2)
        if rnd.random() < 0.6: a = rnd.choice([2, a]) if rnd.random() < 0.5 else a; b = 2 if a != 2 and rnd.random() < 0.5 else b
        q += f"insert into friend_links (relating_player_id, related_player_id, friend_type, invated, server_type, created_at, updated_at) values ({a}, {b}, {rnd.choice([0, 1, 2, 3, 4])}, {rnd.choice([0, 1])}, 0, '2026-12-01 00:00:00.000000', '2026-12-01 00:00:00.000000');"
    sql_all(q)
    pid = lambda: rnd.choice(P + [0, 999999])
    lob, dat = [], []
    for _ in range(12):
        k = rnd.random()
        if k < 0.2: lob.append(f'cs_friend_apply={pid()}')
        elif k < 0.4: lob.append(f'cs_friend_confirm={pid()}')
        elif k < 0.55: lob.append(f'cs_friend_delete={pid()}')
        elif k < 0.68: lob.append(f'cs_block_apply={pid()}')
        elif k < 0.8: lob.append(f'cs_request_friend_list={rnd.choice([0, 1, 2])};{rnd.choice([0, 1, 5])}')
        else: lob.append('cs_request_friend_info')
    for _ in range(8):
        k = rnd.random()
        if k < 0.4: dat.append(f'cs_request_friend_list={rnd.choice([0, 1, 2, 3])};{rnd.choice([0, 1, 5, 30])};{rnd.choice([1, 5, 10, 50])}')
        elif k < 0.55: dat.append(f'cs_friend_invite={rnd.choice(["12345", "", "fk1", "abc,def"])}')
        elif k < 0.65: dat.append(f'cs_send_comeback_friend={rnd.choice(["12345", "", "fk2"])}')
        elif k < 0.8: dat.append(f'cs_request_other_avatar_info={rnd.choice([2, 3, 500, 510, 999999])}')
        elif k < 0.9: dat.append(f'cs_find_avatar={rnd.choice(["cq", "cq2", "fake1", "fake", "", "zz"])}')
        else: dat.append('cs_request_friends_info')
    outs = []
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    for tag, port, fl, sends in [(f'so{case}L', 2, '--lobby', lob), (f'so{case}D', 3, '', dat)]:
        a = ['bash', RUN, tag, str(port), fl]
        for s in sends: a += ['--send', s]
        outs.append(subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout)
    open('/tmp/accept/clock/now', 'w').close()
    ok = all('reply differences 0' in o and 'tables differing: 0' in o for o in outs)
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', ' || '.join(o.strip().replace('\n', ' | ')[:1500] for o in outs if not ('reply differences 0' in o and 'tables differing: 0' in o)), flush=True)
    if not ok: break
print('bad', bad)
