#!/bin/bash
# bootmc.sh: start the three stacks while their memcached (11211, 11212, 11215) is stopped; after the start list which
# services listen and try an Auth + Lobby login; memcached is started again at the end
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212 11215; do pkill -f "memcached .*-p $p( |$)"; done
while pgrep -f "memcached .*-p 1121[125]( |$)" >/dev/null; do sleep 0.1; done
for s in ruby ruby2 rust; do FZ_NO_MC=1 timeout 90 ./stack.sh up $s /tmp/fz/seed4_nb.db >/dev/null & done; wait
sleep 3
for x in ruby:13000 rust:14000 ruby2:15000; do IFS=: read nm b <<< "$x"
  up=""; for o in 1 2 3 5 6 7 8 9 10 11 12 13 20; do (echo > /dev/tcp/127.0.0.1/$((b+o))) 2>/dev/null && up="$up $o"; done
  echo "$nm listening:$up"
  python3 - $b <<'P'
import sys; sys.path.insert(0, '/tmp/fz/work')
from fuzzlib import *
b = int(sys.argv[1])
try:
    uid, key, ac, _ = auth_login('127.0.0.1', b, 'fz0020', 'pwfz0020'); print('  auth ok uid', uid)
    c, slog, ok = service_login('127.0.0.1', b, 'lobby', uid, key, wait=5)
    print('  lobby login', ok, [m[0] for m in slog][:6] if slog else slog)
except Exception as e:
    print('  error', repr(e)[:200])
P
done
for s in ruby ruby2; do echo "-- $s errors"; grep -h -m1 -A2 "Error\|error" /tmp/fz/logs/$s-*.out 2>/dev/null | head -4 | cut -c1-200; done
for p in 11211 11212 11215; do memcached -u root -p $p -d; done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
