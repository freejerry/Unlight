"""raidcheck.py DIR: per stack, boss damage from the streams (sc_entrant_damaged_event of player 0 = the boss) vs the
database (profound_logs, profound_inventories.damage_count, profounds.state), and the counts of every message name."""
import sys, json, sqlite3, collections
d = sys.argv[1]
streams = [json.loads(l) for l in open(d + '/duel.streams.jsonl')]
for k, nm in ((0, 'ruby'), (1, 'rust'), (2, 'ruby2')):
    key = ('ruby', 'rust', 'ruby2')[k]
    dmg = sum(dict(m[1]).get('damage', 0) for s in streams for m in s[key] if m[0] == 'sc_entrant_damaged_event' and dict(m[1]).get('player') == 0)
    names = collections.Counter(m[0] for s in streams for m in s[key])
    c = sqlite3.connect('%s/%s.db' % (d, nm))
    logs = c.execute('select count(*), coalesce(sum(damage),0) from profound_logs where profound_id=1').fetchone()
    inv = c.execute('select coalesce(sum(damage_count),0), count(*) from profound_inventories where profound_id=1').fetchone()
    st = c.execute('select state, defeat_avatar_id from profounds where id=1').fetchone()
    dfx = c.execute('select count(*), group_concat(avatar_id) from profound_inventories where profound_id=1 and defeat').fetchone()
    over = c.execute('select coalesce(sum(damage),0) from profound_logs where profound_id=1 and chara_no=0').fetchone()[0]
    print('%-5s stream boss dmg %d | profound_logs %s | inv damage_count %s | state %s | defeat inv %s | chara0 dmg total %d | msgs %d' % (nm, dmg, logs, inv, st, dfx, over, sum(names.values())))
