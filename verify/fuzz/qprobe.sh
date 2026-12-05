#!/bin/bash
# qprobe.sh SNAP STACK BASE DB USER MAP TIME N
cd /tmp/fz/work; ./stack.sh down $2; ./stack.sh up $2 $1 >/dev/null
python3 qprobe.py $3 $5 $6 $7 $8
sleep 1; sqlite3 $4 "select id,quest_id,status,find_at from avatar_quest_inventories order by id desc limit $8"
./stack.sh down $2
