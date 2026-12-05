"""lotcmp.py DIR: per lot kind, prize (kind:id) counts on ruby / rust / ruby2, the rarity tally from rare_card_lots,
and two-sample chi-square tests (Rust against the pooled originals, and the two originals against each other)."""
import sys, json, sqlite3, collections
d = sys.argv[1]
db = sqlite3.connect('/tmp/fz/lot.db')
rar = {(k, a, i): r for k, a, i, r in db.execute('select lot_kind, article_kind, article_id, rarity from rare_card_lots')}
for k in (0, 1, 2):
    cnt = {}
    for s in ('ruby', 'rust', 'ruby2'):
        c = collections.Counter(); r = collections.Counter(); e = 0
        for l in open('%s/%s.k%d.jsonl' % (d, s, k)):
            nm, f = json.loads(l)
            if nm != 'sc_draw_rare_card_success':
                e += 1; continue
            key = (f['got_card_kind'], f['got_id'])
            c[key] += 1
            r[rar.get((k,) + key, '?')] += 1
            for b in (1, 2):
                r['blank_r%s' % rar.get((k, f['blank_card_kind%d' % b], f['blank%d_id' % b]), '?')] += 1
        cnt[s] = (c, r, e)
        print('kind %d %-5s n=%d err=%d rarity %s' % (k, s, sum(c.values()), e, sorted(r.items(), key=str)))
    from scipy.stats import chi2_contingency
    a, b, c = cnt['ruby'][0], cnt['rust'][0], cnt['ruby2'][0]
    keys = sorted(set(a) | set(b) | set(c))
    for name, t in (('rust vs ruby+ruby2', [[a[x] + c[x] for x in keys], [b[x] for x in keys]]), ('ruby vs ruby2', [[a[x] for x in keys], [c[x] for x in keys]])):
        t = [list(r) for r in zip(*[col for col in zip(*t) if sum(col)])]
        chi, pv, dof, _ = chi2_contingency(t)
        print('   %-20s chi2 %.1f dof %d p %.3f' % (name, chi, dof, pv))
