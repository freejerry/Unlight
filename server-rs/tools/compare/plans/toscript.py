# toscript.py PLAN.json OUT.json [last_turn]: the recorded commands as a raw duel script (an array when the plan holds several duels).
import json,sys
p=json.load(open(sys.argv[1])); last=int(sys.argv[3]) if len(sys.argv)>3 else 99
def spec(c):
    f=c['fields']
    if f==[';']: return c['name']+'=;'
    return c['name']+'='+','.join(str(x).lower() if isinstance(x,bool) else str(x) for x in f)
duels=[]; out=None; buf=[]
for c in p['commands']:
    if c['opcode']==22: out={}; duels.append(out); buf=[]; continue
    t=c['turn']
    if out is None or t<1 or t>last: continue
    buf.append(spec(c)); e=out.setdefault(str(t),{})
    if c['opcode']==26: e['raw']=buf; buf=[]
    elif c['opcode']==33: e['raw_attack']=buf; buf=[]
    elif c['opcode']==34: e['raw_defense']=buf; buf=[]
json.dump(duels[0] if len(duels)==1 else duels,open(sys.argv[2],'w'))
print([len(d) for d in duels])
