# achfz.py SEED N: achievement checks on the clock stage. Per case cq's level, wins, points, quest progress, gems, exp,
# energy and friend count are random, a random third of cq's achievement inventories gets random state / progress /
# end_at / code, and up to 30 inventories of random achievements are added (duplicates too). Then Lobby clear checks
# (with and without notice), special clear checks, achievement info, selectable items and notice clears; replies and
# all tables compared. Both clocks pinned, kernel-srand.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
def f(t): return 'null' if t is None else "'" + t.strftime('%Y-%m-%d %H:%M:%S.%f') + "'"
def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()
c = sqlite3.connect(DBS[0]); achs = [r[0] for r in c.execute('select id from achievements')]; c.close()
bad = 0
for case in range(n):
    q = (f"update avatars set level={rnd.choice([1, 5, 10, 30, 60, 99])}, win={rnd.choice([0, 1, 10, 100, 1000])}, point={rnd.choice([0, 1500, 2000, 3000])}, "
         f"quest_flag={rnd.choice([0, 5, 20, 60])}, quest_clear_num={rnd.choice([0, 10, 100])}, gems={rnd.choice([0, 1000, 100000])}, exp={rnd.choice([0, 500, 99999])}, "
         f"energy={rnd.randint(0, 5)}, quest_point={rnd.choice([0, 100, 5000])} where id=2; delete from achievement_inventories where id >= 700000; delete from avatar_notices where avatar_id=2;")
    q += (f"update achievement_inventories set state={rnd.choice([0, 1, 2])}, progress={rnd.choice([0, 1, 5, 100])}, "
          f"end_at={f(rnd.choice([None, T - dt.timedelta(days=1), T + dt.timedelta(days=1), T]))}, code={rnd.choice(['null', chr(39) + chr(39), chr(39) + 'abc' + chr(39)])} "
          f"where avatar_id=2 and id % 3 = {rnd.randint(0, 2)};")
    for i in range(rnd.randint(0, 30)):
        q += (f"insert into achievement_inventories (id, avatar_id, achievement_id, state, progress, before_avatar_id, end_at, code, created_at, updated_at) values "
              f"({700000 + i}, 2, {rnd.choice(achs)}, {rnd.choice([0, 0, 1, 2])}, {rnd.choice([0, 1, 3, 50])}, 0, {f(rnd.choice([None, T + dt.timedelta(hours=5), T - dt.timedelta(hours=5)]))}, null, {f(T)}, {f(T)});")
    sql_all(q)
    sends = []
    for _ in range(10):
        k = rnd.random()
        if k < 0.35: sends.append(f'cs_achievement_clear_check={rnd.choice(["true", "false"])}')
        elif k < 0.55: sends.append(f'cs_achievement_special_clear_check={rnd.choice([0, 1, 2, 3, 5, 99])}')
        elif k < 0.7: sends.append('cs_request_achievement_info')
        elif k < 0.8: sends.append(f'cs_get_notice_selectable_item={rnd.choice(["1,2", "1", "", "5,6,7"])}')
        elif k < 0.9: sends.append(f'cs_notice_clear={rnd.choice([0, 1, 2])};{rnd.choice(["", "1,2", "0,0"])}')
        else: sends.append('cs_avatar_update_check')
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    a = ['bash', RUN, f'ac{case}', '2', '--lobby']
    for s in sends: a += ['--send', s]
    out = subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', '' if ok else out.strip().replace('\n', ' | ')[:1500], flush=True)
    if not ok: break
print('bad', bad)
