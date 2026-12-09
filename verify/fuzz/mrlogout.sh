#!/bin/bash
# mrlogout.sh [STACKS]: D42 repro. A room creator does MRL_HOST (default logout; also delete/exit/close) 2/5/10/20 ms
# (MRL_DELAYS) after two joiners send cs_room_join (rule 0, 4 rooms, players fz0030.. of seed4_nb.db, one stack at a
# time, three passes); prints the per-room outcomes (joiners and creator) counted, per stack and delay
cd /tmp/fz/work
for d in ${MRL_DELAYS:-0.002 0.005 0.01 0.02}; do for st in ${1:-13000:ruby 14000:rust}; do b=${st%%:*} s=${st##*:}
  echo "== $s delay $d"
  MR_HOST=${MRL_HOST:-logout} MR_HOST_DELAY=$d timeout 300 ./mrdbg.sh /tmp/fz/seed4_nb.db $b $s 30 4 2 0 > /tmp/fz/runs/mrl_$s.txt 2>&1
  grep -o '{"room".*' /tmp/fz/runs/mrl_$s.txt | sed 's/"room": [0-9]*, //' | sort | uniq -c
done; done
