"""flashcmp.py DIR: compare a flashduel.py run on ruby and rust (DIR/ruby, DIR/rust; relay logs in /tmp/fz/runs).
Host streams (Python side) and the Flash guest's decoded streams per service, without sc_keep_alive.
Prints the first difference per stream and per-turn multiset differences for game."""
import sys, json, collections, subprocess
sys.path.insert(0, '/tmp/fz/work')
D = sys.argv[1]
def strip(s): return [json.dumps(m, ensure_ascii=False) for m in s if m[0] != 'sc_keep_alive']
def first(a, b):
    for i, (x, y) in enumerate(zip(a, b)):
        if x != y: return i, x[:300], y[:300]
    return (None, len(a), len(b)) if len(a) != len(b) else None
def turns(s):
    out, cur = [], []
    for m in s:
        if 'sc_duel_start_turn_phase' in m[:40] or 'start_turn' in m[:30]:
            out.append(collections.Counter(cur)); cur = []
        cur.append(m)
    out.append(collections.Counter(cur)); return out
h = {k: json.load(open(f'{D}/{k}/host.json')) for k in ('ruby', 'rust')}
for part in ('match', 'game'):
    a, b = strip(h['ruby'][part]), strip(h['rust'][part])
    print('host', part, len(a), len(b), 'first diff:', first(a, b))
    if part == 'game':
        ta, tb = turns(a), turns(b)
        for i, (x, y) in enumerate(zip(ta, tb)):
            if x != y: print('  turn', i, 'ruby-only', list((x - y).items())[:4], 'rust-only', list((y - x).items())[:4]); break
        print('  turns', len(ta), len(tb))
print('host cmds equal:', [c[1:] for c in h['ruby']['cmds']][:len(h['rust']['cmds'])] == [c[1:] for c in h['rust']['cmds']][:len(h['ruby']['cmds'])], len(h['ruby']['cmds']), len(h['rust']['cmds']))
fl = {}
for k, db in (('ruby', '/tmp/fz/ruby3/server/data/game_dev2.db'), ('rust', '/tmp/fz/rustdb2/game.db')):
    fl[k] = json.loads(subprocess.run(['python3', '/tmp/fz/work/flashdec.py', f'/tmp/fz/runs/relay-{k}.log', db, 'fz0141'],
                                      capture_output=True, text=True).stdout)
    json.dump(fl[k], open(f'{D}/{k}/flash-decoded.json', 'w'), ensure_ascii=False)
for svc in sorted({c['svc'] for c in fl['ruby']} | {c['svc'] for c in fl['rust']}):
    ca = [c for c in fl['ruby'] if c['svc'] == svc]; cb = [c for c in fl['rust'] if c['svc'] == svc]
    for i in range(max(len(ca), len(cb))):
        if i >= len(ca) or i >= len(cb): print('flash', svc, i, 'connection only on', 'rust' if i >= len(ca) else 'ruby'); continue
        a, b = strip(ca[i]['recv']), strip(cb[i]['recv'])
        sa = [x for x in ca[i]['sent'] if x != 'cs_keep_alive']; sb = [x for x in cb[i]['sent'] if x != 'cs_keep_alive']
        print('flash', svc, i, 'recv', len(a), len(b), 'valid', ca[i]['valid'], cb[i]['valid'], 'sent', len(sa), len(sb), 'first diff:', first(a, b))
        if sa != sb: print('   sent differs:', first(sa, sb))
        if svc == 'game':
            ta, tb = turns(a), turns(b)
            for j, (x, y) in enumerate(zip(ta, tb)):
                if x != y: print('   turn', j, 'ruby-only', list((x - y).items())[:4], 'rust-only', list((y - x).items())[:4]); break
