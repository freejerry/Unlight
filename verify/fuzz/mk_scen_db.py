"""mk_scen_db.py SRC DST SEED: copy SRC and add random lobby-character scenarios (scenarios, scenario_inventories,
scenario_flag_inventories) for the fuzz avatars (players 2..51). Scripts mix every line kind of Scenario#eval_script
(dialogue, Panel, labels, '=', FlagCheck, FlagSet, Jump, GiveItem) with literal kinds Ruby's eval accepts (strings,
symbols, integers, nil, true/false, arrays), CRLF and a last line without a newline."""
import sys, random, sqlite3, shutil
src, dst, seed = sys.argv[1], sys.argv[2], int(sys.argv[3])
shutil.copy(src, dst)
rng = random.Random(seed)
db = sqlite3.connect(dst)
LABELS = ['a', 'b', 'end', 'x1', '1', '']

def lit(depth=0):
    r = rng.random()
    if r < 0.30: return str(rng.choice([0, 1, 2, 3, 5, 6, 7, 10, 100, -1, 50763, 999999]))
    if r < 0.50: return '"%s"' % rng.choice(['a', 'b', 'end', '1', '3', 'ab', '', 'x1'])
    if r < 0.58: return ':' + rng.choice(['a', 'b', 'end', 'x1'])
    if r < 0.66: return rng.choice(['nil', 'true', 'false'])
    if r < 0.74 and depth < 2: return '[' + ','.join(lit(depth + 1) for _ in range(rng.randint(0, 3))) + ']'
    return str(rng.randint(0, 8))

def give():
    r = rng.random()
    if r < 0.55:   # well-formed: [genr, id, num, sct]
        g = rng.choice([0, 1, 2, 3, 4, 5, 6])
        ids = {0: [1], 1: [1, 2, 11, 1001, 50763, 999999], 2: [1, 2, 3, 5, 999999], 3: [1, 2, 9, 100, 608, 9999],
               4: [1, 2, 3, 500, 2014, 99999], 5: [0, 5, 100], 6: [1, 2, 3, 5, 9]}[g]
        n = rng.randint(2, 4)
        vals = [g, rng.choice(ids), rng.choice([1, 1, 2, 3]), rng.choice([0, 0, 1, 2, 3])][:n]
        return '[' + ','.join(str(v) for v in vals) + ']'
    if r < 0.85:   # one or two odd literals
        vals = [str(rng.choice([1, 2, 3, 4, 5, 6])), str(rng.choice([1, 2, 3])), '1', '0'][:rng.randint(1, 4)]
        for _ in range(rng.randint(1, 2)):
            vals[rng.randrange(len(vals))] = lit()
        return '[' + ','.join(vals) + ']'
    return lit()

def line():
    r = rng.random()
    if r < 0.25: return '"%s"' % rng.choice(['hello AVATAR_NAME', 'line', 'say "q"', '', 'x'])
    if r < 0.38:
        opts = []
        for _ in range(rng.randint(1, 3)):
            opts.append('["%s","%s"]' % (rng.choice(LABELS), rng.choice(['yes', 'no', 'maybe'])) if rng.random() < 0.8 else lit())
        return 'Panel:' + ','.join(opts)
    if r < 0.50: return '=' + rng.choice(LABELS)
    if r < 0.58: return '=' 
    if r < 0.64:
        return 'FlagCheck:' + rng.choice(['[["f","==1"]],"a"', '[["f",">=2"]],"b"', '["f"],"end"', lit()])
    if r < 0.70: return 'FlagSet:' + rng.choice(['["f","1"]', '["f"]', '"f"', lit()])
    if r < 0.80: return 'Jump:' + rng.choice(['a', 'b', 'end', '[a]', 'zz', '1', ''])
    if r < 0.95: return 'GiveItem:' + give()
    return rng.choice(['  "spaced"  ', 'Panel:', 'GiveItem:', 'junk line', '#comment'])

def script():
    ls = [line() for _ in range(rng.randint(1, 12))]
    nl = '\r\n' if rng.random() < 0.2 else '\n'
    s = nl.join(ls)
    if rng.random() < 0.7: s += nl
    return s

av = db.execute("select a.id, a.favorite_chara_id from avatars a where a.player_id between 2 and 51").fetchall()
charas = sorted(set(f for _, f in av if f is not None))
sid = 0
for c in charas:   # general scenarios by chara
    for _ in range(rng.randint(1, 3)):
        sid += 1
        st, en = rng.choice([(None, None), ('2000-01-01 00:00:00', '2099-01-01 00:00:00'), ('2090-01-01 00:00:00', '2099-01-01 00:00:00')])
        db.execute("insert into scenarios(id,chara_id,script,count,priority,event_start_at,event_end_at) values(?,?,?,?,?,?,?)",
                   (sid, c, script(), rng.choice([1, 1, 3, 0]), rng.randint(0, 3), st, en))
for a, f in av:      # special scenarios held by the avatar
    if rng.random() < 0.6:
        sid += 1
        db.execute("insert into scenarios(id,chara_id,script,count,priority) values(?,?,?,?,?)",
                   (sid, f if rng.random() < 0.8 else 999, script(), 1, rng.randint(0, 3)))
        db.execute("insert into scenario_inventories(avatar_id,scenario_id,state) values(?,?,0)", (a, sid))
    if rng.random() < 0.3:
        db.execute("insert into scenario_flag_inventories(avatar_id,flags) values(?,?)",
                   (a, rng.choice(['{}', '{"f"=>"1"}', '{"f"=>"2"}'])))
db.commit()
print('scenarios', sid)
