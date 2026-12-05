"""lotdist.py BASE USER KIND N OUT: draw the lot KIND N times on one Lobby connection; one JSON line per draw
(the prize and the two blanks shown). The original draws from the process RNG, so draws are only comparable as
distributions (lotcmp.py)."""
import sys, json
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, kind, n, outp = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
with open(outp, 'w') as out:
    for i in range(n):
        c.send_named('cs_draw_lot', kind)
        msgs, _ = c.barrier()
        for m in msgs:
            nm, f = decode_reply('lobby', m[0], m[1])
            if nm in ('sc_draw_rare_card_success', 'sc_error_no'):
                out.write(json.dumps([nm, dict(f)]) + '\n')
c.close(); ac.close()
