"""Compare two SQLite databases row by row, ignoring timestamp columns.
usage: dbdiff.py RUBY.db RUST.db [RUBY2.db] [--show N]
With RUBY2 (a second original run of the same inputs), rows where the two original runs
disagree are counted as nondeterministic and not reported as differences."""
import sqlite3, sys, re

IGN = re.compile(r'(_at$|^created|^updated)')


def dump(path):
    db = sqlite3.connect(path)
    out = {}
    for (t,) in db.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'"):
        cols = [r[1] for r in db.execute('pragma table_info("%s")' % t)]
        keep = [c for c in cols if not IGN.search(c)]
        if not keep:
            continue
        rows = db.execute('select %s from "%s"' % (','.join('"%s"' % c for c in keep), t)).fetchall()
        if 'id' in keep:
            i = keep.index('id')
            out[t] = (keep, {r[i]: r for r in rows})
        else:
            out[t] = (keep, {r: r for r in rows})
    return out


def main():
    a, b = dump(sys.argv[1]), dump(sys.argv[2])
    c = dump(sys.argv[3]) if len(sys.argv) > 3 and not sys.argv[3].startswith('--') else None
    nd_total = 0
    show = int(sys.argv[sys.argv.index('--show') + 1]) if '--show' in sys.argv else 5
    total = 0
    for t in sorted(set(a) | set(b)):
        if t not in a or t not in b:
            print('TABLE only in', 'ruby' if t in a else 'rust', t); total += 1; continue
        ca, ra = a[t]; cb, rb = b[t]
        if ca != cb:
            print('COLUMNS differ', t, set(ca) ^ set(cb))
        common = [c for c in ca if c in cb]
        ia = [ca.index(c) for c in common]; ib = [cb.index(c) for c in common]
        diffs = []
        for k in sorted(set(ra) | set(rb), key=lambda x: (str(type(x)), x)):
            x = tuple(ra[k][i] for i in ia) if k in ra else None
            y = tuple(rb[k][i] for i in ib) if k in rb else None
            if x != y:
                if c is not None:
                    cc, rc = c.get(t, (common, {}))
                    z = tuple(rc[k][cc.index(cn)] for cn in common) if k in rc else None
                    if z != x:
                        nd_total += 1
                        continue
                diffs.append((k, x, y))
        if diffs:
            total += len(diffs)
            print('== %s: %d rows differ' % (t, len(diffs)))
            for k, x, y in diffs[:show]:
                if x and y:
                    d = {common[i]: (x[i], y[i]) for i in range(len(common)) if x[i] != y[i]}
                    print('   id=%s ruby/rust %s' % (k, d))
                else:
                    print('   id=%s ruby=%s rust=%s' % (k, x, y))
    print('TOTAL differing rows', total, 'nondeterministic rows skipped', nd_total)


main()
