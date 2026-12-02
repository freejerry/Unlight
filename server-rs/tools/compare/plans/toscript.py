# toscript.py PLAN.json OUT.json [last_turn]: the recorded commands as a raw duel script.
import json,sys
p=json.load(open(sys.argv[1])); last=int(sys.argv[3]) if len(sys.argv)>3 else 99
names={23:'cs_set_direction',24:'cs_move_card_add',25:'cs_move_card_remove',26:'cs_init_done',28:'cs_attack_card_add',29:'cs_attack_card_remove',30:'cs_deffence_card_add',31:'cs_deffence_card_remove',32:'cs_card_rotate',33:'cs_attack_done',34:'cs_deffence_done'}
def spec(c):
    f=c['fields']
    if f==[';']: return c['name']+'=;'
    return c['name']+'='+','.join(str(x).lower() if isinstance(x,bool) else str(x) for x in f)
out={}; buf=[]
for c in p['commands']:
    t=c['turn']
    if t<1 or t>last: continue
    buf.append(spec(c)); e=out.setdefault(str(t),{})
    if c['opcode']==26: e['raw']=buf; buf=[]
    elif c['opcode']==33: e['raw_attack']=buf; buf=[]
    elif c['opcode']==34: e['raw_defense']=buf; buf=[]
json.dump(out,open(sys.argv[2],'w'))
print({t:{k:len(v) for k,v in e.items()} for t,e in out.items()})
