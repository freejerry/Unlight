#!/bin/bash
# run.sh TAG PORTSUFFIX "probe flags" sends...: the same commands on Ruby (cr, 2xxxx+8400) and Rust (cx, +8700) as user $U,
# replies compared by value and raw bytes, then both databases compared table by table.
cd /tmp/accept/cov; P=/home/user/Unlight/server-rs/target/release/unlight-probe; U=${U:-cq}
tag=$1; port=$2; fl=$3; shift 3
for side in "ruby 20401 $((20400+port))" "rust 20701 $((20700+port))"; do set -- $side "$@"; sd=$1; a=$2; d=$3; shift 3
  PROBE_RAW=1 timeout ${TMO:-300} $P --auth 127.0.0.1:$a --data 127.0.0.1:$d $fl --user $U --pass ${PASS:-playpass1} --wait ${WAIT:-3} --pace ${PACE:-1} "$@" > out/$tag-$sd.txt 2>&1 &
done; wait
python3 cmp.py out/$tag-ruby.txt out/$tag-rust.txt
python3 dbcmp.py /tmp/accept/cr/app/server/data/game_dev2.db /tmp/accept/cx/app/server/data/game_dev2.db | grep -v "^same" | tail -${DBN:-30}
