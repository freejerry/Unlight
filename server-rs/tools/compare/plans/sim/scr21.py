import sys,time,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib
NA=set(list(range(1,6))+[11,13,15]+list(range(21,27))+[28]+list(range(30,36))+[41,43,45]+list(range(51,55))+list(range(56,60)))
NAP=NA-{21,22,23,25,51,53,54}
def pol(i):
    r=random.Random(i)
    return {"seed":i,"stay":r.choice([100,80,60,30]),"defense":r.choice([100,90,70,50,20]),"skip":r.choice([5,15,30,45,70]),"dump_event":r.choice([0,20,50,80]),"dump":r.choice([0,0,5,12,25]),"attack":r.choice([0,30,60,100]),"attack_skip":r.choice([10,30,60])}
def ok(d,k):
    if not set(d[-3:])<=NA: return 0
    if 52 in k and not (24 in k and k.index(24)<k.index(52)): return 0
    w=d[-8:-3]
    if not (24 in w and 52 in w and w.index(24)<w.index(52)):
        v=d[-12:-3]
        return 3 if (24 in v and 52 in v and v.index(24)<v.index(52)) else 0
    rest=[c for c in w if c not in (24,52)]
    return 2 if set(rest)<=NAP else 1
if __name__=='__main__':
    a,b=int(sys.argv[1]),int(sys.argv[2]); cands=[]; ds=set(); alive=0
    for lo in range(a,b,10000):
        rs=simlib.sims([{"id":i,"policy":pol(i),"exit_turn":7} for i in range(lo,min(b,lo+10000))])
        for r in rs:
            f=simlib.facts(r); T=r['turns'].get('7') or r['turns'].get('6')
            if not T or f['ko'] or f['fin'] or len(r['decks'])<2: continue
            alive+=1; d=r['decks'][1]; ds.add(tuple(d[-12:]))
            g=ok(d,T['mvk'])
            if g: cands.append((r['id'],int(T['hp'][0][2:-1]),T['foe_hp'][0],f['sh'],T['stock'],d[-13:],T['mvk'],g))
        print(lo,alive,len(ds),len(cands),sum(1 for c in cands if c[7]==2),flush=True)
        json.dump(cands,open(f'/tmp/accept/trial/cands21-{a}.json','w'))
