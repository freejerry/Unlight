"""Deterministic probe of stream-framing edge cases (one per fresh login).
Each case sends one crafted write, waits, then sends cs_keep_alive in a separate write
and reports whether the server still answers. usage: framing_probe.py USER_INDEX_START"""
import sys, time, struct
from fuzzlib import *
from difffuzz import login_both, par

start = int(sys.argv[1])
svc = sys.argv[2] if len(sys.argv) > 2 else 'lobby'


def cases(c):
    ka = c.frame(c.ka_id, b'')
    good = c.frame(recv_index(svc, 'cs_request_sale_limit_info' if svc == 'lobby' else 'cs_keep_alive'), b'')
    f = c.frame(c.ka_id, b'')
    return [
        ('short_len_by_1', struct.pack('>H', struct.unpack('>H', ka[:2])[0] - 1) + ka[2:]),
        ('long_len_by_1', struct.pack('>H', struct.unpack('>H', ka[:2])[0] + 1) + ka[2:]),
        ('zero_len', b'\x00\x00\n'),
        ('no_newline', ka[:-1] + b'X'),
        ('half_frame', ka[:3]),
        ('frame_then_garbage', ka + b'\x01'),
        ('garbage_then_frame', b'\x01' + ka),
        ('two_frames_one_write', ka + ka),
        ('cmd_id_eq_table_len', c.frame(len(CMDS[SERVICE_TABLE[svc]]['recv']), b'')),
        ('cmd_id_gt_table_len', c.frame(len(CMDS[SERVICE_TABLE[svc]]['recv']) + 1, b'')),
        ('five_bad_cmd_ids', c.frame(0x7fff, b'') * 5),
        ('five_bad_cmd_ids_separate', [c.frame(0x7fff, b'')] * 5),
    ]



IDX = [int(x) for x in sys.argv[3].split(",")] if len(sys.argv) > 3 else range(12)
for idx in IDX:
    user = 'fz%04d' % (start + idx + (int(sys.argv[4]) if len(sys.argv) > 4 else 0))
    a, b, a2 = login_both(user, 'pw' + user, svc)
    res = []
    for side in (a, b):
        c = side['conn']
        name, data = cases(c)[idx]
        writes = data if isinstance(data, list) else [data]
        for w in writes:
            c.send_raw(w); time.sleep(0.15)
        first = c.collect(quiet=0.4, maxwait=1.5)
        msgs, ok = c.barrier(maxwait=3)
        res.append((len(first), [decode_reply(svc, m[0], m[1])[0] for m in first], ok, c.closed))
    flag = '' if res[0] == res[1] else '   <-- DIFFERENT'
    print('%-28s ruby=%s rust=%s%s' % (name, res[0], res[1], flag), flush=True)
    for side in (a, b, a2):
        for k in ('conn', 'ac'):
            if side.get(k):
                side[k].close()
