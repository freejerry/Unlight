# clockfz.py SEED N: time-boundary differential on the clock stage (stage.sh). Per case both clocks are pinned
# to one instant T (day, month, year and leap-day edges, random micros) and cq's time columns are set around T
# (energy recovery, sale limit, rookie sale, login day, part expiry, quest find time, achievement end, vortex close),
# then the same Lobby, Quest and RaidData commands run on Ruby and Rust; replies and every table, time columns
# included (DBCMP_TIME=1), are compared.
import random, subprocess, sys, sqlite3, os, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
CLOCK = '/tmp/accept/clock/now'
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
EPOCH = dt.datetime(1970, 1, 1)

def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()

def fmt(t):
    return t.strftime('%Y-%m-%d %H:%M:%S.%f')

def q(t):
    return 'null' if t is None else f"'{fmt(t)}'"

def pick_T():
    day = rnd.choice([dt.date(2026, 12, 4), dt.date(2026, 12, 31), dt.date(2027, 1, 1), dt.date(2028, 2, 29),
                      dt.date(2028, 12, 31), dt.date(2026, 6, 30), dt.date(2026, 12, 6)])
    tm = rnd.choice([dt.time(0, 0, 0), dt.time(23, 59, 59), dt.time(0, 0, 1), dt.time(12, 34, 56),
                     dt.time(rnd.randint(0, 23), rnd.randint(0, 59), rnd.randint(0, 59))])
    us = rnd.choice([0, 0, rnd.randint(0, 999999)])
    return dt.datetime.combine(day, tm) + dt.timedelta(microseconds=us)

def off(T, choices):
    v = rnd.choice(choices)
    if v is None: return None
    return T + dt.timedelta(seconds=v, microseconds=rnd.choice([0, 0, rnd.randint(-999999, 999999)]))

def run(tag, port, flags, sends, user='cq'):
    args = ['bash', RUN, tag, str(port), flags]
    for s in sends: args += ['--send', s]
    return subprocess.run(args, capture_output=True, text=True,
                          env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1', 'U': user}).stdout

bad = 0
for case in range(n):
    T = pick_T()
    D = 86400
    sq = f"update avatars set energy={rnd.randint(0, 5)}, last_recovery_at={q(off(T, [0, -1, -1799, -1800, -1801, -3600, -5399, -5400, -9000, -rnd.randint(0, 20000), None]))}, " \
         f"sale_type={rnd.randint(0, 4)}, sale_limit_at={q(off(T, [None, -1, 0, 1, 3600, -3600, -D]))}, " \
         f"created_at={q(off(T, [-1, -D, -3 * D, -7 * D, -7 * D - 1, -30 * D, -rnd.randint(0, 40 * D)]))} where id=2;"
    OLD = [dt.datetime(2012, 12, 20, 14, 59, 59), dt.datetime(2012, 12, 20, 15, 0, 0), dt.datetime(2012, 12, 20, 15, 0, 0, 1),
           dt.datetime(2006, 9, 14, 13, 14, 59, 999999), dt.datetime(2006, 9, 14, 13, 15, 0), dt.datetime(2006, 9, 14, 13, 15, 1)]
    login = off(T, [0, -1, -D + 1, -D, -D - 1, -365 * D, -366 * D, -rnd.randint(0, 10 * D), None]) if rnd.random() < 0.6 else rnd.choice(OLD)
    sq += f"update players set login_at={q(login)}, " \
          f"logout_at={q(off(T, [0, -1, -D, -rnd.randint(0, 10 * D), None]))} where id=2;"
    sq += "delete from avatar_quest_inventories where avatar_id=2 and id>=9000;"
    for i in range(3):
        sq += f"insert into avatar_quest_inventories (id, avatar_id, quest_id, status, find_at, created_at, updated_at) values ({9000 + i}, 2, {rnd.choice([1, 2, 3])}, 4, {q(off(T, [-1, 0, 1, -60, 60]))}, {q(T)}, {q(T)});"
    for pid in [1, 5, 10, 15, 42, 43]:
        sq += f"update part_inventories set used={rnd.choice([0, 1, 2, 3, 3])}, end_at={q(off(T, [None, -1, 0, 1, -D, D]))} where avatar_id=2 and avatar_part_id={pid};"
    sq += f"update achievement_inventories set end_at={q(off(T, [None, -1, 0, 1, -D, D]))} where avatar_id=2 and id % 3 = {rnd.randint(0, 2)};"
    sq += f"update achievement_inventories set state={rnd.choice([0, 1, 2])} where avatar_id=2 and id % 4 = {rnd.randint(0, 3)};"
    sq += f"update profounds set close_at={q(off(T, [-1, 0, 1, -3600, 3600, -D]))};"
    sql_all(sq)
    with open(CLOCK, 'w') as f: f.write(str(int((T - EPOCH).total_seconds()) * 1000000 + T.microsecond))
    outs = [run(f'ck{case}L', 2, '--lobby', ['cs_avatar_update_check', 'cs_request_sale_limit_info', 'cs_parts_vanish_check',
                                               'cs_achievement_clear_check=true', 'cs_request_achievement_info', 'cs_inventory_update_check',
                                               'cs_clamps_appear_check', 'cs_new_profound_inventory_check', 'cs_avatar_update_check']),
            run(f'ck{case}Q', 5, '--quest', ['cs_quest_check_find=9000', 'cs_quest_check_find=9001', 'cs_quest_check_find=9002', 'cs_avatar_update_check']),
            run(f'ck{case}R', 100, '--proto raid_data', ['cs_request_notice', 'cs_check_vanish_profound=1', 'cs_request_update_inventory=1,2', 'cs_request_notice'])]
    with open(CLOCK, 'w') as f: f.write('')
    ok = all('reply differences 0' in o and 'tables differing: 0' in o for o in outs)
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', fmt(T), ' || '.join(o.strip().replace('\n', ' | ')[:500] for o in outs if not ('reply differences 0' in o and 'tables differing: 0' in o)), flush=True)
print('bad', bad)
