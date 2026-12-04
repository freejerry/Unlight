"""mk_cover_db.py OUT.db USED.txt: pvp.db where fz0100..fz0163 each lead their deck (position 0) with one
chara card chosen greedily to cover feat_no not yet seen (USED.txt: used_feat_id values seen so far, i.e.
feats.id). Any card kind is allowed (monster and reborn cards too). Positions 1-2 keep the next cards.
For 1vs1 (pvpfuzz --rule 0, FZ_FEAT_POS0=1) only the leading card fights."""
import shutil, sqlite3, sys
out, usedf = sys.argv[1], sys.argv[2]
exclude = {int(x) for f in sys.argv[3:] for x in open(f) if x.strip()}  # lead lists of parallel snapshots
shutil.copy('/tmp/fz/pvp.db', out)
db = sqlite3.connect(out)
fno = dict(db.execute('select id, feat_no from feats'))
covered = {fno.get(int(x)) for x in open(usedf) if x.strip()}
cardf = {}
for cid, no in db.execute('select fi.chara_card_id, f.feat_no from feat_inventories fi join feats f on f.id=fi.feat_id'):
    if cid not in exclude:
        cardf.setdefault(cid, set()).add(no)
chosen = []
while len(chosen) < 64 * 3:
    best = max(cardf, key=lambda c: (len(cardf[c] - covered), -c))
    gain = cardf[best] - covered
    if not gain:
        break
    chosen.append(best); covered |= gain; del cardf[best]
lead, rest = chosen[:64], chosen[64:]
print('cards', len(chosen), 'lead gain', sum(1 for _ in lead), 'uncovered left', len({n for s in cardf.values() for n in s} - covered))
j = -1
for i in range(100, 164):
    if i in (120, 121):  # fz0120 has no avatar (D9 account), so pair 120 never starts
        continue
    j += 1
    r = db.execute("select a.id,a.current_deck from avatars a join players p on p.id=a.player_id where p.name=?", ('fz%04d' % i,)).fetchone()
    if not r or j >= len(lead):
        continue
    aid, cd = r
    d = [x[0] for x in db.execute("select id from chara_card_decks where avatar_id=? order by id", (aid,))][cd]
    db.execute("delete from card_inventories where chara_card_deck_id=?", (d,))
    cs = [lead[j]]  # 1vs1 needs exactly one card (DUEL_CARDS_NUM)
    for k, c in enumerate(cs):
        db.execute("insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,?,0,'2026-12-01 00:00:00','2026-12-01 00:00:00')", (d, c, k))
import os
if os.environ.get('FZ_ACT') == 'me':  # every card move 1 / special 3 (E2+,M1+; M1*4; E3*2; E3+)
    db.execute('update action_cards set u_type=4, b_type=5, u_value=1, b_value=3 where event_no=0')
elif os.environ.get('FZ_ACT') == 'cyc1':  # faces (S,A),(A,D),(D,M),(M,E),(E,S), all value 1 (S1,A1,D1,M1,E1)
    db.execute('update action_cards set u_type=id%5+1, b_type=(id+1)%5+1, u_value=1, b_value=1 where event_no=0')
elif os.environ.get('FZ_ACT') == 'rich':  # faces (S,A),(A,D),(D,M),(M,E),(E,S): every type on two card kinds, values 1-3
    db.execute('update action_cards set u_type=id%5+1, b_type=(id+1)%5+1, u_value=(id/5)%3+1, b_value=(id/2)%3+1 where event_no=0')
elif os.environ.get('FZ_ACT') == 'ones':  # up faces all 1 (M1*4, A1*2, S1,A1,D1,M1,E1, three same-type cards)
    db.execute('update action_cards set u_type=id%5+1, b_type=(id*3+1)%5+1, u_value=1, b_value=id%3+1 where event_no=0')
elif os.environ.get('FZ_ACT') == 'small':  # values 1-3 / 1-4 for exact low-value conditions (M1*4, S1,S2,S3, E3*2)
    db.execute('update action_cards set u_type=id%5+1, b_type=(id*3+1)%5+1, u_value=(id/5)%3+1, b_value=(id/2)%4+1 where event_no=0')
else:
    db.execute('update action_cards set u_type=id%5+1, b_type=(id+2)%5+1, u_value=(id/5)%6+1, b_value=(id/3)%6+1 where event_no=0')  # values 1-6 so exact-value feat conditions can be met
if os.environ.get('FZ_HP'):  # longer duels: more turns for each leading card to meet its conditions
    db.execute('update chara_cards set hp=hp*?', (int(os.environ['FZ_HP']),))
db.commit()
open(out + '.lead', 'w').write('\n'.join(map(str, lead)))
