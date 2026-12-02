import os,sys,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18,st2,st4
T11={"raw":["cs_set_direction=0","cs_init_done=;"],"raw_defense":["cs_deffence_card_add=460,0,true","cs_deffence_done=;"],"raw_attack":["cs_attack_done=;"]}
PURE={15,21,22,23,24,25,30,45,51,52,53,54,57,58,59}
SHAPE=int(os.environ.get('SHAPE','0'))
MV={**{c:1 for c in list(range(6,11))+list(range(21,26))+list(range(36,41))+list(range(51,55))},15:2,45:2,30:2,58:6}
def score(r):
    f=simlib.facts(r); T=r['turns'].get('11')
    if not T: return 999,None
    s=0
    if f['ko'][:1]!=[(10,1,10)]: s+=60
    foe=[h[0] for h in T['foe']]; me=[h[0] for h in T['me']]
    s+=10*abs(len(foe)-6)+4*abs(T['stock']-3)+4*abs(T['used']-38)
    s+=6*(24 not in foe)+6*(52 not in foe)
    if 460 not in me: s+=5
    a=f['atk'].get(11)
    if a is None: s+=8
    elif a[2]: s+=6+2*len(a[2].split(','))
    if f['def'].get(11)!=[460]: s+=3
    T10=r['turns'].get('10')
    if SHAPE and T10: s+=3*max(0,SHAPE-T10['stock'],T10['stock']-SHAPE-2)+2*(23 in foe)
    s+=2*sum(1 for c in foe if c not in PURE and c!=929)
    fl=st2.full(r)
    if not fl[3]: s+=4
    return s,(tuple(foe),T['stock'],T['used'],len(me),str((f['mv'].get(11) or [])[:8]),T['dist'],str((f['atk'].get(11) or ['','','?'])[2]))
if __name__=='__main__':
    cid=int(sys.argv[1]); G=int(sys.argv[2]); rnd=random.Random(cid)
    import scr21
    P21=os.environ.get('POL')=='21'
    base=simlib.sims([{"id":cid,"policy":(scr21.pol if P21 else scr18.pol)(cid),"exit_turn":7 if P21 else 6}],brief=False)[0]
    FZ=simlib.facts(base)['sh'][0][0] if P21 else 5
    pre=simlib.script(base,FZ); print('freeze',FZ,flush=True)
    pop=[]  # (score,key,script10)
    def run(jobs):
        out=simlib.sims(jobs); res=[]
        for q in out:
            s,k=score(q)
            if k is None: continue
            res.append((s,k,simlib.script(q,10)))
            if s==0:
                json.dump({'cand':cid,'script':simlib.script(q,10)},open(f'/tmp/accept/trial/hit-{cid}-{rnd.randrange(10**6)}.json','w')); print('HIT',k,flush=True)
        return res
    pop=[tuple(x) if not isinstance(x[1],list) else (x[0],tuple(map(lambda v: tuple(v) if isinstance(v,list) else v,x[1])),x[2]) for x in json.load(open(f'/tmp/accept/trial/top-{cid}.json'))] if os.environ.get('RESUME') else run([{"id":i,"script":pre,"policy":st4.pol(i),"exit_turn":12} for i in range(3000)])
    n=0
    for g in range(G):
        pop.sort(key=lambda x:x[0]); seen=set(); top=[]
        for p in pop:
            if p[1] in seen: continue
            seen.add(p[1]); top.append(p)
            if len(top)>=16: break
        print(g,[(p[0],p[1]) for p in top[:4]],flush=True)
        if top[0][0]==0: break
        jobs=[]
        json.dump(top,open(f'/tmp/accept/trial/top-{cid}.json','w'))
        deep=top[0][0]<=8 and not os.environ.get('NODEEP')
        for p in (top[:8] if deep else top):
            for last in range(FZ,10):
                s={t:v for t,v in p[2].items() if int(t)<=last}; s['11']=T11
                for i in range({5:20,6:30,7:60,8:150,9:300}.get(last,20) if deep else 30):
                    n+=1; jobs.append({"id":len(jobs),"script":s,"policy":st4.pol(int(os.environ.get('BASE','500000'))+n),"exit_turn":12})
        pop=top+run(jobs)
