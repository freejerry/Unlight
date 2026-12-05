#!/bin/bash
# bootdb.sh SNAP: start the three stacks with SNAP as the database (missing file, empty file, random bytes…); stack.sh
# copies SNAP over each stack's database (a missing SNAP leaves the database deleted). Lists the listening services
# and tries an Auth login on each stack
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; snap=$1
for s in ruby ruby2 rust; do ./stack.sh down $s; done
rm -f /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/ruby2/server/data/game_dev2.db /tmp/fz/rustdb/game.db
for s in ruby ruby2 rust; do timeout 90 ./stack.sh up $s $snap >/dev/null 2>&1 & done; wait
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
except Exception as e:
    print('  error', repr(e)[:160])
P
done
ls -la /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/rustdb/game.db 2>&1 | cut -c1-120
echo "-- rust auth log"; sed "s/\x1b\[[0-9;]*m//g" /tmp/fz/logs/rust-auth.out | grep -v "^ *[0-9]*:\|^ *at " | head -8 | cut -c1-220
for s in ruby rust; do echo "-- $s"; for f in /tmp/fz/logs/$s-auth.out /tmp/fz/logs/$s-lobby.out; do sed 's/\x1b\[[0-9;]*m//g' $f | grep -m2 -i "error\|panic\|no such\|not a database" | cut -c1-200; done; done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
