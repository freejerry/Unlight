# extfz.py SEED [SERVICES]: every received command of each service (not negotiation/login/logout) sent twice with
# extreme values: ints from 0, -1 (Ruby reads 4294967295), 2147483647, 2147483648, small ids; strings odd. Batches of 6 commands per connection on the clock
# stage (stage.sh); replies and every table compared. KEEPGOING=1 does not stop at a difference.
import json, subprocess, os, sys, datetime as dt
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
D = json.load(open('/home/user/Unlight/server-rs/protocol/commands.json'))
SVC = {'Lobby': (2, '--lobby'), 'Data': (3, ''), 'Quest': (5, '--quest'), 'Chat': (10, '--proto chat'), 'Match': (16, '--matching'),
       'GlobalChat': (20, '--proto global_chat'), 'Raid': (50, '--proto raid'), 'RaidRank': (70, '--proto raid_rank'),
       'Watch': (80, '--proto watch'), 'RaidChat': (90, '--proto raid_chat'), 'RaidData': (100, '--proto raid_data'), 'Game': (4, '--proto game')}
import random
rnd = random.Random(int(sys.argv[1]))
only = sys.argv[2].split(',') if len(sys.argv) > 2 and sys.argv[2] else list(SVC)
T = dt.datetime(2026, 12, 4, 12, 0, 0)
bad = 0; n = 0
for svc in only:
    port, fl = SVC[svc]
    sends = []
    for c in D[svc]['receive']:
        if c['name'] in ('negotiation', 'login', 'logout') or not c['fields']:
            continue
        for _ in range(2):
            vals = []
            for f in c['fields']:
                if f['type'] == 'String':
                    vals.append(rnd.choice(['', '-1', '0', '1,2,3', 'hex:ff', 'x' * 200, '1_2_3', '99999999999']))
                elif f['type'] == 'char':
                    vals.append(str(rnd.choice([0, -1, 127, -128, 1])))
                elif f['type'] == 'Boolean':
                    vals.append(rnd.choice(['true', 'false']))
                else:
                    vals.append(str(rnd.choice([0, -1, 2147483647, 2147483648, 4294967294, 1, 2, 3, 999999])))
            sends.append(f"{c['name']}=" + ';'.join(vals))
    for i in range(0, len(sends), 6):
        part = sends[i:i + 6]
        open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000 + n))
        a = ['bash', RUN, f'ex{svc}{i}', str(port), fl]
        for x in part: a += ['--send', x]
        o = subprocess.run(a, capture_output=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout.decode('utf-8', 'replace')
        open('/tmp/accept/clock/now', 'w').close()
        n += 1
        ok = 'reply differences 0' in o and 'tables differing: 0' in o
        bad += not ok
        print(svc, i, 'OK' if ok else 'CHECK', ' '.join(part) if not ok else '', o.strip().replace('\n', ' | ')[:1500] if not ok else '', flush=True)
        if not ok and not os.environ.get('KEEPGOING'):
            sys.exit(1)
        if not ok:
            # start the next batch from equal databases (the Rust copy keeps its own channel ports)
            subprocess.run(['sqlite3', '/tmp/accept/cx/app/server/data/game_dev2.db', '.timeout 10000',
                            '.restore /tmp/accept/cr/app/server/data/game_dev2.db',
                            'update channels set port=20716,chat_port=20710,watch_port=20780,duel_port=20704'], check=True)
print('bad', bad, 'of', n)
