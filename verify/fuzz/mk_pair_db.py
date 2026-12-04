"""mk_pair_db.py BASE.db OUT.db CARD...: copy BASE (a mk_cover_db.py snapshot) and give fz0100, fz0102, ... the
listed cards as their single leading card, each against card 1 (fz0101, fz0103, ...), so only one side steers."""
import shutil, sqlite3, sys
base, out, cards = sys.argv[1], sys.argv[2], [int(x) for x in sys.argv[3:]]
shutil.copy(base, out)
db = sqlite3.connect(out)
def setlead(i, card):
    aid, cd = db.execute("select a.id,a.current_deck from avatars a join players p on p.id=a.player_id where p.name=?", ('fz%04d' % i,)).fetchone()
    d = [x[0] for x in db.execute("select id from chara_card_decks where avatar_id=? order by id", (aid,))][cd]
    db.execute("delete from card_inventories where chara_card_deck_id=?", (d,))
    db.execute("insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,0,0,'2026-12-01 00:00:00','2026-12-01 00:00:00')", (d, card))
for k, c in enumerate(cards):
    setlead(100 + 2 * k, c); setlead(101 + 2 * k, 1)
db.commit()
