"""questpick.py BASE USER MAP N OUT: cs_get_quest on MAP with timers 0..3 in turn, deleting each new quest right away
(cs_quest_delete) so the inventory never fills; writes the inventory ids per timer (the drawn quest ids are read from
the database afterwards by questpickcmp.py)."""
import sys, json, os
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, user, m, n, outp = int(sys.argv[1]), sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'quest', uid, key)
TIMERS = [int(x) for x in os.environ.get('QP_TIMERS', '0,1,2,3').split(',')]
res = []
for i in range(n):
    t = TIMERS[i % len(TIMERS)]
    c.send_named('cs_get_quest', m, t)
    msgs, _ = c.barrier()
    inv = [dict(f)['inv_id'] for nm, f in (decode_reply('quest', x[0], x[1]) for x in msgs) if nm == 'sc_get_quest']
    errs = [dict(f) for nm, f in (decode_reply('quest', x[0], x[1]) for x in msgs) if nm == 'sc_error_no']
    res.append([t, inv[0] if inv else None, errs])
    if inv:
        c.send_named('cs_quest_delete', inv[0]); c.barrier()
json.dump(res, open(outp, 'w'))
c.close(); ac.close()
