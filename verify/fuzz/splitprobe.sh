#!/bin/bash
# splitprobe.sh SNAP USER CASES...: fresh stacks, then splitprobe.py CASES on ruby, rust, ruby2
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; snap=$1 user=$2; shift 2
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
for sc in "$@"; do echo "== $sc"
  for x in ruby:13000 rust:14000 ruby2:15000; do IFS=: read n b <<< "$x"
    printf '%-6s %s\n' $n "$(timeout 300 python3 splitprobe.py $b $user $sc 2>&1 | tail -1)"; done
done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
