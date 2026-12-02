import sys,time,json,collections
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18
a,b=int(sys.argv[1]),int(sys.argv[2]); cands=[]
for lo in range(a,b,10000):
    rs=simlib.sims([{"id":i,"policy":scr18.pol(i),"exit_turn":6} for i in range(lo,min(b,lo+10000))])
    for r in rs:
        f=simlib.facts(r); T=r['turns'].get('6')
        if not T or f['ko'] or f['fin'] or f['mf'] or len(r['decks'])<2: continue
        d=r['decks'][1]; w=d[-9:]; k=T['mvk']
        if 24 in w and 52 in w and w.index(24)<w.index(52) and len(w)-1-w.index(52)>=3 and (52 not in k or (24 in k and k.index(24)<k.index(52))):
            cands.append((r['id'],int(T['hp'][0][2:-1]),T['foe_hp'][0],f['sh'],T['stock'],w,k))
    print(lo,len(cands),flush=True)
cands.sort(key=lambda c:-c[1]); json.dump(cands,open('/tmp/accept/trial/cands20.json','w'))
print(len(cands))
