"""mk_lowhp_db.py BASE.db OUT.db CARD HP0 [ACT]: copy a quest snapshot (qwin.db) and give every fz player with an
open quest the single card CARD in its current deck, with HP0 damage already taken (avatar_quest_inventories.hp0,
read at duel start like a quest continued after a lost battle). ACT=e3: every action card's lower face is E3 (the
upper face cycles S/A/D/M, values 1-6), so special-3 conditions are always available."""
import shutil, sqlite3, sys
base, out, card, hp0 = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
act = sys.argv[5] if len(sys.argv) > 5 else ''
shutil.copy(base, out)
db = sqlite3.connect(out)
users = [r[0] for r in db.execute("select distinct a.id from avatar_quest_inventories i join avatars a on a.id=i.avatar_id join players p on p.id=a.player_id where i.status=1 and p.name like 'fz%'")]
for aid in users:
    cd, = db.execute('select current_deck from avatars where id=?', (aid,)).fetchone()
    d = [x[0] for x in db.execute('select id from chara_card_decks where avatar_id=? order by id', (aid,))][cd]
    db.execute('delete from card_inventories where chara_card_deck_id=?', (d,))
    db.execute("insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,0,0,'2026-12-01 00:00:00','2026-12-01 00:00:00')", (d, card))
    db.execute('update avatar_quest_inventories set hp0=? where avatar_id=? and status=1', (hp0, aid))
if act == 'e3':
    db.execute('update action_cards set u_type=id%4+1, u_value=(id/4)%6+1, b_type=5, b_value=3 where event_no=0')
db.commit()
print('players', len(users))
