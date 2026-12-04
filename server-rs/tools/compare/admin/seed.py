import sqlite3, sys, random
db = sqlite3.connect(sys.argv[1]); random.seed(5)
cols = [r[1] for r in db.execute("pragma table_info(avatars)")]
pcols = [r[1] for r in db.execute("pragma table_info(players)")]
base = db.execute("select * from avatars where id=(select min(id) from avatars)").fetchone()
pbase = db.execute("select * from players where id=(select player_id from avatars where id=(select min(id) from avatars))").fetchone()
for i in range(40):
    p = list(pbase); p[pcols.index('id')] = None; p[pcols.index('name')] = f"seedp{i}"
    cur = db.execute(f"insert into players ({','.join(pcols)}) values ({','.join('?'*len(pcols))})", p)
    pid = cur.lastrowid
    a = list(base); a[cols.index('id')] = None; a[cols.index('player_id')] = pid; a[cols.index('name')] = f"seed{i}"
    a[cols.index('point')] = random.choice([1500, 1500, 1600, 1720, 1900, 2100, 980, 1500 + i * 13])
    for c in ('event_point', 'quest_point', 'gems', 'exp'):
        if c in cols: a[cols.index(c)] = random.randint(0, 3000)
    if 'server_type' in cols: a[cols.index('server_type')] = 0
    if 'sale_limit_at' in cols: a[cols.index('sale_limit_at')] = random.choice([None, '2026-12-05 03:00:00.000000', '2026-12-01 03:00:00.000000'])
    if 'sale_type' in cols: a[cols.index('sale_type')] = random.choice([0, 1, 2])
    db.execute(f"insert into avatars ({','.join(cols)}) values ({','.join('?'*len(cols))})", a)
db.commit()
