import random, subprocess, sqlite3, os, sys
seed=int(sys.argv[1]); n=int(sys.argv[2]); rnd=random.Random(seed)
db=sqlite3.connect('/tmp/accept/rw/app/server/data/game_dev2.db')
shops=db.execute("select shop_type, article_kind, article_id from shops").fetchall()
os.environ['Q']="select gems, sale_type, sale_limit_at is null from avatars where id=2; select avatar_item_id, state, count(*) from item_inventories where avatar_id=2 group by 1,2; select chara_card_id, count(*) from card_inventories where chara_card_deck_id=1619 group by 1; select card_id, kind, count(*) from chara_card_slot_inventories where chara_card_deck_id=1619 group by 1,2; select avatar_part_id, used, end_at is null, count(*) from part_inventories where avatar_id=2 group by 1,2,3;"
bad=0
for case in range(n):
    gems=rnd.choice([0, 50, 300, 1000, 20000, 200000])
    sale=rnd.choice(["sale_type=0, sale_limit_at=NULL", "sale_type=1, sale_limit_at=datetime('now','+1 hours')", "sale_type=3, sale_limit_at=datetime('now','+1 hours')", "sale_type=2, sale_limit_at=datetime('now','-1 hours')"])
    coins=" ".join(f"insert into card_inventories (chara_card_deck_id, chara_card_id, position, created_at, updated_at) values (1619, {c}, 0, datetime('now'), datetime('now'));" for c in [rnd.choice([10001,10002,10003,10004,10005,10006]) for _ in range(rnd.randint(0,8))])
    sql=f"update avatars set gems={gems}, {sale} where id=2; {coins}"
    sends=[]
    for _ in range(rnd.randint(1,4)):
        st,kind,aid=rnd.choice(shops) if rnd.random()<0.85 else (rnd.randint(0,9), rnd.randint(0,4), rnd.randint(0,99999))
        if rnd.random()<0.15: st=rnd.randint(0,9)
        amt=rnd.choice([1,1,1,2,5,0,-1,100])
        if kind==0: sends.append(f"cs_avatar_buy_item={st};{aid};{amt}")
        elif kind in (2,3): sends.append(f"cs_avatar_buy_slot_card={st};{rnd.choice([{2:2,3:0}[kind]]*3+[0,1,2])};{aid};{amt}")
        elif kind==4: sends.append(f"cs_avatar_buy_chara_card={st};{aid};{amt}")
        else: sends.append(f"cs_avatar_buy_part={st};{aid}")
        if rnd.random()<0.2: sends.append(f"cs_avatar_buy_part={st};{aid}")
        if rnd.random()<0.2: sends.append(f"cs_avatar_buy_chara_card={st};{aid};{amt}")
    out=subprocess.run(["/tmp/accept/nc/tm.sh", sql]+sends, capture_output=True, text=True).stdout
    ok="replies same" in out and "rows same" in out
    print(case, "OK" if ok else "DIFF", gems, sale[:11], sends, flush=True)
    if not ok: bad+=1; print(out[:2500], flush=True)
print("bad", bad)
