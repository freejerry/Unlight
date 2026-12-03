"""Replay a recorded quest/raid duel (duelfuzz streams file) on two stacks and print per-step replies.

usage: replay_duel.py STREAMS.jsonl USER [RUBY_BASE RUST_BASE] [--from N] [--mode quest|raid]
Default bases: 16000 (ruby3) and 17000 (rust2). Stacks must be fresh from the same snapshot.
"""
import json, sys
sys.path.insert(0, '/tmp/fz/work')
import duelfuzz
from duelfuzz import Stack
from difffuzz import par

args = [a for a in sys.argv[1:] if not a.startswith('--')]
opt = dict(a[2:].split('=') for a in sys.argv[1:] if a.startswith('--'))
path, user = args[0], args[1]
rb, sb = (int(args[2]), int(args[3])) if len(args) > 3 else (16000, 17000)
frm = int(opt.get('from', 0))
duelfuzz.SVC = opt.get('mode', 'quest')
rec = next(json.loads(l) for l in open(path) if json.loads(l)['user'] == user)
st = [Stack(rb), Stack(sb)]
print('login', par(*[lambda s=s: s.login(user, 'pw' + user) for s in st]))
for i, (name, a) in enumerate(rec['cmds']):
    r = par(*[lambda s=s: s.send(name, a) for s in st])
    x, y = st[0].steps[-1], st[1].steps[-1]
    if i >= frm or x != y:
        print('%3d %s %s %s' % (i, 'SAME' if x == y else 'DIFF', name, a))
        if x != y or i >= frm:
            for m in x:
                print('      R', json.dumps(m, ensure_ascii=False)[:200])
            for m in y:
                print('      S', json.dumps(m, ensure_ascii=False)[:200])
print('total', len(st[0].stream), len(st[1].stream), 'equal' if st[0].stream == st[1].stream else 'DIFFER')
