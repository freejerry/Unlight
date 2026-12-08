"""rich.db: seed4.db where every fz avatar has 10M gems, level 50, 40 items (x2), 20 parts,
20 chara cards and 20 weapon/equip slot cards in its binder, for shop, item, part, combine and
exchange commands with state that lets them succeed.  usage: mk_rich_db.py OUT.db"""
import shutil, sqlite3, sys
out = sys.argv[1]
shutil.copy('/tmp/fz/seed4_nb.db', out)
db = sqlite3.connect(out)
T = '2026-12-01 00:00:00'
items = [r[0] for r in db.execute('select id from avatar_items order by id')]
parts = [r[0] for r in db.execute('select id from avatar_parts order by id')]
cards = [r[0] for r in db.execute('select id from chara_cards where kind=0 and id<10000 order by id')]
weps = [r[0] for r in db.execute('select id from weapon_cards order by id')]
av = db.execute("select a.id from avatars a join players p on p.id=a.player_id where p.name like 'fz%' order by a.id").fetchall()
db.execute("update avatars set gems=10000000, level=50, exp=100000 where id in (select a.id from avatars a join players p on p.id=a.player_id where p.name like 'fz%')")
for n, (aid,) in enumerate(av):
    for k in range(40):
        for _ in range(2):
            db.execute('insert into item_inventories(avatar_id,avatar_item_id,state,server_type,created_at,updated_at) values(?,?,0,0,?,?)', (aid, items[(n * 13 + k * 11) % len(items)], T, T))
    for k in range(20):
        db.execute('insert into part_inventories(avatar_id,avatar_part_id,used,before_avatar_id,created_at,updated_at) values(?,?,0,0,?,?)', (aid, parts[(n * 17 + k * 41) % len(parts)], T, T))
    binder = db.execute('select id from chara_card_decks where avatar_id=? order by id limit 1', (aid,)).fetchone()[0]
    for k in range(20):
        db.execute('insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,0,0,?,?)', (binder, cards[(n * 29 + k * 37) % len(cards)], T, T))
        db.execute('insert into chara_card_slot_inventories(chara_card_deck_id,deck_position,card_position,kind,card_id,before_deck_id,created_at,updated_at) values(?,0,0,0,?,0,?,?)', (binder, weps[(n * 7 + k * 19) % len(weps)], T, T))
db.commit()
print(len(av), 'avatars')
