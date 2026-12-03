import sys,time
sys.path.insert(0,'/tmp/fz/work')
from fuzzlib import *
from difffuzz import norm_fields
user=sys.argv[1]; d=float(sys.argv[2]); svc=sys.argv[3] if len(sys.argv)>3 else 'match'
for base in (13000,14000):
    uid,key,ac,_=auth_login('127.0.0.1',base,user,'pw'+user)
    c,slog,ok=service_login('127.0.0.1',base,svc,uid,key)
    time.sleep(d)
    t=time.time()
    c.send_named('cs_create_room','x',0,-1,0,0)
    m,ok=c.barrier()
    print(base,d,[decode_reply(svc,x[0],x[1])[0] for x in m], '%.2f'%(time.time()-t))
    c.close(); ac.close()
