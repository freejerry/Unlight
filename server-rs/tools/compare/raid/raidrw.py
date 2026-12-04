import random, subprocess, sys, sqlite3
seed=int(sys.argv[1]); n=int(sys.argv[2]); rnd=random.Random(seed)
DBS=['/tmp/accept/cr/app/server/data/game_dev2.db','/tmp/accept/cx/app/server/data/game_dev2.db']
def sql_all(q):
    for d in DBS:
        c=sqlite3.connect(d, timeout=20); c.executescript(q); c.commit(); c.close()
setup="delete from avatars where id between 500 and 599; delete from players where id between 500 and 599;"
for i in range(60):
    setup+=f"insert into players (id, name, role, state, created_at, updated_at) values ({500+i}, 'fk{i}', 0, 0, datetime('now'), datetime('now')); insert into avatars (id, name, player_id, server_type, created_at, updated_at) values ({500+i}, 'fake{i}', {500+i}, 0, datetime('now'), datetime('now'));"
sql_all(setup)
import datetime as _d
NOW=_d.datetime.utcnow().replace(microsecond=0)
T0=NOW.strftime('%Y-%m-%d %H:%M:%S'); T1=(NOW+_d.timedelta(hours=1)).strftime('%Y-%m-%d %H:%M:%S')
bad=0
for case in range(n):
    pid=900+seed*100+case
    data=rnd.choice([1001,6,14])
    k=rnd.randint(0,55)
    others=rnd.sample(range(500,560),k)
    found=rnd.choice([2]+others) if others and rnd.random()<0.6 else 2
    defeat=rnd.choice([2]+others) if others else 2
    q=f"delete from profound_inventories where profound_id={pid}; delete from profounds where id={pid}; delete from avatar_notices where avatar_id=2; insert into profounds (id, data_id, profound_hash, close_at, state, map_id, pos_idx, copy_type, set_defeat_reward, found_avatar_id, defeat_avatar_id, finish_at, server_type, created_at, updated_at) values ({pid}, {data}, 'h{pid}', '{T1}', 2, 0, 0, 0, {rnd.choice([1,1,0])}, {found}, {defeat}, '{T0}', 0, '{T0}', '{T0}');"
    for a in [2]+others:
        st=rnd.choice([3,3,3,3,7,5]) if a!=2 else rnd.choice([3,3,3,2])
        sc=rnd.choice([0,1,50,rnd.randint(1,5000),rnd.randint(1,5000)])
        dm=rnd.choice([sc, rnd.randint(0,9000)])
        q+=f"insert into profound_inventories (avatar_id, profound_id, deck_idx, damage_count, score, state, found, defeat, reward_state, btl_count, created_at, updated_at) values ({a}, {pid}, 1, {dm}, {sc}, {st}, {1 if a==found else 0}, {1 if a==defeat else 0}, {rnd.choice([0,0,0,1]) if a==2 else 0}, 1, '{T0}', '{T0}');"
    sql_all(q)
    out=subprocess.run(["bash","/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh",f"rw{case}","100","--proto raid_data","--send","cs_request_notice","--send","cs_check_profound_reward","--send","cs_request_notice"],capture_output=True,text=True,env={**__import__('os').environ,"DBN":"8"}).stdout
    ok=("reply differences 0" in out and "tables differing: 0" in out)
    print(case,"OK" if ok else "CHECK",data,k,out.strip().replace("\n"," | ")[:600],flush=True)
