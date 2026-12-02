import sys,time,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr21
FACE={}
import sqlite3
for i,ut,uv,bt,bv in sqlite3.connect('/tmp/accept/plans/pr-snap.db').execute('select id,u_type,u_value,b_type,b_value from action_cards where id<=60'): FACE[i]=((ut,uv),(bt,bv))
has=lambda c,t: any(f[0]==t for f in FACE[c])
PURE={c for c in FACE if not has(c,1) and not has(c,2)}
NA={c for c in FACE if not has(c,2)}
def ai_move(F,mvk):
    "cards the foe plays going backward with no sword or arrow in hand"
    ret=0; val={}
    for c in F:
        if ret>3: break
        for (t,v) in (FACE[c][1],FACE[c][0]):
            if t==4: ret+=v; val[c]=12-ret
    order=[c for c in mvk if c in val]+[c for c in F if c in val and c not in mvk]
    return [c for c in order if val[c]>=9]
def feasible(d,mvk):
    if not set(d[-3:])<=NA: return None
    for k in range(1,6):
        drawn=d[-3-k:-3]
        if not set(drawn)<=PURE: continue
        if k==5:
            if ai_move(drawn,mvk)==[24,52]: return (k,0,drawn)
            continue
        for p in range(0,4):
            ch=d[-3-k-p-4:-3-k-p]
            K=[c for c in ch if c in PURE]; R=[c for c in ch if c not in PURE]
            if len(K)+k!=5: continue
            if not (all(has(c,1) for c in R) or all(has(c,2) for c in R)): continue
            F=K+drawn
            if ai_move(F,mvk)==[24,52]: return (k,p,F)
    return None
if __name__=='__main__':
    a,b=int(sys.argv[1]),int(sys.argv[2]); cands=[]; alive=0
    for lo in range(a,b,10000):
        rs=simlib.sims([{"id":i,"policy":scr21.pol(i),"exit_turn":7} for i in range(lo,min(b,lo+10000))])
        for r in rs:
            f=simlib.facts(r); T=r['turns'].get('7') or r['turns'].get('6')
            if not T or f['ko'] or f['fin'] or len(r['decks'])<2: continue
            alive+=1; d=r['decks'][1]
            g=feasible(d,T['mvk'])
            if g: cands.append((r['id'],int(T['hp'][0][2:-1]),T['foe_hp'][0],f['sh'],T['stock'],d[-14:],T['mvk'],g)); print('CAND',cands[-1],flush=True)
        print(lo,alive,len(cands),flush=True)
        json.dump(cands,open(f'/tmp/accept/trial/cands22-{a}.json','w'))
