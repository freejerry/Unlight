"""questpickfit.py DIR: drawn rarity per timer against the theoretical MAP_REALITY probabilities (rarities 7-10 pooled)."""
import sys, json, sqlite3, collections
from scipy.stats import chisquare
T = [[1000000, 679287, 415285, 236395, 115177, 47563, 16517, 4783, 1132, 197],
     [1000000, 770500, 491699, 291424, 150330, 66898, 25489, 8238, 2206, 436],
     [1000000, 802410, 562374, 345860, 187889, 89438, 37028, 13197, 3941, 870],
     [1000000, 870784, 680091, 448434, 255313, 129128, 57584, 22385, 7357, 1790]]
d = sys.argv[1]
for s in ('ruby', 'rust', 'ruby2'):
    res = json.load(open('%s/%s.json' % (d, s))); db = sqlite3.connect('%s/%s.db' % (d, s))
    for t in range(4):
        c = collections.Counter()
        for tt, inv, e in res:
            if tt == t and inv:
                c[min(7, db.execute('select q.rarity from avatar_quest_inventories i join quests q on q.id=i.quest_id where i.id=?', (inv,)).fetchone()[0])] += 1
        n = sum(c.values()); tb = T[t] + [0]
        p = [(tb[k - 1] - tb[k]) / 1e6 for k in range(1, 11)]
        p = p[:6] + [sum(p[6:])]
        obs = [c[k] for k in range(1, 8)]
        st, pv = chisquare(obs, [x * n for x in p])
        print('%-5s timer %d n=%d obs %s chi2 %.1f p %.3f' % (s, t, n, obs, st, pv))
