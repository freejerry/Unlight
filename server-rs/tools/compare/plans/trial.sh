#!/bin/bash
# trial.sh DUELSEED FIRST LAST [wait]: smart-policy probe duels on Rust copies of plans/pr-snap.db, 4 at a time.
DS=$1; A=$2; B=$3; W=${4:-10}
S=/tmp/accept/pr/app/server
cp -f /home/user/Unlight/server-rs/target/release/unlight-server /tmp/accept/unlight-trial
eval $(sed -n 's/^\(CONSTDATA_ENCRYPTKEY\|IMAGEFILE_HASHKEY\) = "\(.*\)"/export UNLIGHT_\1=\2/p' $S/script/constdata_keys.rb)
one() { i=$1; ap=$((21000+i*2)); qp=$((21001+i*2)); db=/tmp/accept/trial/t$i.db
  cp /tmp/accept/plans/pr-snap.db $db; sqlite3 $db "update players set state=0; $TSQL"
  INV=$(sqlite3 $db "select id from avatar_quest_inventories order by id desc limit 1")
  /tmp/accept/unlight-trial --service auth --db $db -p $ap > /tmp/accept/trial/a$i.log 2>&1 & pa=$!
  UNLIGHT_QUEST_TICK_MS=${TICK:-100} UNLIGHT_TIME_SCALE=$((100/${TICK:-100})) UNLIGHT_DUEL_SEED=$DS /tmp/accept/unlight-trial --service quest --db $db -p $qp > /tmp/accept/trial/q$i.log 2>&1 & pq=$!
  for k in $(seq 1 100); do grep -q "Start" /tmp/accept/trial/q$i.log 2>/dev/null && break; sleep 0.3; done
  /home/user/Unlight/server-rs/target/release/unlight-probe --auth 127.0.0.1:$ap --data 127.0.0.1:$qp --quest --autoplay --wait $W --pace 1 --user btlq --pass "$(cat /tmp/accept/pw-file)" --smart /tmp/accept/trial/cards.json --policy-seed ${PSEED:-$i} $PX --plan-out /tmp/accept/trial/t$i.json --send "cs_quest_start=$INV;1" --send "cs_quest_next_land=$INV;1;${LAND:-1}" $PX2 > /tmp/accept/trial/t$i.txt 2>&1
  kill $pa $pq 2>/dev/null; rm -f $db
}
for i in $(seq $A $B); do one $i & [ $(( (i-A+1) % 4 )) -eq 0 ] && wait; done; wait
