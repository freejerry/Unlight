# deckfz.py SEED N: random deck editing on the clock stage. One setup gives cq 30 chara cards and 24 slot cards
# (weapons, equips, events) in the binder; each case sends 20 random Lobby deck commands (card and slot moves between
# decks, positions and indexes in and out of range, other players' and unknown inventory ids, deck name, delete,
# current deck, copy, max check). Replies and all tables compared.
import random, subprocess, sqlite3, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
def sql_all(q):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30); c.executescript(q); c.commit(); c.close()
c = sqlite3.connect(DBS[0])
cards = [r[0] for r in c.execute('select id from chara_cards where kind=0 and id<300')]
weap = [r[0] for r in c.execute('select id from weapon_cards limit 40')]
equip = [r[0] for r in c.execute('select id from equip_cards limit 20')]
ev = [r[0] for r in c.execute('select id from event_cards limit 40')]
c.close()
if '--setup' in sys.argv or True:
    q = "delete from card_inventories where id >= 800000 and id < 900000; delete from chara_card_slot_inventories where id >= 800000;"
    for i in range(30):
        q += f"insert into card_inventories (id, chara_card_deck_id, chara_card_id, position, created_at, updated_at) values ({800000 + i}, 1619, {rnd.choice(cards)}, 0, '2026-12-01 00:00:00.000000', '2026-12-01 00:00:00.000000');"
    for i in range(24):
        kind = rnd.choice([0, 2])
        cid = rnd.choice([weap, equip, ev][kind])
        q += f"insert into chara_card_slot_inventories (id, chara_card_deck_id, deck_position, card_position, kind, card_id, weapon_type, before_deck_id, combine_param1, combine_param2, level, exp, combine_param3, created_at, updated_at) values ({800000 + i}, 1619, 0, 0, {kind}, {cid}, 0, 0, 0, 0, 1, 0, 0, '2026-12-01 00:00:00.000000', '2026-12-01 00:00:00.000000');"
    sql_all(q)
bad = 0
for case in range(n):
    c = sqlite3.connect(DBS[0])
    decks = [r[0] for r in c.execute('select id from chara_card_decks where avatar_id=2 order by id')]
    cinv = [r[0] for r in c.execute('select id from card_inventories where chara_card_deck_id in (%s)' % ','.join(map(str, decks)))]
    sinv = [(r[0], r[1]) for r in c.execute('select id, kind from chara_card_slot_inventories where chara_card_deck_id in (%s)' % ','.join(map(str, decks)))]
    other = [r[0] for r in c.execute('select id from card_inventories where chara_card_deck_id not in (%s) limit 5' % ','.join(map(str, decks)))]
    c.close()
    idx = lambda: rnd.choice([0, 1, 2, 3, 1, 2, len(decks) - 1, len(decks), 9, -1])
    sends = []
    for _ in range(20):
        k = rnd.random()
        if k < 0.35 and cinv:
            sends.append(f'cs_update_card_inventory_info={rnd.choice(cinv + other + [999999])};{idx()};{rnd.choice([0, 1, 2, 0, 1, 2, 3, -1])}')
        elif k < 0.7 and sinv:
            i, kd = rnd.choice(sinv)
            if rnd.random() < 0.15: kd = rnd.randint(0, 3)
            sends.append(f'cs_update_slot_card_inventory_info={kd};{rnd.choice([i, i, i, 999999])};{idx()};{rnd.choice([0, 1, 2, 3, -1])};{rnd.choice([0, 1, 2, 3, 5, -1])}')
        elif k < 0.76:
            sends.append(f'cs_update_deck_name={idx()};{rnd.choice(["deck", "", "x" * 30, "名前"])}')
        elif k < 0.82:
            sends.append(f'cs_delete_deck={idx()}')
        elif k < 0.9:
            sends.append(f'cs_update_current_deck_index={idx()}')
        elif k < 0.94:
            sends.append('cs_deck_max_check')
        elif k < 0.97 and cinv:
            sends.append(f'cs_copy_card={rnd.choice(cinv)}')
        else:
            sends.append('cs_inventory_update_check')
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000))
    a = ['bash', RUN, f'dk{case}', '2', '--lobby']
    for s in sends: a += ['--send', s]
    out = subprocess.run(a, capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', '' if ok else out.strip().replace('\n', ' | ')[:1500], flush=True)
    if not ok: break
print('bad', bad)
