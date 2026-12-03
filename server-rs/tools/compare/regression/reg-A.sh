#!/bin/bash
# full regression stream A on Rust with the latest frontend
cd /tmp/accept
./sop-battle.sh 'move-heal|32|FXB_DMG=1,0,0 FXB_SEED=0' >> /tmp/accept/reg-A.out 2>&1; echo "## 1/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'opponent-hover|32|FXB_SEED=0' >> /tmp/accept/reg-A.out 2>&1; echo "## 2/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'forced-change|32|FXB_CARDS=21,82 FXB_SEED=0 FXB_DMG=6,0,0' >> /tmp/accept/reg-A.out 2>&1; echo "## 3/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'counter-guard|9|FXB_CARDS=82 FXB_SEED=0' >> /tmp/accept/reg-A.out 2>&1; echo "## 4/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'presentation|0|FXB_CLEAR=1 FXB_MAP=2 FXB_QUEST=4 FXB_SEED=22 FXB_DMG=1,0,0' >> /tmp/accept/reg-A.out 2>&1; echo "## 5/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'feat-replacement|32|FXB_CARDS=635 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 6/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'voluntary-change|32|FXB_CARDS=635,21 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 7/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'bench-hover|32|FXB_CARDS=635,21 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 8/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'borrower-change|33|FXB_CARDS=635,21 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 9/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'forced-change-before-dice|33|FXB_CARDS=635,21 FXB_DMG=10,0,0 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 10/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'right-reserve-change|32|FXB_CARDS=635,21,31 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-A.out 2>&1; echo "## 11/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'catalog-opponent-hover|32|FXB_CLEAR=209 FXB_MAP=210 FXB_QUEST=2' >> /tmp/accept/reg-A.out 2>&1; echo "## 12/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'memoryland-opponent-hover|32|FXB_CLEAR=2010 FXB_MAP=2011 FXB_QUEST=21047' >> /tmp/accept/reg-A.out 2>&1; echo "## 13/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'memoryland-ordinary-opponent-hover|32|FXB_CLEAR=2010 FXB_MAP=1 FXB_QUEST=1 FXB_SEED=0' >> /tmp/accept/reg-A.out 2>&1; echo "## 14/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'multi-opponent-hover|32|FXB_EXP=2000 FXB_CLEAR=35 FXB_MAP=36 FXB_QUEST=970 FXB_SEED=1' >> /tmp/accept/reg-A.out 2>&1; echo "## 15/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'eased-condition|9|FXB_CARDS=3 FXB_WEAPON=1 FXB_SEED=0' >> /tmp/accept/reg-A.out 2>&1; echo "## 16/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'skill|16|FXB_SEED=0|--plan /tmp/accept/q1-stock-smash.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 17/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'combat-heal|4|FXB_CARDS=23 FXB_DMG=2,0,0|--plan /tmp/accept/plans/combat-heal.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 18/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'event-heal|3|FXB_CARDS=24 FXB_DMG=1,0,0 FXB_EVENT=37:1|--plan /tmp/accept/plans/event-heal.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 19/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'event-chance|3|FXB_CARDS=3 FXB_EVENT=36:0|--plan /tmp/accept/plans/event-chance.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 20/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q1-stock-reshuffle|0|FXB_CARDS=2001 FXB_GEAR=208|--plan /tmp/accept/plans/stock-reshuffle.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 21/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q1-mixed-passive-rows|0|FXB_CARDS=2001 FXB_GEAR=208|--plan /tmp/accept/plans/mixed-passive.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 22/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q1-multirow-hand|0|FXB_CARDS=2001 FXB_GEAR=208|--plan /tmp/accept/plans/multirow.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 23/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q1-own-chance-reshuffle|0|FXB_CARDS=2001 FXB_GEAR=208 FXB_EVENT=36:1|--plan /tmp/accept/plans/own-chance.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 24/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'multi-opponent-knockout|6|FXB_CARDS=30 FXB_EXP=2000 FXB_CLEAR=35 FXB_MAP=36 FXB_QUEST=970 FXB_SEED=1|--plan /tmp/accept/plans/q970-knockout.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 25/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q819-feat496|85|FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,3 FXB_QUEST=819 FXB_ENERGY=7|--plan /tmp/accept/plans/q819-plan.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 26/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q817-opening-hover|6|FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,0 FXB_QUEST=817 FXB_ENERGY=7|--plan /tmp/accept/plans/q817-plan.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 27/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q817-opponents|6|FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,0 FXB_QUEST=817 FXB_ENERGY=7|--plan /tmp/accept/plans/q817-plan.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 28/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q817-terminal|6|FXB_CARDS=30,10,40 FXB_EXP=2000 FXB_BOSS=29,55,0 FXB_QUEST=817 FXB_ENERGY=7|--plan /tmp/accept/plans/q817-term-plan.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 29/30 done" >> /tmp/accept/reg-A.out
./sop-battle.sh 'q20855-passive-rows|2|FXB_CARDS=30 FXB_MAP=300 FXB_QUEST=20855 FXB_EX=123|--plan /tmp/accept/plans/q20855-passive.json' >> /tmp/accept/reg-A.out 2>&1; echo "## 30/30 done" >> /tmp/accept/reg-A.out
echo REGDONE >> /tmp/accept/reg-A.out
