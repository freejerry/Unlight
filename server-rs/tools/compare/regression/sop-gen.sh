#!/bin/bash
# sop-gen.sh entries "check_script|user|fixture.rb args (after user)|case": fresh stage per entry. STAGE/OFF/GW/MODE env.
N=${STAGE:-lib}; OFF=${OFF:-3700}; GW=${GW:-4404}; L=/tmp/accept/sop-gen-$N.log; : >> $L
for e in "$@"; do
  IFS='|' read -r script user fix c <<< "$e"
  set -- $fix; f=$1; shift
  /tmp/accept/sop.sh $N $OFF $GW "--playtest-user $user" "$f $user $*" > /tmp/accept/sop-$N-stage.log 2>&1
  cd /tmp/fe-latest; timeout 1500 python3 -Bu tools/legacy-web/$script.py --port $GW --user $user --database /tmp/accept/$N/app/server/data/game_dev2.db --password-file /tmp/accept/pw-file --case $c --screens /tmp/accept/proof/sop/$N-$script-$c $XARGS > /tmp/accept/sop-$N-$script-$c.log 2>&1
  echo "### $script $c ($fix) exit $? $(tail -1 /tmp/accept/sop-$N-$script-$c.log | cut -c1-200)" >> $L
done
echo ALLDONE >> $L
