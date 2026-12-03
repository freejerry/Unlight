#!/bin/bash
# hall mutation cases on Rust (MODE=ruby for a baseline): fresh stage per case.
export UNLIGHT_HALLS_MUTATION_PLAYER=hallfixtureqa
N=${STAGE:-hm}; OFF=${OFF:-3600}; GW=${GW:-4403}; L=/tmp/accept/sop-batch2-$N.log; : >> $L
if [ "$MODE" = ruby ]; then export UNLIGHT_LEGACY_STAGE=/tmp/accept/$N/app/server; export RUBYOPT="-r/tmp/fe-latest/tools/legacy-server/lobby-halls-bronze-rng.rb"; fi
for e in "$@"; do
  fix=${e%%|*}; c=${e##*|}
  /tmp/accept/sop.sh $N $OFF $GW "--playtest-user hallfixtureqa" "$fix" > /tmp/accept/sop-$N-stage.log 2>&1
  cd /tmp/fe-latest; timeout 1500 python3 -Bu tools/legacy-web/check_source_hall_mutations.py --port $GW --user hallfixtureqa --database /tmp/accept/$N/app/server/data/game_dev2.db --password-file /tmp/accept/pw-file --chromium /opt/pw-browsers/chromium --case $c --screens /tmp/accept/proof/sop/$N-$c > /tmp/accept/sop-$N-$c.log 2>&1
  echo "### $c ($fix) exit $? $(tail -1 /tmp/accept/sop-$N-$c.log | cut -c1-200)" >> $L
done
echo ALLDONE >> $L
