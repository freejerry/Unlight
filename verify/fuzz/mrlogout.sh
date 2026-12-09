#!/bin/bash
# mrlogout.sh [STACKS]: D42 repro. A room creator sends logout 2/5/10/20 ms after two joiners send cs_room_join (rule 0,
# 4 rooms, players fz0030.. of seed4_nb.db, one stack at a time); prints what the creator received, per stack and delay
cd /tmp/fz/work
for d in 0.002 0.005 0.01 0.02; do for st in ${1:-"13000:ruby 14000:rust"}; do b=${st%%:*} s=${st##*:}
  echo "== $s delay $d: $(MR_HOST=logout MR_HOST_DELAY=$d timeout 300 ./mrdbg.sh /tmp/fz/seed4_nb.db $b $s 30 4 2 0 2>&1 | grep 'creator fz' | sed 's/.*creator fz[0-9]* //; s/(.info., .[^)]*)/info/g; s/, \[(.id., .<RID>.)\]//g' | sort | uniq -c | tr '\n' ' ')"
done; done
