import json,glob,sys
for f in sorted(glob.glob('/tmp/accept/trial/t*.json'), key=lambda x:int(x.split('/t')[-1][:-5])):
    p=json.load(open(f)); t=0; ev=[]
    for r in p['replies']:
        if r['opcode']==43: t=r['fields'][0]
        if r['opcode']==72: ev.append(('sw',t,r['fields'][:3]))
        if r['opcode']==41: ev.append(('fin',t,r['fields'][:3]))
    print(f.split('/')[-1], t, ev)
