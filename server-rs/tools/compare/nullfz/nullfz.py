"""nullfz.py [TABLES] [SVCS]: on the clock stage, set one integer column of cq's rows (avatar 2 / player 2 and the
rows hanging off them) to NULL on both databases, run a command bundle per service, compare replies and tables, then
put the old values back. Ruby reads NULL as nil (`[nil].pack('N')` raises, `nil & x` is false, `nil + 1` raises)."""
import sqlite3, subprocess, sys, os
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
BUNDLES = {
 'L': ('2', '--lobby', ['cs_request_avater_info', 'cs_avatar_update_check', 'cs_request_friend_info']),
 'D': ('3', '', ['cs_request_friends_info', 'cs_request_other_avatar_info=2', 'cs_find_avatar=cq']),
 'Q': ('5', '--quest', ['cs_request_quest_map_info=0', 'cs_get_quest_log_page_info=0', 'cs_avatar_update_check']),
 'RD': ('100', '--proto raid_data', ['cs_request_notice', 'cs_check_profound_reward']),
}
SEL = {
 'players': 'id=2', 'avatars': 'id=2',
 'chara_card_decks': 'avatar_id=2',
 'card_inventories': 'chara_card_deck_id in (select id from chara_card_decks where avatar_id=2)',
 'chara_card_slot_inventories': 'chara_card_deck_id in (select id from chara_card_decks where avatar_id=2)',
}
def cols(tb):
    c = sqlite3.connect(DBS[0]); r = c.execute(f'pragma table_info({tb})').fetchall(); c.close()
    return [x[1] for x in r if x[2].lower().startswith('int') and x[1] != 'id']
def tables():
    c = sqlite3.connect(DBS[0])
    t = [r[0] for r in c.execute("select name from sqlite_master where type='table'")]
    out = dict(SEL)
    for tb in t:
        if tb not in out and 'avatar_id' in [x[1] for x in c.execute(f'pragma table_info({tb})')]:
            if c.execute(f'select count(*) from {tb} where avatar_id=2').fetchone()[0]:
                out[tb] = 'avatar_id=2'
    c.close(); return out
def ex(q, args=()):
    for d in DBS:
        c = sqlite3.connect(d, timeout=30)
        try:
            c.execute(q, args); c.commit()
        finally:
            c.close()
want = sys.argv[1].split(',') if len(sys.argv) > 1 and sys.argv[1] else None
skip = os.environ.get('SKIP_TABLES', '').split(',')
svcs = sys.argv[2].split(',') if len(sys.argv) > 2 else ['L', 'D', 'Q', 'RD']
for tb, where in tables().items():
    if want and tb not in want: continue
    if tb in skip: continue
    for col in cols(tb):
        if tb == 'players' and col in ('state', 'penalty'): continue
        c = sqlite3.connect(DBS[0]); old = c.execute(f'select id, {col} from {tb} where {where}').fetchall(); c.close()
        if not old or all(v is None for _, v in old): continue
        for s in svcs:
            port, fl, sends = BUNDLES[s]
            try:
                ex(f'update {tb} set {col}=NULL where {where}')
            except sqlite3.IntegrityError:
                print('SKIP ', tb, col, 'NOT NULL', flush=True); break
            a = [RUN, f'nf-{tb}-{col}-{s}', port, fl]
            for x in sends: a += ['--send', x]
            try:
                out = subprocess.run(['bash'] + a, capture_output=True, text=True, env={**os.environ, 'WAIT': '2', 'DBN': '6'}).stdout
            finally:
                for i, v in old: ex(f'update {tb} set {col}=? where id=?', (v, i))
            ok = 'reply differences 0' in out and 'tables differing: 0' in out
            print(('OK   ' if ok else 'CHECK'), tb, col, s, '' if ok else out.strip().replace('\n', ' | ')[:500], flush=True)
print('NFDONE')
