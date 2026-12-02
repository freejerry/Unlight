# build_q817.py RECORD.json OUT.json: split a four-duel Q817 record (planrec.sh with --after-duel) into the plan check_source_battle reads.
import json,sys
p=json.load(open(sys.argv[1]))
slots=[1,5,6,10]; lands=[3701,3703,3701,20133]
battles=[]; cur=None
for r in p['replies']:
    if r['opcode']==40: cur={'replies':[],'commands':[]}; battles.append(cur)
    if cur is not None: cur['replies'].append(r)
k=-1
for c in p['commands']:
    if c['opcode']==22: k+=1
    if c['fields']==[';']: c=dict(c,fields=['',''])
    battles[k]['commands'].append(c)
dmg=[0,0,0]
for b,s,l in zip(battles,slots,lands):
    b.update(slot=s,landId=l,playerDamage=list(dmg))
    t=0
    for r in b['replies']:
        if r['opcode']==43: t=r['fields'][0]
        r['turn']=t
        if r['opcode']==20: dmg=r['fields'][2:5]
        if r['opcode']==41: b['result']=r['fields'][0]; b['turn']=t
plan={'quest':817,'map':30,'reachedFinal':True,'seed':6,'decks':{'player':[30,10,40],'opponents':[[1109],[1111],[1109],[1109,1109,20007]]},'battles':battles}
json.dump(plan,open(sys.argv[2],'w'))
print([(b['slot'],b['playerDamage'],b.get('result'),b.get('turn'),len(b['commands']),len(b['replies'])) for b in battles])
