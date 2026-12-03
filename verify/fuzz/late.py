"""Like repro.py but after each step also waits WAIT seconds and prints late replies."""
import sys, json, time
from fuzzlib import *
from difffuzz import login_both, norm_msgs, par
user, service, wait = sys.argv[1], sys.argv[2], float(sys.argv[3])
a, b, a2 = login_both(user, 'pw' + user, service)
for step in sys.argv[4:]:
    parts = step.split(' ')
    cid = recv_index(service, parts[0])
    payload = encode_args(service, parts[0], [int(t) if t.lstrip('-').isdigit() else t for t in parts[1:]])
    def go(conn):
        t0 = time.time()
        conn.send(cid, payload)
        msgs, ok = conn.barrier()
        late = conn.collect(quiet=wait, maxwait=wait * 3)
        return [m[0] for m in norm_msgs(service, msgs)], [(m[0], ) for m in norm_msgs(service, late)]
    ra, rb = par(lambda: go(a['conn']), lambda: go(b['conn']))
    print('>>', step); print('   ruby before-barrier', ra[0], 'late', [x[0] for x in ra[1]]); print('   rust before-barrier', rb[0], 'late', [x[0] for x in rb[1]])
