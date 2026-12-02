# auto.py START.json K: staged search of the Q817 final (see README): freeze turns, try smart-policy seeds until the next condition holds.
import json,subprocess,sys,os,shutil
sys.path.insert(0,'/tmp/accept/trial'); import eval3
def inj(f):
    p=json.load(open(f)); seen=False
    for r in p['replies']:
        if r['opcode']==41: seen=True
        if seen and r['opcode']==20: return r['fields'][2:5]
def run(prefix,k,a,b,extra):
    subprocess.run(['python3','toscript.py',prefix,'prefix.json',str(k)],stdout=subprocess.DEVNULL)
    s=json.load(open('prefix.json')); s['keep']=KEEP if k<15 else [30,61]; json.dump(s,open('prefix.json','w'))
    for f in os.listdir('.'):
        if f.startswith('t') and f.endswith('.json') and f[1:-5].isdigit(): os.remove(f)
    env=dict(os.environ,TICK='2',PX='--duel-script /tmp/accept/trial/prefix.json '+extra,TSQL=TSQL)
    subprocess.run(['./trial.sh','6',str(a),str(b),'3'],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    return [(f'/tmp/accept/trial/t{i}.json') for i in range(a,b+1) if os.path.exists(f't{i}.json')]
TSQL="update quests set quest_land_id_0_1=20133 where id=817; update avatar_quest_inventories set hp0=%s;" % os.environ.get('HP0','0')
KEEP=json.loads(os.environ.get('KEEP','[30,61,62]'))
def c10(d): return len(d['disc'])>0 and d['disc'][0][:3]==(10,62,5) and 6<=d['disc'][0][3]<=9 and not [k for k in d['ko'] if k[0]<=10]
def c15(d): return c10(d) and d['ko'][:1] and d['ko'][0][0]==15 and d['ko'][0][2] is True and d['ko'][0][3:]==(False,1,1109)
def c16(d): return c15(d) and len(d['disc'])>1 and d['disc'][1][:2]==(16,30)
def c17(d): return c16(d) and len(d['disc'])>2 and d['disc'][2][:2]==(17,61)
def cend(d): return c17(d) and d['foelate']==0 and d['fin']==(18,0) and d['last']==(18,34) and len(d['ko'])==1
stages=[(10,c10,'--attack-pct 30 --stay-pct 50'),(15,c15,'--attack-pct 60 --stay-pct 40'),(16,c16,'--attack-pct 0 --stay-pct 40 --dump-pct 40'),(17,c17,'--attack-pct 0 --stay-pct 40 --dump-pct 40'),(18,cend,'--attack-pct 0 --stay-pct 50 --dump-pct 50')]
cur=sys.argv[1]; k=int(sys.argv[2]); si=int(sys.argv[3]) if len(sys.argv)>3 else 0
seed=1
while si<len(stages):
    turn,cond,extra=stages[si]; hit=None
    for rnd in range(12):
        fs=run(cur,k,seed,seed+15,extra); seed+=16
        for f in fs:
            d=eval3.ev(f)
            ok=cond(d) and (cond is not cend or inj(f)==[0,0,0])
            # jump ahead when later conditions already hold
            if ok:
                best=si
                while best+1<len(stages) and stages[best+1][1](d): best+=1
                if hit is None or best>hit[1]: hit=(f,best,d)
        if hit: break
    if not hit: print('stage',turn,'no hit from',cur,k,flush=True); sys.exit(1)
    f,best,d=hit; dst=f'/tmp/accept/trial/keep/auto-{stages[best][0]}.json'; shutil.copy(f,dst)
    print('stage',stages[best][0],'hit',d['disc'],d['ko'],d['fin'],d['last'],'inj',inj(dst),flush=True)
    cur=dst; k=stages[best][0]; si=best+1
print('DONE',cur)
