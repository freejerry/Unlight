# build_q20855.py RECORD.json OUT.json: the first two turns of a seeded Q20855 record as the plan of q20855-passive-rows.
import json,sys
p=json.load(open(sys.argv[1]))
replies=[]; t=0; hp=9
for r in p['replies']:
    if r['opcode']==43:
        t=r['fields'][0]
        if t==3: break
    r['turn']=t
    if r['opcode']==73 and not r['fields'][0]: hp-=r['fields'][1]
    if r['opcode']==46: r['duelSnapshot']=[{'ids':[30]},{'ids':[40001],'hp':[hp]}]
    replies.append(r)
commands=[dict(c,fields=['','']) if c['fields']==[';'] else c for c in p['commands'] if (c['turn'] or 0)<3]
plan={'quest':20855,'map':300,'seed':2,'exSeed':123,'activeReversal':True,'questGrant':{'method':'srand(123); Avatar#get_ex_quest(300)','questStartAp':1},
      'decks':{'player':[30],'opponents':[[40001]]},
      'battles':[{'slot':1,'landId':20285,'stage':1,'enemy':10075,'commands':commands,'replies':replies}]}
json.dump(plan,open(sys.argv[2],'w'))
print(len(commands),len(replies),hp)
