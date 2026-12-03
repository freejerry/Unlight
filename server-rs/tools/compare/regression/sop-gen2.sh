#!/bin/bash
# sop-gen2.sh entries "check_script|user|fixture.rb args (after user)|case|extra check args|ENV=V ...": fresh stage per entry.
N=${STAGE:-wp}; OFF=${OFF:-3800}; GW=${GW:-4405}; L=/tmp/accept/sop-gen-$N.log; : >> $L
for e in "$@"; do
  IFS='|' read -r script user fix c xa envs <<< "$e"
  set -- $fix; f=$1; shift
  ( for kv in $envs; do export "$kv"; done
    /tmp/accept/sop.sh $N $OFF $GW "--playtest-user $user" "$f $user $*" > /tmp/accept/sop-$N-stage.log 2>&1 )
  tag=$c$(echo "$xa" | tr -d ' -' | tr -c 'a-z0-9\n' '_')
  cd /tmp/fe-latest; timeout 1500 python3 -Bu tools/legacy-web/$script.py --port $GW --user $user --database /tmp/accept/$N/app/server/data/game_dev2.db --password-file /tmp/accept/pw-file --case $c $xa --screens /tmp/accept/proof/sop/$N-$script-$tag > /tmp/accept/sop-$N-$script-$tag.log 2>&1
  echo "### $script $c $xa ($fix) exit $? $(tail -1 /tmp/accept/sop-$N-$script-$tag.log | cut -c1-200)" >> $L
done
echo ALLDONE >> $L
