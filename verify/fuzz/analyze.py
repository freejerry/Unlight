"""Summarise step diffs of one or more runs. usage: analyze.py RUN_DIR... [--all]"""
import json, sys, glob, collections

show_all = '--all' in sys.argv
dirs = [d for d in sys.argv[1:] if not d.startswith('--')]
groups = collections.defaultdict(list)
other = []
for d in dirs:
    for l in open(d + '/steps.jsonl'):
        r = json.loads(l)
        if r['kind'] != 'step':
            other.append((d, r)); continue
        if (r.get('nd') or r.get('nd_before')) and not show_all:
            continue
        sig = lambda msgs: tuple(m[0] for m in msgs)
        key = (r['service'], r['cmd'], r['frame'].split(':')[0], sig(r['ruby']), sig(r['rust']), r['ruby_closed'], r['rust_closed'], r['rust_ok'])
        groups[key].append((d, r))
for key, items in sorted(groups.items(), key=lambda kv: -len(kv[1])):
    d, r = items[0]
    print('== %d x %s.%s frame=%s ruby=%s rust=%s closed r/s=%s/%s rust_ok=%s' % (len(items), key[0], key[1], key[2], list(key[3]), list(key[4]), key[5], key[6], key[7]))
    print('   e.g. %s %s step %d args=%s' % (d.split('/')[-1], r['user'], r['step'], str(r['args'])[:120]))
    if key[3] == key[4]:
        for x, y in zip(r['ruby'], r['rust']):
            if x != y:
                print('   ruby', json.dumps(x, ensure_ascii=False)[:400])
                print('   rust', json.dumps(y, ensure_ascii=False)[:400])
                break
for d, r in other:
    print('OTHER', d.split('/')[-1], json.dumps(r, ensure_ascii=False)[:400])
