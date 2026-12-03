#!/bin/bash
# sop-lobby.sh entries "tag|user|check_source_lobby flags (USER, PW placeholders)|optional ruby snippet file": fresh first-quest stage each.
N=${STAGE:-lb}; OFF=${OFF:-4000}; GW=${GW:-4407}; L=/tmp/accept/sop-lobby-$N.log; : >> $L
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
for e in "$@"; do
  IFS='|' read -r tag user flags snip first <<< "$e"
  /tmp/accept/sop.sh $N $OFF $GW "--playtest-user $user $first" "" > /tmp/accept/sop-$N-stage.log 2>&1
  if [ -n "$snip" ]; then (cd /tmp/accept/$N/app/server && UNLIGHT_LEGACY_STAGE="$PWD" bundle exec ruby $snip /tmp/fe-latest/tools/legacy-server/isolated_server $user) >> /tmp/accept/sop-$N-stage.log 2>&1; fi
  flags=${flags//PW//tmp/accept/pw-file}; flags=${flags//USER/$user}
  cd /tmp/fe-latest; timeout 2400 python3 -Bu /tmp/accept/lobby_wait.py --port $GW --database /tmp/accept/$N/app/server/data/game_dev2.db --chromium /opt/pw-browsers/chromium $flags --screens /tmp/accept/proof/sop/$N-$tag > /tmp/accept/sop-$N-$tag.log 2>&1
  echo "### $tag exit $? $(tail -1 /tmp/accept/sop-$N-$tag.log | cut -c1-200)" >> $L
done
echo ALLDONE >> $L
