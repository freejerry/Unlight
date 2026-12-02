# build_q20018.py RECORD.json SIM.json OUT.json: the seeded Q20018 record (planrec.sh) as the plan of
# q20018-foe-chance-reshuffle. SIM.json is the quest-sim result of the same script (hands and deck ids,
# which the wire does not show; Ruby and Rust agree reply for reply).
import json,sys
p=json.load(open(sys.argv[1])); q=json.load(open(sys.argv[2]))
u=lambda v: v%2**32 if isinstance(v,int) and not isinstance(v,bool) else v
rec=[(r['opcode'],[u(x) for x in r['fields']]) for r in p['replies'] if r['opcode']!=3]  # 3 = keep-alive
sim=[(r['opcode'],[u(x) for x in r['fields']]) for r in q['replies']]
off=rec.index(sim[0]); assert rec[off:off+len(sim)]==sim, 'record and simulation differ'
T=q['turns']; T11=T['11']
hand=lambda rows:[{'id':i,'up':up,'event':i>60} for i,up in rows]
own=hand(T11['me']); foe=[i for i,_ in T11['foe']]
assert T11['stock']==3 and len(foe)==6 and 929 in foe
held=[c['id'] for c in own if not c['event']]+[i for i in foe if i!=929]
replies=[]; t=0; tick=0; cut=None
for r in p['replies']:
    r=dict(r); r.pop('name',None)
    if r['opcode']==43: t=r['fields'][0]
    if t==12: break
    if r['opcode'] in (43,46,47,51,53): tick+=1
    r['turn']=t; r['tick']=tick
    if r['opcode']==46 and str(t) in T:
        r['actionStock']=T[str(t)]['stock']
        r['duelSnapshot']=[{'hand':hand(T[str(t)]['me'])},{'handSize':len(T[str(t)]['foe'])}]
    if t==11 and r['opcode']==101:
        cut=len(replies); new=[]
        # Deck lists are in draw order: the last three of the previous deck were still in stock.
        ids=sorted(set(q['decks'][0])-set(held)-set(q['decks'][-2][-3:]))
        assert set(q['decks'][-1])<=set(ids)
        assert len(ids)==r['fields'][0]==38
        r['stockIds']=ids; r['actionStock']=38; r['duelSnapshot']=[{'hand':own},{'handSize':5}]
    if t==11 and cut is not None and len(replies)==cut+2:
        assert r['opcode']==102 and r['fields'][-1]==5
        r['actionStock']=36; r['duelSnapshot']=[{'hand':own},{'handSize':10}]
    replies.append(r)
commands=[dict(c,fields=['',''] if c['fields']==[';'] else c['fields']) for c in p['commands'] if (c['turn'] or 0)<12]
for c in commands: c.pop('name',None)
original=replies[cut]
plan={'quest':20018,'map':201,'seed':0,'exSeed':8,'questGrant':{'method':'srand(8); Avatar#get_ex_quest(201)'},
      'decks':{'player':[30,10,40],'opponents':[[20004]]},
      'reshuffles':[{'reply':original,'before':{'stock':0,'discardIds':original['stockIds']}}],
      'battles':[{'slot':1,'landId':20067,'stage':1,'enemy':10023,'hp':[[13,15,14],[10]],'playerDamage':[0,0,0],'commands':commands,'replies':replies}]}
json.dump(plan,open(sys.argv[3],'w'))
print(len(commands),len(replies),[ (x['opcode'],x['fields']) for x in replies[cut-1:cut+3]])
