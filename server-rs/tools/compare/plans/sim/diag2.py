import sys,json,collections,random,itertools
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18
T11={"raw":["cs_set_direction=0","cs_init_done=;"]}
cid=2118
base=simlib.sims([{"id":cid,"policy":scr18.pol(cid),"exit_turn":6}],brief=False)[0]
pre=simlib.script(base,5)
def pol(i):
    r=random.Random(i*7+1)
    return {"seed":i*7+1,"stay":r.choice([100,100,80]),"defense":r.choice([100,90,70,40]),"skip":r.choice([5,20,40,60]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,5,12,25]),"attack":0}
rs=simlib.sims([{"id":i,"script":pre,"policy":pol(i),"exit_turn":10} for i in range(300)])
shown=0
for r in rs:
    T=r['turns'].get('10'); f=simlib.facts(r)
    if not T or f['ko'] or T['cur']!=0 or not (9<=T['stock']<=15): continue
    hand=[h[0] for h in T['me']]
    print('STATE stock',T['stock'],'used',T['used'],'hp',T['hp'],'me',hand,'foe',len(T['foe']))
    jobs=[]
    subs=[[]]+[[h] for h in hand]+[hand[:2],hand[:3],hand]
    for j,sub in enumerate(subs):
        s=dict(simlib.script(r,9)); s['10']={'dir':0,'dump':sub}; s['11']=T11; jobs.append({"id":j,"script":s,"stop_turn":11})
    for q in simlib.sims(jobs):
        T2=q['turns'].get('11'); f2=simlib.facts(q)
        if not T2: print('  ',subs[q['id']],'no T11',f2['fin']); continue
        print('  dump',subs[q['id']],'stock',T2['stock'],'used',T2['used'],'me',[h[0] for h in T2['me']],'foe',len(T2['foe']),'ko',f2['ko'],'sh',f2['sh'][1:],'mv10',(f2['mv'].get(10) or [])[:8])
    shown+=1
    if shown>=2: break
