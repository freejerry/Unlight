import sys,time
sys.path.insert(0,'/tmp/fz/work')
from fuzzlib import *
user=sys.argv[1]; svc=sys.argv[2]; cmds=sys.argv[3:]
for base in (13000,14000):
    uid,key,ac,_=auth_login('127.0.0.1',base,user,'pw'+user)
    c,slog,ok=service_login('127.0.0.1',base,svc,uid,key)
    t0=time.time()
    for cm in cmds:
        p=cm.split(); name=p[0]; args=[]
        for a in p[1:]:
            args.append(a[2:] if a.startswith('s:') else int(a))
        c.send_named(name,*args)
        fr=c.collect(quiet=1.5,maxwait=4)
        print(base,name,[(decode_reply(svc,x[0],x[1])[0], round(time.time()-t0,2)) for x in fr])
    c.close(); ac.close()
