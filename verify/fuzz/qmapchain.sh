#!/bin/bash
# qmapchain.sh SNAP TAG RANGES...: questwin.sh over quest-map snapshots, one range after another (alt stacks)
export FZ_RSBIN=/tmp/fz/rs_new37_target/release/unlight-server FZ_LOGIC=1
snap=$1; tag=$2; shift 2
for r in "$@"; do ./questwin.sh $tag-$r $snap $r 100 9 > /dev/null 2>&1; echo "== $r"; grep -c same /tmp/fz/runs/$tag-$r/progress.txt; grep -v same /tmp/fz/runs/$tag-$r/progress.txt; tail -3 /tmp/fz/runs/$tag-$r/dbdiff.txt; done
