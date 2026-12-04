#!/bin/bash
export FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/raid.db >/dev/null; done
python3 bcast.py ${1:-40} ${2:-30} ${3:-15} ${4:-1}
