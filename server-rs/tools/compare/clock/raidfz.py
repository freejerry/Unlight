# raidfz.py SEED N: random RaidData commands on the clock stage. Per case six vortexes (data 1001, 6, 14, 3082; every
# state; close_at around the pinned clock; copy type and defeat reward random; found by cq, a fake player or nobody)
# with profound_inventories for cq (random state, score, damage, reward state, deck) and a few fake players, then 15
# random commands: give up, vanish check, inventory update, boss HP, rank info and list, profound hash, get by hash,
# config change, send to friends, notice clear, deck index. Replies and all tables compared.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
def f(t): return "'" + t.strftime('%Y-%m-%d %H:%M:%S.%f') + "'"
def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()
bad = 0
for case in range(n):
    base = 7000 + case * 10
    q = "delete from profound_inventories where profound_id >= 7000 and profound_id < 9000; delete from profounds where id >= 7000 and id < 9000; delete from avatar_notices where avatar_id=2; delete from profound_logs where profound_id >= 7000 and profound_id < 9000;"
    prfs = []
    for k in range(6):
        pid = base + k; prfs.append(pid)
        found = rnd.choice([2, 2, 500, 501, 0])
        q += (f"insert into profounds (id, data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, set_defeat_reward, found_avatar_id, defeat_avatar_id, finish_at, server_type, created_at, updated_at) values "
              f"({pid}, {rnd.choice([1001, 6, 14, 3082])}, 'hz{pid}', {f(T + dt.timedelta(seconds=rnd.choice([-7200, -1, 0, 1, 3600, 86400])))}, {rnd.choice([0, 1, 2, 3, 4])}, {rnd.randint(0, 3)}, {rnd.randint(0, 8)}, "
              f"{rnd.choice([0, 1, 2])}, {rnd.choice([0, 1])}, {found}, {rnd.choice([0, 2, 500])}, {f(T)}, 0, {f(T - dt.timedelta(hours=2))}, {f(T - dt.timedelta(hours=2))});")
        for a in [2] + rnd.sample(range(500, 520), rnd.randint(0, 4)):
            if a == 2 and rnd.random() < 0.15: continue
            sc = rnd.choice([0, 1, 100, 5000])
            q += (f"insert into profound_inventories (avatar_id, profound_id, deck_idx, damage_count, score, state, found, defeat, reward_state, btl_count, created_at, updated_at) values "
                  f"({a}, {pid}, {rnd.choice([0, 1, 2])}, {rnd.choice([0, sc, 300])}, {sc}, {rnd.choice([0, 1, 2, 3, 4, 5, 6, 7])}, {1 if a == found else 0}, 0, {rnd.choice([0, 0, 1, 2])}, {rnd.randint(0, 3)}, {f(T)}, {f(T)});")
    sql_all(q)
    c = sqlite3.connect(DBS[0])
    invs = [r[0] for r in c.execute(f'select id from profound_inventories where avatar_id=2 and profound_id >= {base} and profound_id < {base + 10}')]
    oinv = [r[0] for r in c.execute(f'select id from profound_inventories where avatar_id!=2 and profound_id >= {base} and profound_id < {base + 10} limit 3')]
    c.close()
    inv = lambda: rnd.choice(invs + invs + oinv + [0, 999999]) if invs else rnd.choice(oinv + [0, 999999])
    prf = lambda: rnd.choice(prfs + [0, 999999])
    sends = []
    for _ in range(15):
        k = rnd.random()
        if k < 0.1: sends.append(f'cs_give_up_profound={inv()}')
        elif k < 0.2: sends.append(f'cs_check_vanish_profound={inv()}')
        elif k < 0.3: sends.append(f'cs_request_update_inventory={",".join(str(prf()) for _ in range(rnd.randint(0, 3)))}')
        elif k < 0.38: sends.append(f'cs_update_boss_hp={prf()};{rnd.choice([0, 10, 999999])}')
        elif k < 0.45: sends.append(f'cs_request_rank_info={inv()}')
        elif k < 0.52: sends.append(f'cs_request_ranking_list={inv()};{rnd.choice([0, 1, 5])};{rnd.choice([1, 5, 10])}')
        elif k < 0.58: sends.append(f'cs_request_profound_hash={prf()}')
        elif k < 0.64: sends.append(f'cs_get_profound=hz{prf()}')
        elif k < 0.72: sends.append(f'cs_change_profound_config={prf()};{rnd.choice([0, 1, 2, 3])};{rnd.choice(["true", "false"])}')
        elif k < 0.78: sends.append(f'cs_send_profound_friend={prf()}')
        elif k < 0.84: sends.append(f'cs_profound_notice_clear={rnd.choice([0, 1, 2])}')
        elif k < 0.88: sends.append(f'cs_update_current_deck_index={rnd.choice([0, 1, 2, 9])}')
        else: sends.append('cs_request_notice')
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    a = ['bash', RUN, f'rz{case}', '100', '--proto raid_data']
    for s in sends: a += ['--send', s]
    out = subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', '' if ok else out.strip().replace('\n', ' | ')[:1500], flush=True)
    if not ok: break
print('bad', bad)
