"""Give half of the fuzz avatars a rich inventory (applied identically to the snapshot
both servers start from). Usage: enrich.py DB SEED"""
import random, sqlite3, sys
db = sqlite3.connect(sys.argv[1]); rng = random.Random(int(sys.argv[2]))
q = lambda s, *a: db.execute(s, a).fetchall()
items = [r[0] for r in q("select id from avatar_items")]
parts = [r[0] for r in q("select id from avatar_parts")]
cards = [r[0] for r in q("select id from chara_cards where id < 10000")]
weapons = [r[0] for r in q("select id from weapon_cards")]
events = [r[0] for r in q("select id from event_cards")]
now = '2026-12-01 00:00:00.000000'
for (aid,) in q("select a.id from avatars a join players p on p.id=a.player_id where p.name like 'fz%' and a.id % 2 = 0"):
    q("update avatars set gems=99999, energy=20, energy_max=20, exp=? , level=? where id=?", rng.randint(0, 5000), rng.randint(1, 40), aid)
    binder = q("select id from chara_card_decks where avatar_id=? order by id limit 1", aid)[0][0]
    for it in rng.sample(items, 15):
        q("insert into item_inventories(avatar_id,avatar_item_id,state,server_type,created_at,updated_at) values(?,?,0,0,?,?)", aid, it, now, now)
    for p in rng.sample(parts, 6):
        q("insert into part_inventories(avatar_id,avatar_part_id,used,created_at,updated_at) values(?,?,0,?,?)", aid, p, now, now)
    for c in rng.sample(cards, 12):
        q("insert into card_inventories(chara_card_deck_id,chara_card_id,position,created_at,updated_at) values(?,?,0,?,?)", binder, c, now, now)
    for w in rng.sample(weapons, 5):
        q("insert into chara_card_slot_inventories(chara_card_deck_id,deck_position,card_position,kind,card_id,level,exp,created_at,updated_at) values(?,0,0,0,?,1,0,?,?)", binder, w, now, now)
    for e in rng.sample(events, 5):
        q("insert into chara_card_slot_inventories(chara_card_deck_id,deck_position,card_position,kind,card_id,created_at,updated_at) values(?,0,0,2,?,?,?)", binder, e, now, now)
db.commit()
print('enriched')

# second layer (seed4): quest inventories in every status and friend links of every type
if len(sys.argv) > 3 and sys.argv[3] == 'deep':
    quests = [r[0] for r in q("select id from quests where quest_map_id > 0")]
    pl = [r for r in q("select p.id, a.id from players p join avatars a on a.player_id=p.id where p.name like 'fz%'")]
    for pid, aid in pl:
        if aid % 2 == 0:
            for st in rng.sample([0, 1, 1, 2, 3, 4, 5, 6], 4):
                q("insert into avatar_quest_inventories(avatar_id,quest_id,status,progress,deck_index,hp0,hp1,hp2,find_at,created_at,updated_at) values(?,?,?,?,1,0,0,0,?,?,?)",
                  aid, rng.choice(quests), st, rng.choice([0, 0, 1, 2]), '2026-11-30 00:00:00.000000', now, now)
    for _ in range(250):
        (p1, _a1), (p2, _a2) = rng.sample(pl, 2)
        q("insert into friend_links(relating_player_id,related_player_id,friend_type,invated,server_type,created_at,updated_at) values(?,?,?,?,0,?,?)",
          p1, p2, rng.choice([0, 1, 1, 2]), rng.choice([0, 1]), now, now)
    db.commit()
    print('deep enriched')
