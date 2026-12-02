import sys,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18
EV=lambda c: c>58
def pol(i):
    r=random.Random(i*7+1)
    return {"seed":i*7+1,"stay":r.choice([100,100,80,50]),"defense":r.choice([100,90,70,40,0]),"skip":r.choice([5,20,40,60]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,5,12,25]),"attack":r.choice([0,0,30,70])}
if __name__=='__main__':
    cands=json.load(open('cands18.json')); N=int(sys.argv[1]); which=[int(x) for x in sys.argv[2:]] or [c[0] for c in cands[:6]]
    for cid in which:
        base=simlib.sims([{"id":cid,"policy":scr18.pol(cid),"exit_turn":6}],brief=False)[0]
        pre=simlib.script(base,5)
        rs=simlib.sims([{"id":i,"script":pre,"policy":pol(i),"stop_turn":11} for i in range(N)])
        c=collections.Counter(); fo=collections.Counter(); st=collections.Counter(); j=collections.Counter()
        for r in rs:
            f=simlib.facts(r); T=r['turns'].get('11')
            if not T or f['ko'][:1]!=[(10,1,10)]: continue
            c['k']+=1; fo[len(T['foe'])]+=1; st[T['stock']]+=1
            meA=sum(1 for h in T['me'] if not EV(h[0]))
            j[(len(T['foe']),T['stock'],T['used'],meA)]+=1
        print(cid,dict(c),'foe',sorted(fo.items()),'stock',sorted(st.items()))
        print('  f6:',sorted((k,v) for k,v in j.items() if k[0]<=6)[:40],flush=True)
