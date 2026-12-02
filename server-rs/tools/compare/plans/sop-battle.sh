#!/bin/bash
# sop-battle.sh entries "case|duel seed|FXB_ env assignments|extra check args": fresh stage, fx-battle.rb fixture, check_source_battle on Rust (MODE=ruby + RUNPY for seeded Ruby).
N=${STAGE:-bt}; OFF=${OFF:-4800}; GW=${GW:-4415}; L=/tmp/accept/sop-battle-$N.log; : >> $L
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile
for e in "$@"; do
  IFS='|' read -r c seed envs xa <<< "$e"
  echo $seed > /tmp/claude-0/qd/seed
  UNLIGHT_DUEL_SEED=$seed /tmp/accept/sop.sh $N $OFF $GW "--playtest-user btl" "" > /tmp/accept/sop-$N-stage.log 2>&1
  (cd /tmp/accept/$N/app/server && env $envs UNLIGHT_LEGACY_STAGE="$PWD" bundle exec ruby /tmp/accept/fx-battle.rb /tmp/fe-latest/tools/legacy-server/isolated_server btl) 2>&1 | tail -2 >> /tmp/accept/sop-$N-stage.log
  [ -n "$PSQL" ] && sqlite3 -cmd ".timeout 10000" /tmp/accept/$N/app/server/data/game_dev2.db "$PSQL"
  cd /tmp/fe-latest; timeout 2400 python3 -Bu tools/legacy-web/check_source_battle.py --port $GW --database /tmp/accept/$N/app/server/data/game_dev2.db --user btlq --password-file /tmp/accept/pw-file --chromium /opt/pw-browsers/chromium --case $c $xa --screens /tmp/accept/proof/sop/$N-$c > /tmp/accept/sop-$N-$c.log 2>&1
  echo "### $c exit $? $(grep -h 'battle fixture' /tmp/accept/sop-$N-stage.log | tail -1 | cut -c1-120) :: $(tail -1 /tmp/accept/sop-$N-$c.log | cut -c1-160)" >> $L
done
echo ALLDONE >> $L
