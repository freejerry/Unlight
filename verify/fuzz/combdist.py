"""combdist.py BASE USER N OUT: N weapon syntheses on one Lobby connection (comb fixture in prof.db: avatar 49 / fz0047
binder holds 1500 base weapons 9000 and 500 each of materials 10000 (add_point_rnd x4), 5005 (shift_base_point_rnd),
5013 (add_point_rnd 4..6)); trial i combines a fresh base with material i (materials cycle 10000, 5005, 5013), so
every trial starts from the same weapon. One JSON line per trial: material card and the reply fields."""
import sys, os, json, sqlite3
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, n, outp = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), sys.argv[4]
d = sqlite3.connect(os.environ.get('FZ_COMB_DB', '/tmp/fz/prof.db'))
bases = [r[0] for r in d.execute('select id from chara_card_slot_inventories where chara_card_deck_id=1807 and card_id=9000 order by id')]
mats = [r for r in d.execute('select id, card_id from chara_card_slot_inventories where chara_card_deck_id=1807 and card_id in (10000,5005,5013,6001) order by id')]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
with open(outp, 'w') as out:
    for i in range(n):
        c.send_named('cs_request_combine', '%d,%d' % (bases[i], mats[i][0]))
        msgs, _ = c.barrier()
        rep = []
        for m in msgs:
            nm, f = decode_reply('lobby', m[0], m[1])
            f = dict(f)
            f.pop('inv_id', None); f.pop('id', None); f.pop('new_inv_id', None)
            rep.append([nm, f])
        out.write(json.dumps([mats[i][1], rep], ensure_ascii=False) + '\n')
c.close(); ac.close()
