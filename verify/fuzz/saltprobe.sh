#!/bin/bash
# saltprobe.sh: players.salt NULL for fz0000..fz0009, auth on ruby/rust/ruby2
cd /tmp/fz/work; snap=/tmp/fz/null_salt.db; cp /tmp/fz/seed4_nb.db $snap; sqlite3 $snap "${SALTSQL:-update players set salt=NULL where id between 2 and 11}"
for s in ruby ruby2 rust; do ./stack.sh down $s; ./stack.sh up $s $snap >/dev/null; done; sleep 2
echo ruby; timeout 30 python3 -u saltprobe.py 13000 /tmp/fz/ruby/server/data/game_dev2.db fz0000
echo rust; timeout 30 python3 -u saltprobe.py 14000 /tmp/fz/rustdb/game.db fz0000
echo ruby2; timeout 30 python3 -u saltprobe.py 15000 /tmp/fz/ruby2/server/data/game_dev2.db fz0000
grep -h "fatal\|auth_" /tmp/fz/ruby/server/bin/pids/AUTH_SV13001.log | cut -c1-220 | tail -4
for s in ruby ruby2 rust; do ./stack.sh down $s; done
