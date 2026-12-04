#!/bin/bash
# dl.sh NAME "ARGS" "CMD1" "CMD2": same account logged in twice on Ruby (8400) and Rust (8700); first connection sends CMD1 after the second logged in.
P=/home/user/Unlight/server-rs/target/release/unlight-probe; N=$1; A=$2; C1=$3; C2=$4; D=/tmp/accept/cov/dl
for o in 8400 8700; do
  AA=$(echo "$A" | sed "s/{o}/$o/g; s/{p\([0-9]*\)}/\$((\1+$o))/g"); AA=$(eval echo "$AA")
  $P --auth 127.0.0.1:$((12001+o)) $AA --user cq2 --pass playpass1 --wait 10 --pace 6 --send "$C1" > $D/$N-1-$o.txt 2>&1 &
  sleep 3
  $P --auth 127.0.0.1:$((12001+o)) $AA --user cq2 --pass playpass1 --wait 3 --pace 1 --send "$C2" > $D/$N-2-$o.txt 2>&1
  wait
done
for k in 1 2; do
  if diff <(sed 1,/login_cert/d $D/$N-$k-8400.txt | grep -v "msg =\|hash_key\|keep_alive") <(sed 1,/login_cert/d $D/$N-$k-8700.txt | grep -v "msg =\|hash_key\|keep_alive") > $D/$N-$k.diff; then echo "$N conn$k same ($(grep -c '^sc' $D/$N-$k-8400.txt) sc)"; else echo "$N conn$k DIFF"; head -20 $D/$N-$k.diff; fi
done
