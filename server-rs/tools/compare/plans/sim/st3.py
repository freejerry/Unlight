import sys,time,json,collections,random,itertools
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18
from st2 import full
T11={"raw":["cs_set_direction=0","cs_init_done=;"]}
if __name__=='__main__':
    cands=json.load(open('cands18.json')); N=int(sys.argv[1]); which=[int(x) for x in sys.argv[2:]] or [c[0] for c in cands[:8]]
    for cid in which:
        base=simlib.sims([{"id":cid,"policy":scr18.pol(cid),"exit_turn":6}],brief=False)[0]
        pre=simlib.script(base,5)
        def pol(i):
            r=random.Random(i*7+1)
            return {"seed":i*7+1,"stay":r.choice([100,100,80]),"defense":r.choice([100,90,70,40]),"skip":r.choice([5,20,40,60]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,5,12,25]),"attack":0}
        rs=simlib.sims([{"id":i,"script":pre,"policy":pol(i),"exit_turn":10} for i in range(N)])
        jobs=[]; seen=set(); meta={}
        for r in rs:
            T=r['turns'].get('10'); f=simlib.facts(r)
            if not T or f['ko'] or f['fin'] or T['cur']!=0: continue
            hp=int(T['hp'][0][2:-1])
            if not (7<=T['stock']<=17) or hp>6: continue
            sc=simlib.script(r,9); key=json.dumps(sc,sort_keys=True)
            if key in seen: continue
            seen.add(key)
            hand=[h[0] for h in T['me']]
            subs=[list(c) for k in range(len(hand)+1) for c in itertools.combinations(hand,k)]
            if len(subs)>128: subs=random.Random(1).sample(subs,128)
            for sub in subs:
                s=dict(sc); s['10']={'dir':0,'dump':sub}; s['11']=T11
                jid=len(jobs); jobs.append({"id":jid,"script":s,"stop_turn":11}); meta[jid]=(r['id'],sub)
        c=collections.Counter(); c['states']=len(seen); mvs=collections.Counter()
        for i in range(0,len(jobs),20000):
            for r in simlib.sims(jobs[i:i+20000]):
                k,a,b,m,h=full(r); c['n']+=1; c['k']+=k; c['ab']+=a and b; c['abk']+=a and b and k; c['km']+=k and m; c['abkm']+=a and b and k and m; c['abkmh']+=a and b and k and m and h
                if k and a and b: mvs[str((simlib.facts(r)['mv'].get(11) or [])[:8])]+=1
                if k and a and b and m and h:
                    json.dump(jobs[r['id']],open(f'keep18/full-{cid}-{r["id"]}.job','w'))
        print(cid,dict(c),mvs.most_common(8),flush=True)
