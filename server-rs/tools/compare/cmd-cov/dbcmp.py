# dbcmp.py A.db B.db [BASE.db]: rows that differ between two databases (time columns left out).
# With BASE, only tables that changed from BASE on either side are listed.
import sqlite3,sys,re
import os
# DBCMP_TIME=1 keeps the time columns (both clocks pinned, ../clock).
TIME=re.compile(r"(^session_key|^port|^chat_port|^watch_port|^duel_port)$" if os.environ.get("DBCMP_TIME") else r"(_at|_time|_date|^time|^date|^session_key|^port|^chat_port|^watch_port|^duel_port)$")
def dump(p):
    c=sqlite3.connect(f'file:{p}?mode=ro',uri=True); out={}
    c.text_factory=lambda v: v.decode('utf-8','surrogateescape')  # raw bytes kept (invalid UTF-8 text)
    for (t,) in c.execute("select name from sqlite_master where type='table' and name not like 'sqlite_%'"):
        cols=[r[1] for r in c.execute(f'pragma table_info("{t}")')]
        keep=[x for x in cols if not TIME.search(x)]
        q=','.join(f'"{x}"' for x in keep)
        out[t]=(keep,sorted(c.execute(f'select {q} from "{t}"').fetchall(),key=repr))
    return out
a=dump(sys.argv[1]); b=dump(sys.argv[2]); base=dump(sys.argv[3]) if len(sys.argv)>3 else None
nd=0
for t in sorted(set(a)|set(b)):
    ra=a.get(t,([],[]))[1]; rb=b.get(t,([],[]))[1]
    if base is not None and t in base and ra==base[t][1] and rb==base[t][1]: continue
    if ra==rb:
        if base is not None: print(f'same   {t} ({len(ra)} rows, changed from base)')
        continue
    nd+=1; sa=set(ra); sb=set(rb)
    print(f'DIFF   {t} cols {a.get(t,b.get(t))[0]}')
    for r in sorted(sa-sb,key=repr)[:8]: print('  A only',r)
    for r in sorted(sb-sa,key=repr)[:8]: print('  B only',r)
print('tables differing:',nd)
