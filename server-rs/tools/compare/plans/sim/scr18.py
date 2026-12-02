import sys,time,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib
BAD={21,22,23,25,51,53,54,30,58}
def pol(i):
    r=random.Random(i)
    return {"seed":i,"stay":r.choice([100,100,80,60]),"defense":r.choice([100,90,70,50]),"skip":r.choice([5,15,30,45]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,0,5,12]),"attack":r.choice([0,0,30,60]),"attack_skip":r.choice([30,60])}
if __name__=='__main__':
    a,b=int(sys.argv[1]),int(sys.argv[2])
    t=time.time(); rs=simlib.sims([{"id":i,"policy":pol(i),"exit_turn":6} for i in range(a,b)]); print(len(rs),round(time.time()-t,1))
    ds=collections.Counter(); cands=[]; alive=0
    for r in rs:
        f=simlib.facts(r); T=r['turns'].get('6')
        if not T or f['ko'] or f['fin'] or len(r['decks'])<2: continue
        alive+=1
        d=r['decks'][1]; ds[tuple(d)]+=1
        hp=int(T['hp'][0][2:-1]); fhp=T['foe_hp'][0]
        w=d[-7:]
        if 24 in w and 52 in w and w.index(24)<w.index(52) and not (set(w[w.index(24):])&BAD):
            cands.append((r['id'],hp,fhp,f['sh'],T['stock'],d[-8:]))
    print('alive',alive,'distinct',len(ds)); cands.sort(key=lambda c:-c[1]); print(len(cands)); print(cands[:30])
    json.dump(cands,open('/tmp/accept/trial/cands18.json','w'))
