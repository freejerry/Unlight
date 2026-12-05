# questfz.py SEED N: random Quest service commands (no duel play) on the clock stage. Per case cq's quest flag, clear
# count, energy, quest point and capacity are random; 15 commands follow: get quest on any map with any find time,
# map info, confirm / start / abort / delete / next land / find check / send on own, other and unknown inventories,
# quest log, item buy and use. Replies and all tables compared; kernel-srand fixes the quest draws.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()
bad = 0
for case in range(n):
    sql_all(f"update avatars set quest_flag={rnd.choice([0, 1, 2, 5, 10, 20, 30, 60])}, quest_clear_num={rnd.choice([0, 1, 5, 30, 99])}, energy={rnd.randint(0, 5)}, "
            f"quest_point={rnd.choice([0, 10, 500])}, quest_inventory_max={rnd.choice([3, 5, 10, 20])}, gems={rnd.choice([0, 300, 99999])} where id=2;"
            f"update avatar_quest_inventories set status=0 where avatar_id=2 and status=2;")
    c = sqlite3.connect(DBS[0])
    inv = [r[0] for r in c.execute('select id from avatar_quest_inventories where avatar_id=2')]
    oth = [r[0] for r in c.execute('select id from avatar_quest_inventories where avatar_id!=2 limit 3')]
    c.close()
    pick = lambda: rnd.choice(inv + inv + oth + [0, 999999]) if inv else rnd.choice(oth + [0, 999999])
    sends = []
    for _ in range(15):
        k = rnd.random()
        if k < 0.25: sends.append(f'cs_get_quest={rnd.choice([1, 2, 3, 4, 5, 7, 10, 15, 20, 30, 31, 999, 2009, 2010, 3000, 0])};{rnd.choice([0, 0, 1, 2, 5, 10, 11])}')
        elif k < 0.3: sends.append(f'cs_request_quest_map_info={rnd.choice([0, 1, 2, 3, 9])}')
        elif k < 0.4: sends.append(f'cs_quest_confirm={pick()};{rnd.choice([0, 1, 2, 3, 9])}')
        elif k < 0.48: sends.append(f'cs_quest_start={pick()};{rnd.choice([0, 1, 2, 3, 9])}')
        elif k < 0.55: sends.append(f'cs_quest_abort={pick()};{rnd.choice([0, 1, 2, 3])}')
        elif k < 0.63: sends.append(f'cs_quest_delete={pick()}')
        elif k < 0.71: sends.append(f'cs_quest_check_find={pick()}')
        elif k < 0.76: sends.append(f'cs_send_quest={rnd.choice([3, 2, 999, 0])};{pick()}')
        elif k < 0.8: sends.append(f'cs_get_quest_log_page_info={rnd.choice([0, 1, 5])}')
        elif k < 0.83: sends.append(f'cs_get_quest_log_info={rnd.choice([0, 1, 2, 999])}')
        elif k < 0.86: sends.append(f'cs_set_quest_log={rnd.choice(["log", "", "長い" * 20])}')
        elif k < 0.9: sends.append(f'cs_avatar_buy_item={rnd.choice([0, 1, 2])};{rnd.choice([1, 2, 5, 11, 999])}')
        elif k < 0.95: sends.append(f'cs_avatar_use_item={rnd.choice([1, 5, 10, 13, 18, 999])};{rnd.choice([0, 1, 3])}')
        else: sends.append('cs_avatar_update_check')
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000 + case * 1000000))
    a = ['bash', RUN, f'qz{case}', '5', '--quest']
    for s in sends: a += ['--send', s]
    out = subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', '' if ok else out.strip().replace('\n', ' | ')[:1500], flush=True)
    if not ok: break
print('bad', bad)
