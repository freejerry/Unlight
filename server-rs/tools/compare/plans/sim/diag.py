import sys,json,collections,random,itertools
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18
from st2 import full
T11={"raw":["cs_set_direction=0","cs_init_done=;"]}
cid=2118
base=simlib.sims([{"id":cid,"policy":scr18.pol(cid),"exit_turn":6}],brief=False)[0]
pre=simlib.script(base,5)
def pol(i):
    r=random.Random(i*7+1)
    return {"seed":i*7+1,"stay":r.choice([100,100,80]),"defense":r.choice([100,90,70,40]),"skip":r.choice([5,20,40,60]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,5,12,25]),"attack":0}
rs=simlib.sims([{"id":i,"script":pre,"policy":pol(i),"stop_turn":11} for i in range(3000)])
c=collections.Counter()
ex=None
for r in rs:
    f=simlib.facts(r); T=r['turns'].get('11')
    if not T: continue
    s11=[x[1] for x in f['sh'] if x[0]==11]
    na=sum(1 for h in T['me'] if h[0]<=60); ne=len(T['me'])-na
    c[(T['stock'],T['used'],s11[0] if s11 else None,na,ne,len(T['foe']))]+=1
    if T['stock']==3 and ex is None: ex=(T,f['sh'])
for k,v in c.most_common(25): print(k,v)
print('stock3 keys',[(k,v) for k,v in c.items() if k[0]==3][:20])
print(ex)
