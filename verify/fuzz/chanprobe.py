import sys; sys.path.insert(0,'/tmp/fz/work')
from fuzzlib import auth_login, service_login, decode_reply
H='127.0.0.1'
for base in (16000,17000):
    uid,key,ac,_=auth_login(H,base,'fz0132','pwfz0132')
    c,l,ok=service_login(H,base,'data',uid,key)
    c.send_named('cs_request_channel_list_info')
    for m in c.collect(quiet=1,maxwait=4): print(base, decode_reply('data',m[0],m[1]))
