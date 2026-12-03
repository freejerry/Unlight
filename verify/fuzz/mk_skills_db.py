"""skills.db: pvp.db with fz0100..fz0163 given 3 high-level chara cards (4+ feats) each, so PvP duels
go through many different feats and passives.  usage: mk_skills_db.py OFFSET OUT.db
Card k of player i is the ((i-100)*3 + k + OFFSET)-th card of the 462 cards with 4+ feats (by id)."""
import shutil, sqlite3, sys
off, out = int(sys.argv[1]), sys.argv[2]
shutil.copy('/tmp/fz/pvp.db', out)
db = sqlite3.connect(out)
cards = [r[0] for r in db.execute("select c.id from chara_cards c join feat_inventories f on f.chara_card_id=c.id where c.kind=0 and c.id<10000 group by c.id having count(*)>=4 order by c.id")]
used = []
for i in range(100, 164):
    r = db.execute("select a.id,a.current_deck from avatars a join players p on p.id=a.player_id where p.name=?", ('fz%04d' % i,)).fetchone()
    if not r:
        continue
    aid, cd = r
    d = [x[0] for x in db.execute("select id from chara_card_decks where avatar_id=? order by id", (aid,))][cd]
    db.execute("delete from card_inventories where chara_card_deck_id=?", (d,))
    for k in range(3):
        c = cards[((i - 100) * 3 + k + off) % len(cards)]
        used.append(c)
        db.execute("insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,?,0,'2026-12-01 00:00:00','2026-12-01 00:00:00')", (d, c, k))
db.commit()
print(len(cards), 'cards; used', len(set(used)), used[0], used[-1])
