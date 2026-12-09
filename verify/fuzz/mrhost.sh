#!/bin/bash
# mrhost.sh: Match room join races while the room's creator closes its socket, exits, deletes the room or logs out
# at the same instant (MR_HOST), and 50 ms later (MR_HOST_DELAY); main stacks, 8 rooms x 2 joiners each
cd /tmp/fz/work
for h in none close exit delete logout; do for d in "" 0.05; do
  [ $h = none ] && [ -n "$d" ] && continue
  echo "== host=$h delay=${d:-0}"
  MR_HOST=$([ $h = none ] || echo $h) MR_HOST_DELAY=$d ./matchrace.sh mrh_${h}_${d:-0} /tmp/fz/seed4_nb.db 30 8 2 $((3000+RANDOM%100)) 0 | tail -1
  grep -c DIFF /tmp/fz/runs/mrh_${h}_${d:-0}/progress.txt
done; done
