import json,subprocess
from multiprocessing import Pool
SIM=['/home/user/Unlight/server-rs/target/release/quest-sim','/tmp/accept/plans/pr-snap.db','/tmp/accept/trial/duel18.json','0']
def _run(jobs):
    out=subprocess.run(SIM,input=''.join(json.dumps(j)+'\n' for j in jobs),capture_output=True,text=True)
    return [json.loads(l) for l in out.stdout.strip().split('\n') if l.startswith('{')]
KEEP=['sc_duel_start_turn_phase','sc_deck_init_event','sc_entrant_chara_change_action','sc_duel_determine_move_phase','sc_one_to_one_duel_finish','sc_entrant_use_feat_event','sc_duel_move_card_drop_phase_finish','sc_duel_attack_card_drop_phase_finish','sc_entrant_battle_card_add_action']
def sims(jobs,procs=4,brief=True):
    if brief:
        for j in jobs: j.setdefault('keep',KEEP)
    if len(jobs)<8: return _run(jobs)
    n=min(500,(len(jobs)+procs-1)//procs)
    with Pool(procs) as p: parts=p.map(_run,[jobs[i:i+n] for i in range(0,len(jobs),n)])
    return [r for part in parts for r in part]
def script(rec,last):
    "the commands of a result as a script of turns 1..last"
    out={}; buf=[]
    for c in rec['commands']:
        t=c['turn']
        if c['name']=='cs_start_ok' or t<1 or t>last: continue
        f=c['fields']; buf.append(c['name']+'='+(';' if f==[';'] else ','.join(str(x).lower() if isinstance(x,bool) else str(x) for x in f)))
        e=out.setdefault(str(t),{})
        if c['name']=='cs_init_done': e['raw']=buf; buf=[]
        elif c['name']=='cs_attack_done': e['raw_attack']=buf; buf=[]
        elif c['name']=='cs_deffence_done': e['raw_defense']=buf; buf=[]
    return out
def facts(r):
    d={'sh':[],'ko':[],'mv':{},'fin':None,'mf':[],'atk':{},'def':{}}; t=0; inm=False
    for q in r['replies']:
        n=q['name'];x=q['fields']
        if n=='sc_duel_start_turn_phase': t=x[0]
        elif n=='sc_deck_init_event': d['sh'].append((t,x[0]))
        elif n=='sc_entrant_chara_change_action' and x[0]: d['ko'].append((t,x[1],x[2]))
        elif n=='sc_duel_move_card_drop_phase_finish': inm=True
        elif n=='sc_duel_attack_card_drop_phase_finish': d['atk'].setdefault(t,x)
        elif n=='sc_entrant_battle_card_add_action' and x[0]: d['def'].setdefault(t,[]).append(x[2])
        elif n=='sc_entrant_use_feat_event' and inm and x[0]: d['mf'].append(t)
        elif n=='sc_duel_determine_move_phase': d['mv'][t]=x; inm=False
        elif n=='sc_one_to_one_duel_finish': d['fin']=(t,x[0])
    return d
