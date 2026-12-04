# admclock.py: the admin scripts whose result depends on today's date (update_ranking's week and day starts,
# extend_limit / extend_parts_limit / extend_sale_limit's "since yesterday") on Ruby and Rust with both clocks pinned
# (RUBYOPT clock-file.rb, UNLIGHT_CLOCK_FILE) at day and week edges, time columns set around those edges.
import subprocess, os, datetime as dt
ADM = '/home/user/Unlight/server-rs/tools/compare/admin/adm.sh'
CLOCK = '/tmp/accept/clock/admnow'
EP = dt.datetime(1970, 1, 1)
env = {**os.environ, 'RUBYOPT': '-r/home/user/Unlight/server-rs/tools/compare/clock/clock-file.rb',
       'UL_CLOCK_FILE': CLOCK, 'UNLIGHT_CLOCK_FILE': CLOCK}
def f(t): return t.strftime('%Y-%m-%d %H:%M:%S.%f')
Ts = [dt.datetime(2026, 12, 6, 0, 0, 0), dt.datetime(2026, 12, 5, 23, 59, 59, 999999), dt.datetime(2026, 12, 7, 0, 0, 0, 1),
      dt.datetime(2027, 1, 1, 0, 0, 0), dt.datetime(2028, 2, 29, 12, 0, 0), dt.datetime(2026, 12, 4, 15, 30, 0)]
bad = 0
for i, T in enumerate(Ts):
    y0 = dt.datetime.combine((T - dt.timedelta(days=1)).date(), dt.time())  # Time.utc(yesterday)
    offs = [-2, -1, -0.000001, 0, 0.000001, 1, 3600, -86400]
    prep = ''
    for k, o in enumerate(offs):
        t = y0 + dt.timedelta(seconds=o)
        prep += f"update part_inventories set end_at='{f(t)}' where id % 8 = {k};"
        prep += f"update avatars set sale_limit_at='{f(t)}' where id % 8 = {k};"
        prep += f"update item_inventories set use_at='{f(t)}' where id % 8 = {k};"
        prep += f"update players set login_at='{f(T + dt.timedelta(days=-k, seconds=o))}' where id % 8 = {k};"
    with open(CLOCK, 'w') as fh: fh.write(str(int((T - EP).total_seconds()) * 1000000 + T.microsecond))
    for name, rb, rs, inp in [('rank', 'update_ranking.rb', 'update-ranking', ''), ('ext', 'extend_limit.rb', 'extend-limit', 'y\\n3\\n'),
                              ('extp', 'extend_parts_limit.rb', 'extend-parts-limit', 'y\\n2\\n'), ('exts', 'extend_sale_limit.rb', 'extend-sale-limit', 'y\\n5\\n')]:
        subprocess.run(['bash', '-c', 'echo flush_all | nc -q1 127.0.0.1 33711 >/dev/null; echo flush_all | nc -q1 127.0.0.1 33712 >/dev/null'])
        out = subprocess.run(['bash', ADM, f'ck{i}{name}', rb, rs, inp, prep], capture_output=True, text=True, env=env).stdout
        ok = 'tables differ: 0' in out and 'SCHEMA' not in out
        bad += not ok
        print(i, f(T), name, 'OK' if ok else 'CHECK', out.strip().replace('\n', ' | ')[:800], flush=True)
    open(CLOCK, 'w').close()
print('bad', bad)
