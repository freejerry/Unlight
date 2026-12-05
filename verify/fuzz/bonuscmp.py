"""bonuscmp.py DIR: login bonus (type, id, value) counts per stack and two-sample chi-square tests."""
import sys, json, collections
from scipy.stats import chi2_contingency
d = sys.argv[1]
cnt = {}
for s in ('ruby', 'rust', 'ruby2'):
    c = collections.Counter()
    for l in open('%s/%s.jsonl' % (d, s)):
        b = json.loads(l)
        c[tuple((x['type'], x['id'], x['value']) for x in b) or 'none'] += 1
    cnt[s] = c
    print(s, sum(c.values()), 'distinct', len(c), c.most_common(5))
a, b, c = cnt['ruby'], cnt['rust'], cnt['ruby2']
keys = sorted(set(a) | set(b) | set(c), key=str)
print('only in rust:', [k for k in keys if b[k] and not a[k] and not c[k]][:10])
for name, t in (('rust vs ruby+ruby2', [[a[x] + c[x] for x in keys], [b[x] for x in keys]]), ('ruby vs ruby2', [[a[x] for x in keys], [c[x] for x in keys]])):
    t = [list(r) for r in zip(*[col for col in zip(*t) if sum(col)])]
    chi, pv, dof, _ = chi2_contingency(t)
    print('%-20s chi2 %.1f dof %d p %.3f' % (name, chi, dof, pv))
