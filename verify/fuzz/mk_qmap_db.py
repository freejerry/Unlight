"""mk_qmap_db.py OUT.db OFFSET: qwin.db where each fz player with a 3-card deck gets a new UNSOLVE quest
(status 1) from a different quest map (maps sorted by id, starting at OFFSET): the lowest quest id of the map
whose first row has a monster. Prints user -> quest, map. duelfuzz picks that new inventory row."""
import shutil, sqlite3, sys
out, off = sys.argv[1], int(sys.argv[2])
shutil.copy('/tmp/fz/qwin.db', out)
db = sqlite3.connect(out)
q = list(db.execute("""select quest_map_id, min(id) from quests q where exists(select 1 from quest_lands l where
  l.id in (q.quest_land_id_0_0, q.quest_land_id_0_1, q.quest_land_id_0_2) and l.monstar_no > 0)
  group by quest_map_id order by quest_map_id"""))[off:]
users = list(db.execute("""select p.name, a.id from players p join avatars a on a.player_id=p.id where p.name like 'fz%'
  and (select count(*) from card_inventories ci where ci.chara_card_deck_id=(select id from chara_card_decks where
  avatar_id=a.id order by id limit 1 offset 1))=3 order by p.name"""))
for (name, aid), (mp, qid) in zip(users, q):
    db.execute("insert into avatar_quest_inventories(avatar_id, quest_id, status, progress, deck_index, find_at, created_at, updated_at) values(?,?,1,0,1,'2026-11-30 00:00:00.000000','2026-12-01 00:00:00.000000','2026-12-01 00:00:00.000000')", (aid, qid))
    print(name, qid, mp)
db.execute("update players set login_at=datetime('now') where name like 'fz%'")
db.commit()
