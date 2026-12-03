"""raid_low.db: raid.db with profound_logs that leave every boss character with 3 HP, so raid duels
reach boss defeat, defeat rewards and profound finish.  usage: mk_raid_low.py OUT.db [HP_LEFT=3]  (0 = every boss already defeated)"""
import shutil, sqlite3, sys
out = sys.argv[1]; LEFT = int(sys.argv[2]) if len(sys.argv) > 2 else 3
shutil.copy('/tmp/fz/raid.db', out)
db = sqlite3.connect(out)
T = '2026-12-02 00:00:00'
n = 0
for pid, did in db.execute('select id, data_id from profounds').fetchall():
    mon = db.execute('select core_monster_id from profound_datas where id=?', (did,)).fetchone()[0]
    cc = db.execute('select chara_card_id from cpu_card_datas where id=?', (mon,)).fetchone()[0]
    for no, cid in enumerate(cc.split('+')):
        r = db.execute('select hp from chara_cards where id=?', (int(cid),)).fetchone()
        if not r or r[0] <= LEFT:
            continue
        db.execute('insert into profound_logs(profound_id,avatar_id,avatar_name,chara_no,boss_name,damage,atk_charactor,created_at,updated_at) values(?,?,?,?,?,?,0,?,?)',
                   (pid, 1, 'fzlow', no, 'boss', r[0] - LEFT, T, T))
        n += 1
db.commit()
print(n, 'logs')
