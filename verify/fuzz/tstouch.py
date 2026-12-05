"""tstouch.py SNAP DIR: for every table with updated_at, the set of row ids whose updated_at differs from the snapshot
(rows that existed before the run) in DIR/{ruby,rust,ruby2}.db; prints tables where Rust's set differs from both
originals' (when the originals agree), with the ids"""
import sys, sqlite3
snap, d = sys.argv[1], sys.argv[2]
s = sqlite3.connect(snap)
dbs = {n: sqlite3.connect('%s/%s.db' % (d, n)) for n in ('ruby', 'rust', 'ruby2')}
for (t,) in s.execute("select name from sqlite_master where type='table'"):
    cols = [r[1] for r in s.execute('pragma table_info(%s)' % t)]
    if 'updated_at' not in cols or 'id' not in cols:
        continue
    base = dict(s.execute('select id, updated_at from %s' % t))
    touched = {}
    for n, c in dbs.items():
        cur = dict(c.execute('select id, updated_at from %s' % t))
        touched[n] = {i for i, u in cur.items() if i in base and base[i] != u}
    if touched['ruby'] or touched['rust'] or touched['ruby2']:
        flag = 'DIFF' if touched['ruby'] == touched['ruby2'] and touched['rust'] != touched['ruby'] else ('nd' if touched['ruby'] != touched['ruby2'] else '')
        print('%-32s ruby %d rust %d ruby2 %d %s' % (t, len(touched['ruby']), len(touched['rust']), len(touched['ruby2']), flag))
        if flag == 'DIFF':
            print('   only ruby:', sorted(touched['ruby'] - touched['rust'])[:15], ' only rust:', sorted(touched['rust'] - touched['ruby'])[:15])
