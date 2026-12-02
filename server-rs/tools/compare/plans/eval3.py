import json,glob,sys
def ev(f):
    p=json.load(open(f)); t=0; d={'foelate':0,'t2':False,'disc':[],'ko':[],'fin':None,'own':[], 'feat2':False}
    last=None
    cmds=p['commands']; d['last']=(cmds[-1]['turn'],cmds[-1]['opcode']) if cmds else None
    seq=[]  # merge order approximations not available; use replies only
    for r in p['replies']:
        o=r['opcode']; f_=r['fields']
        if o==43: t=f_[0]; ex=0
        if o==56:
            ex+=1
            if t==2 and f_==[True,'','4,5,0,3,5,3,5,2,4,3'] and ex==2: d['t2']=True
            lastd=(t,ex,f_[0])
        if o==110 and f_==[False,491] and t==2: d['feat2']=True
        if o==85 and f_[0]: h=r.get('hand',[]); d['disc'].append((t,f_[1],h.index(f_[1]) if f_[1] in h else -1,len(h)))
        if o==72: d['ko'].append((t,ex,lastd[2],f_[0],f_[1],f_[2]))
        if o==73 and f_[0]: d['own'].append((t,f_[1:]))
        if o==73 and not f_[0] and t>15: d['foelate']+=1
        if o==41: d['fin']=(t,f_[0])
    return d
if __name__=='__main__':
    for f in sorted(glob.glob('/tmp/accept/trial/t*.json'), key=lambda x:int(x.split('/t')[-1][:-5])):
        d=ev(f); print(f.split('/')[-1], 'T2' if d['t2'] and d['feat2'] else ('t2' if d['t2'] else '--'), d['disc'], d['ko'], d['fin'], d['last'], 'owndmg',len(d['own']))
