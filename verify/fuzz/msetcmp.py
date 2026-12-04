import sqlite3,sys,collections
d=sys.argv[1]; tabs=sys.argv[2:]
def ms(db,t):
    c=sqlite3.connect(db); cols=[r[1] for r in c.execute(f"pragma table_info({t})") if r[1] not in ('id','created_at','updated_at')]
    rows=c.execute(f"select {','.join(cols)} from {t}").fetchall()
    return collections.Counter(rows),cols
for t in tabs:
    a,cols=ms(d+'/ruby.db',t); b,_=ms(d+'/rust.db',t); a2,_=ms(d+'/ruby2.db',t)
    print(t,'ruby-rust',sum((a-b).values()),sum((b-a).values()),'ruby-ruby2',sum((a-a2).values()),sum((a2-a).values()))
    for r in list((a-b).elements())[:4]: print('  ruby only',dict(zip(cols,r)))
    for r in list((b-a).elements())[:4]: print('  rust only',dict(zip(cols,r)))
