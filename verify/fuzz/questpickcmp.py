"""questpickcmp.py DIR: drawn quest rarity per timer on ruby / rust / ruby2 with two-sample chi-square tests."""
import sys, json, sqlite3, collections
from scipy.stats import chi2_contingency
d = sys.argv[1]
cnt = {}
for s in ('ruby', 'rust', 'ruby2'):
    res = json.load(open('%s/%s.json' % (d, s)))
    db = sqlite3.connect('%s/%s.db' % (d, s))
    c = collections.defaultdict(collections.Counter)
    errs = sum(1 for r in res if r[2])
    for t, inv, e in res:
        if inv:
            q = db.execute('select q.rarity, q.id from avatar_quest_inventories i join quests q on q.id=i.quest_id where i.id=?', (inv,)).fetchone()
            c[t][q[0] if q else None] += 1
    cnt[s] = c
    print(s, 'errors', errs, {t: sorted(c[t].items(), key=str) for t in sorted(c)})
for t in range(4):
    a, b, c2 = cnt['ruby'][t], cnt['rust'][t], cnt['ruby2'][t]
    keys = sorted(set(a) | set(b) | set(c2), key=str)
    for name, tb in (('rust vs ruby+ruby2', [[a[x] + c2[x] for x in keys], [b[x] for x in keys]]), ('ruby vs ruby2', [[a[x] for x in keys], [c2[x] for x in keys]])):
        tb = [list(r) for r in zip(*[col for col in zip(*tb) if sum(col)])]
        chi, pv, dof, _ = chi2_contingency(tb)
        print('timer %d %-20s chi2 %.1f dof %d p %.3f' % (t, name, chi, dof, pv))
