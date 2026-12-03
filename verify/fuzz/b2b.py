import sys,time
sys.path.insert(0,'/tmp/fz/work')
from fuzzlib import *
user=sys.argv[1]
import os
for base in [int(x) for x in os.environ.get("FZ_BASES", "13000,14000").split(",")[:2]]:
    uid,key,ac,_=auth_login('127.0.0.1',base,user,'pw'+user)
    c,slog,ok=service_login('127.0.0.1',base,'match',uid,key)
    t0=time.time()
    c.send_named('cs_create_room','x',0,-1,0,0); c.send(c.ka_id)
    fr=c.collect(quiet=3,maxwait=8)
    print(base,[(decode_reply('match',x[0],x[1])[0], round(time.time()-t0,2)) for x in fr])
    c.close(); ac.close()
