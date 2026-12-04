# apfz.py SEED N: apology rewards (AvatarApology#get_body, Avatar#get_apology_items at Data login) on the clock stage.
# Random bodies: odd dates (Feb 30, month names, empty or missing parts, out of range), duplicate dates, missing "_",
# and random treasure entries "genre/id/num[/type]". Replies and tables compared (memcached flushed first,
# avatar_apologies is cached).
import random, subprocess, sys, sqlite3, os
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
DATES = ['2026-12-04', '2026-2-30', '2026-02-31', '2026-2-32', '2026-13-1', '2026-0-1', '2026-1-0', '2026-jan-5', '2026-Feb-05',
         '2026-feb-5', '2026', '2026-5', 'x-1-1', '2026--1', '2026-1-', '-1-1', '2028-2-29', '2027-2-29', '2026-12-31', '2026-15-1',
         '2026-16-1', '0-1-1', '2026-1-1-9', '2026-05-07', '2026-5-7', '12x-3-4', '2026-3x-4', '2026-3-4x', '']
def item():
    g = rnd.choice([0, 1, 2, 3, 3, 4, 4, 5, 6, 7, 9])
    i = rnd.choice([0, 1, 2, 5, 10, 20, 60, 999])
    f = [str(g), str(i), str(rnd.choice([0, 1, 2, 3]))]
    if rnd.random() < 0.7: f.append(str(rnd.choice([0, 1, 2])))
    return '/'.join(f)
bad = 0
for case in range(n):
    entries = []
    for _ in range(rnd.randint(0, 4)):
        d = rnd.choice(DATES)
        if rnd.random() < 0.08: entries.append(d); continue
        entries.append(d + '_' + '+'.join(item() for _ in range(rnd.randint(1, 3))))
    body = '|'.join(entries) + rnd.choice(['', '', '|'])
    has = rnd.random() < 0.9
    sq = "delete from avatar_apologies where avatar_id=2; delete from avatar_notices where avatar_id=2;"
    if has:
        sq += "insert into avatar_apologies (avatar_id, body, created_at, updated_at) values (2, '%s', '2026-12-04 00:00:00.000000', '2026-12-04 00:00:00.000000');" % body.replace("'", "''")
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(sq); c.commit(); c.close()
    subprocess.run(['bash', '-c', 'R=$(sed -n "s/.*MEMCACHE_CONFIG = .127.0.0.1:\\([0-9]*\\).*/\\1/p" /tmp/accept/cr/app/server/src/db_config.rb); for p in $R 19911; do echo flush_all | nc -q1 127.0.0.1 $p >/dev/null; done'])
    out = subprocess.run(['bash', RUN, f'ap{case}', '3', '', '--send', 'cs_keep_alive'], capture_output=True, text=True,
                         env={**os.environ, 'DBN': '12'}).stdout
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', repr(body)[:200], '' if ok else out.strip().replace('\n', ' | ')[:900], flush=True)
print('bad', bad)
