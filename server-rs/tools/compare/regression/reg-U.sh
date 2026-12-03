#!/bin/bash
# stream U: the seven checks the frontend fixed in b276613, on Rust
cd /tmp/accept; for f in sop-gen-lib.log sop-lobby-lb.log sop-battle-bt.log; do echo "==== REG U b276613" >> $f; done
./sop-gen.sh 'check_source_library|librarybrowseqa|library-browse-fixture.rb|story' >> /tmp/accept/reg-U.out 2>&1; echo "## 1/7 done" >> /tmp/accept/reg-U.out
./sop-lobby.sh 'refresh|apqa|--refresh-user USER --refresh-password-file PW||--playtest-first-quest' >> /tmp/accept/reg-U.out 2>&1; echo "## 2/7 done" >> /tmp/accept/reg-U.out
./sop-lobby.sh 'questmap|questqa|--quest-user USER --quest-password-file PW|/tmp/accept/questqa.rb|--playtest-first-quest' >> /tmp/accept/reg-U.out 2>&1; echo "## 3/7 done" >> /tmp/accept/reg-U.out
./sop-lobby.sh 'next-turn|qnt|--quest-start-user USERq --quest-start-password-file PW --quest-next-turn|/tmp/accept/mkuser2.rb|' >> /tmp/accept/reg-U.out 2>&1; echo "## 4/7 done" >> /tmp/accept/reg-U.out
UNLIGHT_DUEL_SEED=0 ./sop-lobby.sh 'q3ach|qqa|--quest-start-user USERq --quest-start-password-file PW --quest-complete-q3 --lobby-achievements|/tmp/accept/fx-q3ach.rb|' >> /tmp/accept/reg-U.out 2>&1; echo "## 5/7 done" >> /tmp/accept/reg-U.out
./sop-battle.sh 'feat-replacement|32|FXB_CARDS=635 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-U.out 2>&1; echo "## 6/7 done" >> /tmp/accept/reg-U.out
./sop-battle.sh 'forced-change-before-dice|33|FXB_CARDS=635,21 FXB_DMG=10,0,0 FXB_CLEAR=5 FXB_MAP=6 FXB_QUEST=82 FXB_SEED=29' >> /tmp/accept/reg-U.out 2>&1; echo "## 7/7 done" >> /tmp/accept/reg-U.out
echo REGDONE >> /tmp/accept/reg-U.out
