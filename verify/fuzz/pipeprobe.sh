#!/bin/bash
# pipeprobe.sh SNAP USER "MODE N WAIT"...: fresh stacks, then each pipeprobe.py case on ruby, rust, ruby2 in turn
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; snap=$1 user=$2; shift 2
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
for sc in "$@"; do echo "== $sc"
  for x in ruby:13000 rust:14000 ruby2:15000; do IFS=: read n b <<< "$x"
    printf '%-6s %s\n' $n "$(timeout 300 python3 pipeprobe.py $b $user $sc 2>&1 | tail -1)"; done
done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
