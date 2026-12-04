import sqlite3, sys, re
def dump(p):
    db = sqlite3.connect(p); out = {}
    for (t,) in db.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not in ('unlight_cache','model_cache','cache')"):
        rows = db.execute(f'select * from "{t}" order by 1').fetchall()
        out[t] = [tuple(re.sub(r'(\d{4}-\d\d-\d\d[ T]\d\d:\d\d):\d\d(\.\d+)?', r'\1', v) if isinstance(v, str) else v for v in r) for r in rows]
    return out
a, b = dump(sys.argv[1]), dump(sys.argv[2])
bad = 0
for t in sorted(set(a) | set(b)):
    if a.get(t) != b.get(t):
        bad += 1
        ra, rb = set(a.get(t) or []), set(b.get(t) or [])
        print(f"TABLE {t}: ruby {len(a.get(t) or [])} rust {len(b.get(t) or [])}")
        for r in sorted(ra - rb, key=str)[:4]: print("  ruby only", r[:12])
        for r in sorted(rb - ra, key=str)[:4]: print("  rust only", r[:12])
sa=sorted(sqlite3.connect(sys.argv[1]).execute("select type,name,sql from sqlite_master where name not like 'sqlite_%'").fetchall(), key=str)
sb=sorted(sqlite3.connect(sys.argv[2]).execute("select type,name,sql from sqlite_master where name not like 'sqlite_%'").fetchall(), key=str)
for r in sorted(set(sa)^set(sb), key=str): print("SCHEMA", "ruby" if r in sa else "rust", r)
print("tables differ:", bad)
