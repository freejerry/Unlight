"""feat_phase.py SRC OUT.json: from the original server source, the drop phase(s) whose card add re-checks each
feat_no (rule/event/chara_card_event.rb Check*FeatEvent hooks -> model/chara_card.rb check_*_feat -> FEAT_* index)."""
import re, sys, json
src, out = sys.argv[1], sys.argv[2]
cc = open(src + '/model/chara_card.rb', encoding='utf-8').read()
m = re.search(r'\n\s*(FEAT_SMASH,.*?)=\s*\((\d+)\.\.', cc, re.S)
names = [x.strip() for x in m.group(1).replace('\n', ' ').split(',') if x.strip()]
no = {n: i + int(m.group(2)) for i, n in enumerate(names)}
funcs = {}
for fm in re.finditer(r'\n\s*def (check_\w+)\s*(?:\(\))?\s*\n(.*?)\n\s*end\b', cc, re.S):
    feats = re.findall(r'check_feat\((FEAT_\w+)', fm.group(2))
    if feats:
        funcs[fm.group(1)] = feats
ev = open(src + '/rule/event/chara_card_event.rb', encoding='utf-8').read()
PH = {'move_card_add_action': 'move', 'attack_card_add_action': 'attack', 'deffence_card_add_action': 'defense'}
phase = {}
for cm in re.finditer(r'class Check\w*FeatEvent < EventRule(.*?)\n\s*end', ev, re.S):
    h = re.search(r':hook=>:(\w+)', cm.group(1)); f = re.search(r'func\s+:(\w+)', cm.group(1))
    if not h or not f or h.group(1) not in PH:
        continue
    for c in funcs.get(f.group(1), []):
        if c in no:
            phase.setdefault(no[c], set()).add(PH[h.group(1)])
json.dump({k: sorted(v) for k, v in phase.items()}, open(out, 'w'))
print(len(no), 'feat constants;', len(phase), 'feat_no with a phase')
