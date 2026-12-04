"""featsN.db: skillsN.db where every plain action card (event_no 0) has value 9 on both faces and
face types spread by id (u = id%5+1, b = (id+2)%5+1: sword, arrow, defence, move, special), so any
hand holds most types and feat conditions are easy to meet. Both stacks use the same snapshot.
usage: mk_feat_db.py N"""
import shutil, sqlite3, sys
n = sys.argv[1]
out = '/tmp/fz/feats%s.db' % n
shutil.copy('/tmp/fz/skills%s.db' % n, out)
db = sqlite3.connect(out)
db.execute('update action_cards set u_type=id%5+1, b_type=(id+2)%5+1, u_value=9, b_value=9 where event_no=0')
db.commit()
print(out, db.execute('select count(*) from action_cards where event_no=0').fetchone()[0], 'cards')
