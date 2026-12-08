"""mk_trig_db.py SRC DST: copy SRC and add SQLite triggers that make some writes fail (RAISE ABORT), so commands hit a
database error in the middle: new item/card/part/slot inventories with some ids, gem updates landing on some
values, AP (energy) reaching 0, item use on even inventory ids, deck deletes on even ids. Both servers see the
same failures; the point is what each leaves behind (gems, AP, half-written rows, transactions)."""
import sys, shutil, sqlite3
src, dst = sys.argv[1], sys.argv[2]
shutil.copy(src, dst)
db = sqlite3.connect(dst)
T = [
 ("t_item", "BEFORE INSERT ON item_inventories WHEN NEW.avatar_item_id % 3 = 0"),
 ("t_card", "BEFORE INSERT ON card_inventories WHEN NEW.chara_card_id % 4 = 1"),
 ("t_part", "BEFORE INSERT ON part_inventories WHEN NEW.avatar_part_id % 3 = 1"),
 ("t_slot", "BEFORE INSERT ON chara_card_slot_inventories WHEN NEW.card_id % 3 = 2"),
 ("t_gems", "BEFORE UPDATE ON avatars WHEN NEW.gems <> OLD.gems AND (NEW.gems % 7 = 3 OR (NEW.gems < OLD.gems AND NEW.id % 2 = 0))"),
 ("t_ap", "BEFORE UPDATE ON avatars WHEN NEW.energy <> OLD.energy AND (NEW.energy = 0 OR (NEW.energy < OLD.energy AND NEW.id % 3 = 0))"),
 ("t_use", "BEFORE UPDATE ON item_inventories WHEN NEW.state <> OLD.state AND NEW.id % 2 = 0"),
 ("t_deck", "BEFORE DELETE ON chara_card_decks WHEN OLD.id % 2 = 0"),
 ("t_quest", "BEFORE INSERT ON avatar_quest_inventories WHEN NEW.quest_id % 5 = 2"),
]
for n, cond in T:
    db.execute("CREATE TRIGGER %s %s BEGIN SELECT RAISE(ABORT, 'fz trigger %s'); END" % (n, cond, n))
db.execute("update players set login_at=strftime('%Y-%m-%d %H:%M:%f','now') where name like 'fz%'")
db.commit()
