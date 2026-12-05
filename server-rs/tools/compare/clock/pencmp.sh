#!/bin/bash
# pencmp.sh: cq logs in to the Lobby with players columns set per case (penalty lock/warn/comeback/NULL, state NULL
# ...) on the clock stage; replies and tables compared, the row restored after each case. CASES overrides the list
# ("tag:SQL-assignments" separated by spaces, no spaces inside).
cd /home/user/Unlight/server-rs/tools/compare/cmd-cov
for c in ${CASES:-p0:penalty=0 p1:penalty=1 p128:penalty=128 p129:penalty=129 p16384:penalty=16384 p16385:penalty=16385 p2:penalty=2 p4:penalty=4 pm1:penalty=-1 pnull:penalty=NULL snull:state=NULL s1:state=1 s2:state=2 s3:state=3 bothnull:state=NULL,penalty=NULL}; do
  tag=${c%%:*}; set=${c#*:}
  for d in cr cx; do sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "update players set $set where id=2"; done
  echo "== $tag: $(WAIT=3 bash run.sh pen-$tag 2 "--lobby" --send cs_request_avater_info --send cs_avatar_update_check 2>&1 | tr '\n' ' ' | cut -c1-400)"
  for d in cr cx; do sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "select '$d', quote(penalty), quote(state) from players where id=2; update players set penalty=0, state=0 where id=2"; done
done
