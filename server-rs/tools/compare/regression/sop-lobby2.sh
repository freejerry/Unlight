#!/bin/bash
# sop-lobby2.sh entries "tag|user|tools/legacy-server fixture.rb args (after user)|check_source_lobby flags (USER, PW)": halls-fixture staged user.
N=${STAGE:-lc}; OFF=${OFF:-4400}; GW=${GW:-4411}; L=/tmp/accept/sop-lobby-$N.log; : >> $L
for e in "$@"; do
  IFS='|' read -r tag user fix flags <<< "$e"
  set -- $fix; f=$1; shift
  /tmp/accept/sop.sh $N $OFF $GW "--playtest-user $user" "$f $user $*" > /tmp/accept/sop-$N-stage.log 2>&1
  flags=${flags//PW//tmp/accept/pw-file}; flags=${flags//USER/$user}
  cd /tmp/fe-latest; timeout 2400 python3 -Bu /tmp/accept/lobby_wait.py --port $GW --database /tmp/accept/$N/app/server/data/game_dev2.db --chromium /opt/pw-browsers/chromium $flags --screens /tmp/accept/proof/sop/$N-$tag > /tmp/accept/sop-$N-$tag.log 2>&1
  echo "### $tag exit $? $(tail -1 /tmp/accept/sop-$N-$tag.log | cut -c1-200)" >> $L
done
echo ALLDONE >> $L
