"""tsorder.py DIR SINCE: for every table with created_at and updated_at, count the rows created after SINCE in
DIR/{ruby,rust,ruby2}.db by order of the two columns (created<updated, equal, created>updated), and for profounds
the order of close_at - ttl against created_at / updated_at; prints the tables where the stacks differ"""
import sys, sqlite3
d, since = sys.argv[1], sys.argv[2]
res = {}
for name in ('ruby', 'rust', 'ruby2'):
    c = sqlite3.connect('%s/%s.db' % (d, name))
    for (t,) in c.execute("select name from sqlite_master where type='table'"):
        cols = [r[1] for r in c.execute('pragma table_info(%s)' % t)]
        if 'created_at' in cols and 'updated_at' in cols:
            r = c.execute("select count(*), sum(created_at<updated_at), sum(created_at=updated_at), sum(created_at>updated_at) from %s where created_at > ?" % t, (since,)).fetchone()
            if r[0]:
                res.setdefault(t, {})[name] = r
    try:
        r = c.execute("select sum(close_at < created_at), sum(close_at = created_at), count(*) from (select datetime(julianday(p.close_at) - d.ttl/24.0) close_at, datetime(p.created_at) created_at from profounds p join profound_datas d on d.id = p.data_id where p.created_at > ?)", (since,)).fetchone()
        if r[2]:
            res.setdefault('profounds close_at-ttl vs created_at (s precision)', {})[name] = r
    except sqlite3.Error:
        pass
for t, v in sorted(res.items()):
    print('%-28s %s %s' % (t, v, 'DIFF' if v.get('rust') != v.get('ruby') and v.get('ruby') == v.get('ruby2') else ''))
