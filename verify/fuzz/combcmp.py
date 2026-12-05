"""combcmp.py DIR: per material, compare the distribution of whole synthesis results (reply names and fields) and of
each weapon stat between ruby.jsonl, rust.jsonl and ruby2.jsonl (combdist.py); two-sample chi-square tests"""
import sys, json, collections
from scipy.stats import chi2_contingency
d = sys.argv[1]
R = {s: [json.loads(l) for l in open('%s/%s.jsonl' % (d, s))] for s in ('ruby', 'rust', 'ruby2')}
def chi(cs, label):
    keys = sorted(set().union(*cs.values()), key=str)
    out = []
    for a, b in (('rust', 'ruby'), ('rust', 'ruby2'), ('ruby', 'ruby2')):
        tab = [[cs[a][k] for k in keys], [cs[b][k] for k in keys]]
        cols = [col for col in zip(*tab) if sum(col) > 0]
        out.append('%s/%s %s' % (a, b, 'p=%.3f' % chi2_contingency([list(x) for x in zip(*cols)])[1] if len(cols) > 1 else 'same-single'))
    print('  %-12s %d values  %s' % (label, len(keys), '  '.join(out)))
for mat in (10000, 5005, 5013, 6001):
    rows = {s: [r[1] for r in R[s] if r[0] == mat] for s in R}
    print('material', mat, {s: len(v) for s, v in rows.items()})
    shapes = {s: collections.Counter(' '.join(x[0] for x in r) for r in v) for s, v in rows.items()}
    print('  reply shapes', {s: dict(c) for s, c in shapes.items()})
    def field(r, k):
        for nm, f in r:
            if nm == 'sc_update_combine_weapon_data':
                return f.get(k)
        return None
    for k in ('base_sap', 'base_sdp', 'base_aap', 'base_adp', 'add_sap', 'add_sdp', 'add_aap', 'add_adp', 'base_max', 'add_max', 'passive_id', 'restriction', 'count_str', 'level', 'exp'):
        chi({s: collections.Counter(field(r, k) for r in v) for s, v in rows.items()}, k)
    chi({s: collections.Counter(json.dumps(r, sort_keys=True) for r in v) for s, v in rows.items()}, 'whole')
