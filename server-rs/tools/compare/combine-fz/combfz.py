import random, subprocess, sys, os
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
bases = list(range(1, 22)) + [9000, 9001, 9002, 9003, 9004, 9005, 10000, 10002] * (3 if seed % 2 else 0)
mats = list(range(5000, 5030)) + [6000, 6001, 6002, 6003, 6004, 6005] * (5 if seed % 2 else 1) + list(range(1, 22))
os.environ['Q'] = "select id, card_id, kind, level, exp, combine_param1, combine_param2, combine_param1_str, combine_param3, weapon_type, chara_card_deck_id from chara_card_slot_inventories where id>=900000 order by id;"
bad = 0
for case in range(n):
    rows = [rnd.choice(bases)] + [rnd.choice(mats) for _ in range(rnd.randint(1, 6))]
    sql = "delete from chara_card_slot_inventories where id>=900000;"
    for i, c in enumerate(rows):
        lv = rnd.choice([1, 1, 2, 5, 3, 4]) if i == 0 and c >= 9000 else 1
        ex = rnd.choice([0, 0, 50, 140]) if i == 0 else 0
        sql += f"insert into chara_card_slot_inventories (id, chara_card_deck_id, deck_position, card_position, kind, card_id, weapon_type, level, exp, created_at, updated_at) values ({900000+i}, 1619, 0, 0, 0, {c}, 0, {lv}, {ex}, datetime('now'), datetime('now'));"
    ids = [str(900000 + i) for i in range(len(rows))]
    req = ids[:1] + rnd.sample(ids[1:], rnd.randint(1, len(ids) - 1))
    if rnd.random() < 0.1: req.append(rnd.choice(["900099", req[-1]]))
    sends = [f"cs_request_combine={','.join(req)}", "cs_request_combine=" + ','.join(req)] if rnd.random() < 0.2 else [f"cs_request_combine={','.join(req)}"]
    out = subprocess.run(["/tmp/accept/nc/tm.sh", sql] + sends, capture_output=True, text=True).stdout
    ok = "replies same" in out and "rows same" in out
    succ=open("/tmp/accept/nc/v-ruby.txt").read().count("success = true")
    print(case, "OK" if ok else "DIFF", succ, rows, req, flush=True)
    if not ok:
        bad += 1; print(out[:3000], flush=True)
print("bad", bad)
