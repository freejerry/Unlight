"""profdist.py BASE DB USER AVATAR N OUT: use N vortex-finder items (item 80, α型渦探知機 II, group 200) on one Lobby
connection; after each use the avatar's profound_inventories rows are deleted so the 10-vortex cap never applies.
Writes the reply names per use and, at the end, every profound the avatar found (data_id, map_id, pos_idx, state,
copy_type, close_at - created_at)."""
import sys, json, sqlite3
sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
base, db, user, av, n, outp = int(sys.argv[1]), sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
d = sqlite3.connect(db, timeout=30)
inv = [r[0] for r in d.execute('select id from item_inventories where avatar_id=? and avatar_item_id=80 and state=0 order by id', (av,))]
uid, key, ac, _ = auth_login('127.0.0.1', base, user, 'pw' + user)
c, slog, ok = service_login('127.0.0.1', base, 'lobby', uid, key)
c.barrier()
with open(outp, 'w') as out:
    for i in range(n):
        c.send_named('cs_avatar_use_item', inv[i])
        msgs, _ = c.barrier()
        out.write(json.dumps(['use', [decode_reply('lobby', m[0], m[1])[0] for m in msgs]]) + '\n')
        d.execute('delete from profound_inventories where avatar_id=?', (av,)); d.commit()
    for r in d.execute("select data_id,map_id,pos_idx,state,copy_type,round((julianday(close_at)-julianday(created_at))*24) from profounds where found_avatar_id=? order by id", (av,)):
        out.write(json.dumps(['prf', list(r)]) + '\n')
c.close(); ac.close()
