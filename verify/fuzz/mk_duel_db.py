"""Build the duel snapshots from seed4.db.
duel.db: every fz avatar gets one UNSOLVE quest whose first row has a monster land; decks unquested; AP full.
pvp.db:  duel.db + fz0100..fz0144 (with avatars) get a 3-card current deck (3vs3).
raid.db: pvp.db + seed_raid.rb (one owned profound for fz0023..fz0039), run with a spare Ruby stage.
usage: mk_duel_db.py SEED4 OUTDIR"""
import shutil, sqlite3, sys
src, out = sys.argv[1], sys.argv[2]
duel, pvp = out + '/duel.db', out + '/pvp.db'
shutil.copy(src, duel)
db = sqlite3.connect(duel)
qs = [r[0] for r in db.execute("select distinct q.id from quests q join quest_lands l on l.id in (q.quest_land_id_0_0,q.quest_land_id_0_1,q.quest_land_id_0_2) where l.monstar_no>0 and exists(select 1 from cpu_card_datas c where c.id=l.monstar_no) and q.quest_map_id<1000 order by q.id")]
av = db.execute("select a.id,p.name from avatars a join players p on p.id=a.player_id where p.name like 'fz%'").fetchall()
db.execute("update chara_card_decks set status=0")
db.execute("update avatars set energy=energy_max")
for i, (aid, name) in enumerate(av):
    db.execute("insert into avatar_quest_inventories(avatar_id,quest_id,status,progress,deck_index,hp0,hp1,hp2,before_avatar_id,find_at,created_at,updated_at) values(?,?,1,0,1,0,0,0,0,'2026-11-30 00:00:00.000000','2026-12-01 00:00:00.000000','2026-12-01 00:00:00.000000')", (aid, qs[(i * 37) % len(qs)]))
db.commit(); db.close()
shutil.copy(duel, pvp)
db = sqlite3.connect(pvp)
pool = [1, 11, 21, 31, 41, 51, 61, 71, 81, 91, 101, 111, 121, 131, 141, 6, 16, 26, 36, 46, 56, 66, 76, 86, 96]
for i in range(100, 145):
    r = db.execute("select a.id,a.current_deck from avatars a join players p on p.id=a.player_id where p.name=?", ('fz%04d' % i,)).fetchone()
    if not r:
        continue
    aid, cd = r
    d = [x[0] for x in db.execute("select id from chara_card_decks where avatar_id=? order by id", (aid,))][cd]
    db.execute("delete from card_inventories where chara_card_deck_id=?", (d,))
    for k in range(3):
        db.execute("insert into card_inventories(chara_card_deck_id,chara_card_id,position,before_deck_id,created_at,updated_at) values(?,?,?,0,'2026-12-01 00:00:00','2026-12-01 00:00:00')", (d, pool[(i * 7 + k * 5) % len(pool)], k))
db.commit()
