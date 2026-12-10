#!/bin/bash
# covchain.sh main|alt TAG DB... : feat-coverage reruns on one stack set, each output runs/TAG-<db>
side=$1; tag=$2; shift 2
for d in "$@"; do b=$(basename $d .db); rm -rf /tmp/fz/runs/$tag-$b; timeout 5400 ./coverrun.sh $d $tag-$b $side > /dev/null 2>&1; echo "$b $(awk '{print $2}' /tmp/fz/runs/$tag-$b/progress.txt | sort | uniq -c | tr '\n' ' ')" >> /tmp/fz/$tag.sum; done
echo END >> /tmp/fz/$tag.sum
