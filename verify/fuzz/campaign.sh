#!/bin/bash
# campaign.sh NAME SNAP SEED LO HI [difffuzz args]: run.sh in segments; a segment that stops early
# (original server stalled) is restarted from a fresh snapshot at the next player.
name=$1; snap=$2; seed=$3; lo=$4; hi=$5; shift 5
seg=0
while [ $lo -le $hi ]; do
  /tmp/fz/work/run.sh $name-$seg $snap --seed $seed --players $lo-$hi "$@"
  last=$(grep -o '^fz[0-9]*' /tmp/fz/runs/$name-$seg/progress.txt | tail -1 | sed 's/fz0*//')
  stall=$(grep -o 'at fz[0-9]*' /tmp/fz/runs/$name-$seg/progress.txt | tail -1 | sed 's/at fz0*//')
  if [ -n "$stall" ]; then lo=$((stall+1)); elif [ -n "$last" ]; then lo=$((last+1)); else lo=$((lo+1)); fi
  seg=$((seg+1))
done
echo campaign done
