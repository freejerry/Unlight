import sys,json,collections,random
sys.path.insert(0,'/tmp/accept/trial'); import simlib,scr18,st2,st4
T11={"raw":["cs_set_direction=0","cs_init_done=;"]}
EV=lambda c: c>58
def key(r):
    f=simlib.facts(r); T=r['turns'].get('11')
    if not T or f['ko'][:1]!=[(10,1,10)]: return None
    return (len(T['foe']),T['stock'],T['used'],sum(1 for h in T['me'] if not EV(h[0])))
if __name__=='__main__':
    N=int(sys.argv[1]); M=int(sys.argv[2]); which=[int(x) for x in sys.argv[3:]]
    for cid in which:
        base=simlib.sims([{"id":cid,"policy":scr18.pol(cid),"exit_turn":6}],brief=False)[0]
        pre=simlib.script(base,5)
        rs=simlib.sims([{"id":i,"script":pre,"policy":st4.pol(i),"stop_turn":11} for i in range(N)])
        near=[r for r in rs if (k:=key(r)) and k[0]==6 and abs(k[1]-3)+abs(k[2]-38)<=3]
        print(cid,'near',len(near),flush=True)
        jobs=[];meta=[]
        for r in near:
            for last in (8,9):
                s=simlib.script(r,last); s['11']=T11
                for i in range(M):
                    jobs.append({"id":len(jobs),"script":s,"policy":st4.pol(100000+i*13+last),"stop_turn":11}); meta.append((r['id'],last,i))
        out=simlib.sims(jobs); c=collections.Counter()
        for q in out:
            k=key(q)
            if not k: continue
            c[k]+=1
            if k==(6,3,38,4):
                fl=st2.full(q); c['m' if fl[3] else 'nom']+=1; print('  T',meta[q['id']],(simlib.facts(q)['mv'].get(11) or [])[:8],sorted(h[0] for h in q['turns']['11']['foe']),sorted(h[0] for h in q['turns']['11']['me']),'\n     sh',simlib.facts(q)['sh'],'11m',[h[0] for h in q['turns'].get('11m',{}).get('foe',[])],'decktail',[d[-8:] for d in q['decks']],flush=True)
                if fl[3]:
                    json.dump({'cand':cid,'meta':meta[q['id']],'job':jobs[q['id']]},open(f'/tmp/accept/trial/hit-{cid}-{q["id"]}.json','w')); print('HIT',cid,meta[q['id']],flush=True)
        print(cid,'target',c[(6,3,38,4)],'m',c['m'],'near',[(k,v) for k,v in c.most_common(8)],flush=True)
