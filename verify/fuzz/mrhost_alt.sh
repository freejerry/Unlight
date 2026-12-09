#!/bin/bash
# mrhost_alt.sh REPS: mrhost.sh on the alt stacks, REPS times each (outcome sets of Rust vs the two Rubies)
cd /tmp/fz/work
for rep in $(seq 1 ${1:-2}); do for h in close exit delete logout; do for d in 0 0.05; do
  n=mra_${h}_${d}_$rep
  MR_HOST=$h MR_HOST_DELAY=$([ $d = 0 ] || echo $d) ./matchrace_alt.sh $n /tmp/fz/seed4_nb.db 30 8 2 $((3000+RANDOM%100)) 0 >/dev/null
  echo "$n: $(tail -1 /tmp/fz/runs/$n/progress.txt)"
done; done; done
