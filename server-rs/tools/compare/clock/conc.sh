#!/bin/bash
# conc.sh TAG PORT FLAGS "A sends" "B sends": cq (A) and cq2 (B) logged in at the same time on Ruby (cr) and on Rust
# (cx); each side's two probes start together. Sends are ' | '-separated. Replies of A and of B compared, then tables.
cd /tmp/accept/cov; P=/home/user/Unlight/server-rs/target/release/unlight-probe
tag=$1; port=$2; fl=$3; A=$4; B=$5
args() { local IFS='|'; for x in $1; do x=$(echo "$x" | xargs); [ -n "$x" ] && printf -- '--send\0%s\0' "$x"; done; }
for side in "ruby 20401 $((20400+10#$port))" "rust 20701 $((20700+10#$port))"; do set -- $side; (
  args "$A" | xargs -0 timeout ${PTO:-120} $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 $fl --user ${UA:-cq} --pass playpass1 --wait ${WAIT:-4} --pace ${PACE:-1} > out/$tag-a-$1.txt 2>&1 &
  sleep ${DELAY_B:-0.5}; args "$B" | xargs -0 timeout ${PTO:-120} $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 $fl --user ${UB:-cq2} --pass playpass1 --wait ${WAIT:-4} --pace ${PACE:-1} > out/$tag-b-$1.txt 2>&1 &
wait ) & done; wait
echo "A: $(python3 cmp.py out/$tag-a-ruby.txt out/$tag-a-rust.txt | tail -1) B: $(python3 cmp.py out/$tag-b-ruby.txt out/$tag-b-rust.txt | tail -1)"
python3 dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | grep -v "^same" | cut -c1-400 | tail -${DBN:-8}
