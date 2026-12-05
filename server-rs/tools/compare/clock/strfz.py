# strfz.py SEED N: odd strings in every free-text field (deck name, quest log, avatar name check and search, chat,
# raid comment, help list, invite ids): emoji, 4-byte UTF-8, invalid UTF-8 bytes, separators (, | : _ ;),
# very long text, whitespace, percent and backslash. Replies and all tables compared.
import random, subprocess, os, sys, datetime as dt
seed = int(sys.argv[1]); n = int(sys.argv[2]); rnd = random.Random(seed)
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
T = dt.datetime(2026, 12, 4, 12, 0, 0)
PIECES = [b'abc', b'\xe5\x90\x8d\xe5\x89\x8d', b'\xf0\x9f\x98\x80', b'\xff\xfe', b'\xc3', b',', b'|', b':', b'_', b';', b' ', b'\t',
          b'%s', b'\\', b"'", b'"', b'<b>', b'x' * 300, b'\xe3\x80\x80', b'1', b'-1', b'\r\n']
def s():
    # the probe sends `hex:` values as raw bytes
    return b'hex:' + b''.join(rnd.choice(PIECES) for _ in range(rnd.randint(0, 6))).hex().encode()
bad = 0
for case in range(n):
    L = [b'cs_update_deck_name=%d;' % rnd.choice([0, 1, 2]) + s(), b'cs_check_avatar_name=' + s(), b'cs_update_deck_name=1;' + s()]
    D = [b'cs_find_avatar=' + s(), b'cs_check_exist_player=' + s(), b'cs_friend_invite=' + s(), b'cs_send_comeback_friend=' + s(), b'cs_get_profound=' + s()]
    Q = [b'cs_set_quest_log=' + s(), b'cs_get_quest_log_page_info=0']
    C = [b'cs_channel_in=1', b'cs_message=' + s(), b'cs_message_channel=' + s() + b';1', b'cs_message_room=' + s() + b';1']
    RC = [b'cs_set_comment=1;' + s() + b';0', b'cs_request_comment=1;0']
    G = [b'cs_add_help_list=' + s() + b';' + s()]
    outs = []
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000 + case))
    for tag, port, fl, sends in [('L', 2, '--lobby', L), ('D', 3, '', D), ('Q', 5, '--quest', Q), ('C', 10, '--proto chat', C), ('RC', 90, '--proto raid_chat', RC), ('G', 20, '--proto global_chat', G)]:
        a = [b'bash', RUN.encode(), f'st{case}{tag}'.encode(), str(port).encode(), fl.encode()]
        for x in sends: a += [b'--send', x]
        outs.append(subprocess.run(a, capture_output=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout.decode('utf-8', 'replace'))
    open('/tmp/accept/clock/now', 'w').close()
    ok = all('reply differences 0' in o and 'tables differing: 0' in o for o in outs)
    bad += not ok
    print(case, 'OK' if ok else 'CHECK', ' || '.join(o.strip().replace('\n', ' | ')[:1200] for o in outs if not ('reply differences 0' in o and 'tables differing: 0' in o)), flush=True)
    if not ok and not os.environ.get("KEEPGOING"): break
print('bad', bad)
