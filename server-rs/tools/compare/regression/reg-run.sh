#!/bin/bash
# reg-run.sh K: run stream K (reg-K.sh) from the entry after the last "## n/N done" in reg-K.out. Must run as a harness background task: setsid/nohup jobs die when the container is reclaimed at turn end.
K=$1; n=$(grep -o '^## [0-9]*/' /tmp/accept/reg-$K.out | tail -n 1 | tr -dc 0-9); n=${n:-0}
{ sed -n 1,3p /tmp/accept/reg-$K.sh; sed -n "$((n+4)),\$p" /tmp/accept/reg-$K.sh; } > /tmp/accept/reg-$K-resume.sh
bash /tmp/accept/reg-$K-resume.sh
