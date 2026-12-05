"""pvp_replay.py STREAMS.jsonl PAIR_FIRST [--from N] [--rule 1]: replay a recorded pvpfuzz pair (with FZ_DROP
'X' steps) on the three main stacks (fresh from the same snapshot) and print each side's replies per step
where Ruby and Rust differ (or every step from N)."""
import json, sys
sys.path.insert(0, '/tmp/fz/work')
import pvpfuzz
from pvpfuzz import Stack
from difffuzz import par, RUBY, RUST, RUBY2
args = [a for a in sys.argv[1:] if not a.startswith('--')]
opt = dict(a[2:].split('=') for a in sys.argv[1:] if a.startswith('--'))
path, first = args[0], 'fz%04d' % int(args[1])
frm = int(opt.get('from', 0))
rec = next(json.loads(l) for l in open(path) if json.loads(l)['pair'][0] == first)
a, b = rec['pair']
st = [Stack(RUBY, a, b), Stack(RUST, a, b), Stack(RUBY2, a, b)]
print('setup', par(*[lambda s=s: s.setup(int(opt.get('rule', 1))) for s in st]))
for i, c in enumerate(rec['cmds']):
    n0 = [[len(x.stream) for x in s.s] for s in st]
    if c[0] == 'W':
        continue
    if c[0] == 'X':
        if c[1] == 'drop':
            par(*[lambda s=s: s.drop(c[2][0]) for s in st])
        else:
            par(*[lambda s=s: s.relogin(c[2][0]) for s in st])
    else:
        par(*[lambda s=s: s.send(c[0], c[1], c[2], c[3] if len(c) > 3 else None) for s in st])
    sl = [[s.s[k].stream[n0[j][k]:] for k in (0, 1)] for j, s in enumerate(st)]
    same = sl[0] == sl[1]
    if i >= frm or not same:
        print('%3d %s %s' % (i, 'SAME' if same else ('DIFF' if sl[0] == sl[2] else 'nd'), c))
        if not same or i >= frm:
            for k in (0, 1):
                for nm, j in (('R', 0), ('S', 1), ('R2', 2)):
                    for m in sl[j][k]:
                        print('   %d %-2s %s' % (k, nm, json.dumps(m, ensure_ascii=False)[:170]))
par(*[lambda s=s: s.collect(quiet=2.0) for s in st])
[s.close() for s in st]
