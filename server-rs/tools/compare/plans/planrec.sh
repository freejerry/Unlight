#!/bin/bash
# planrec.sh SEED "FXB env" SCRIPT.json OUT.json [wait]: fresh seeded Ruby stage pr, fx-battle fixture, scripted probe duel recorded as a plan.
SEED=$1; ENVS=$2; SCRIPT=$3; OUT=$4; W=${5:-25}
N=${STAGE:-pr}; OFF=${OFF:-6800}; GW=${GW:-4431}
DB=/tmp/accept/$N/app/server/data/game_dev2.db
if [ -n "$REUSE" ]; then sqlite3 -cmd '.timeout 10000' $DB ".restore /tmp/accept/plans/$N-snap.db"; MP=$(grep -o '127.0.0.1:[0-9]*' /tmp/accept/$N/app/server/src/db_config.rb | head -1 | cut -d: -f2); python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; echo $SEED > /tmp/claude-0/qd/seed
else
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
echo $SEED > /tmp/claude-0/qd/seed
MODE=ruby RUNPY=/tmp/claude-0/qd/ls/tools/legacy-server/run.py /tmp/accept/sop.sh $N $OFF $GW "--playtest-user btl" "" > /tmp/accept/planrec-stage.log 2>&1
(cd /tmp/accept/$N/app/server && env $ENVS UNLIGHT_LEGACY_STAGE="$PWD" bundle exec ruby /tmp/accept/fx-battle.rb /tmp/fe-latest/tools/legacy-server/isolated_server btl) 2>&1 | tail -6
[ -n "$PSQL" ] && sqlite3 -cmd ".timeout 10000" $DB "$PSQL"
[ -n "$PSQL" ] && { MP=$(grep -o '127.0.0.1:[0-9]*' /tmp/accept/$N/app/server/src/db_config.rb | head -1 | cut -d: -f2); python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$MP));s.send(b'flush_all\r\n');s.recv(10)"; }
sqlite3 $DB ".backup /tmp/accept/plans/$N-snap.db"
fi
rm -f /tmp/claude-0/qd/foedmg; [ -n "$FOEDMG" ] && echo -n "$FOEDMG" > /tmp/claude-0/qd/foedmg
INV=$(sqlite3 $DB "select id from avatar_quest_inventories order by id desc limit 1")
P=/home/user/Unlight/server-rs/target/release/unlight-probe
S="--send cs_quest_start=$INV;1 --send cs_quest_next_land=$INV;1;${LAND:-1}"
$P --auth 127.0.0.1:$((12001+OFF)) --data 127.0.0.1:$((12005+OFF)) --quest --autoplay --wait $W --pace 2 --user btlq --pass "$(cat /tmp/accept/pw-file)" $PX --duel-script $SCRIPT --plan-out $OUT $S > ${OUT%.json}.txt 2>&1
echo "recorded $(grep -c '^[a-z]' ${OUT%.json}.txt) lines"
rm -f /tmp/claude-0/qd/foedmg
