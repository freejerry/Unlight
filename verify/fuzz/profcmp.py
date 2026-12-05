"""profcmp.py DIR: compare the vortex-discovery distributions of ruby.jsonl, rust.jsonl, ruby2.jsonl (profdist.py):
reply-name sequences, data_id, map_id, pos_idx and the fixed columns; two-sample chi-square tests"""
import sys, json, collections
from scipy.stats import chi2_contingency
d = sys.argv[1]
R = {}
for s in ('ruby', 'rust', 'ruby2'):
    rows = [json.loads(l) for l in open('%s/%s.jsonl' % (d, s))]
    R[s] = dict(use=collections.Counter(' '.join(r[1]) for r in rows if r[0] == 'use'),
                prf=[r[1] for r in rows if r[0] == 'prf'])
for s in R:
    print(s, 'uses', sum(R[s]['use'].values()), 'found', len(R[s]['prf']), 'replies', dict(R[s]['use']))
def test(name, idx):
    cs = {s: collections.Counter(p[idx] for p in R[s]['prf']) for s in R}
    keys = sorted(set().union(*cs.values()), key=str)
    print(name, {s: [cs[s][k] for k in keys] for s in cs}, 'keys', keys)
    for a, b in (('rust', 'ruby'), ('rust', 'ruby2'), ('ruby', 'ruby2')):
        tab = [[cs[a][k] for k in keys], [cs[b][k] for k in keys]]
        tab = [list(x) for x in zip(*[col for col in zip(*tab) if sum(col) > 0])]
        if len(tab[0]) > 1:
            print('   %s vs %s p=%.3f' % (a, b, chi2_contingency(tab)[1]))
test('data_id', 0); test('map_id', 1); test('pos_idx', 2); test('state', 3); test('copy_type', 4); test('ttl_h', 5)
