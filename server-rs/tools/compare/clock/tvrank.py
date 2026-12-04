# tvrank.py: Data cs_request_ranking_list of the chara vote ranking (kind 5), shown only while
# Time.now.utc < CHARA_VOTE_RANKING_HIDE_TIME (2014-04-28), with both clocks pinned around that edge.
import subprocess, sqlite3, os, datetime as dt
DBS = ['/tmp/accept/cr/app/server/data/game_dev2.db', '/tmp/accept/cx/app/server/data/game_dev2.db']
RUN = '/home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh'
sq = "delete from total_chara_vote_rankings;"
for i in range(12):
    sq += f"insert into total_chara_vote_rankings (avatar_id, name, point, avatar_item_id, server_type, created_at, updated_at) values ({i + 1}, 'chara{i}', {(i * 37) % 11 * 10}, {400 + i}, 0, '2014-01-01 00:00:00.000000', '2014-01-01 00:00:00.000000');"
for d in DBS:
    c = sqlite3.connect(d, timeout=30); c.executescript(sq); c.commit(); c.close()
bad = 0
for k, T in enumerate([dt.datetime(2014, 4, 27, 23, 59, 59, 999999), dt.datetime(2014, 4, 28), dt.datetime(2013, 1, 1, 12), dt.datetime(2026, 12, 4)]):
    subprocess.run(['bash', '-c', 'R=$(sed -n "s/.*MEMCACHE_CONFIG = .127.0.0.1:\\([0-9]*\\).*/\\1/p" /tmp/accept/cr/app/server/src/db_config.rb); for p in $R 19911; do echo flush_all | nc -q1 127.0.0.1 $p >/dev/null; done'])
    open('/tmp/accept/clock/now', 'w').write(str(int((T - dt.datetime(1970, 1, 1)).total_seconds()) * 1000000 + T.microsecond))
    out = subprocess.run(['bash', RUN, f'tv{k}', '3', '', '--send', 'cs_request_ranking_list=5;0;10;0', '--send', 'cs_request_ranking_list=5;3;4;0',
                          '--send', 'cs_request_ranking_list=5;20;5;0', '--send', 'cs_request_ranking_list=5;0;10;1'],
                         capture_output=True, text=True, env={**os.environ, 'DBN': '12', 'DBCMP_TIME': '1'}).stdout
    open('/tmp/accept/clock/now', 'w').close()
    ok = 'reply differences 0' in out and 'tables differing: 0' in out
    bad += not ok
    print(T, 'OK' if ok else 'CHECK', out.strip().replace('\n', ' | ')[:900], flush=True)
print('bad', bad)
