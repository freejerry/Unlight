#!/bin/bash
# mcprobe.sh SNAP USER SCRIPT...: fresh stacks, then each SCRIPT (mcprobe.py) on ruby, rust, ruby2 in turn
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; snap=$1 user=$2; shift 2
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for s in ruby ruby2 rust; do ./stack.sh up $s $snap >/dev/null; done
sleep 2
for sc in "$@"; do
  echo "== $sc"
  for x in ruby:13000:11211 rust:14000:11215 ruby2:15000:11212; do IFS=: read n b p <<< "$x"
    printf '%-6s %s\n' $n "$(python3 mcprobe.py $b $p $user "$sc" 2>&1 | tail -1)"; done
done
for p in 11211 11212 11215; do pgrep -f "memcached .*-p $p( |$)" >/dev/null || memcached -u root -p $p -d; done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
