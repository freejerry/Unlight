#!/bin/bash
# D7 on the alt stacks with an 8 GB address-space limit on every server process (ulimit -v), so the
# original's 4.29e9-step loop and Rust's matching push loop end in an allocation failure instead of
# exhausting the container. Checks: does a second player's Lobby login get through while it runs,
# and is the Lobby process still there afterwards.
export FZ_BASES=16000,17000,18000 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
(ulimit -v 8000000; ./stack.sh up ruby3 /tmp/fz/seed4.db >/dev/null; ./stack.sh up ruby4 /tmp/fz/seed4.db >/dev/null; ./stack.sh up rust2 /tmp/fz/seed4.db >/dev/null)
timeout 60 python3 repro.py fz0141 lobby "cs_profound_notice_clear -1" 2>&1 | grep -A3 "^>>" | cut -c1-200
for t in 5 30 90 240; do
  sleep $t
  echo "== +${t}s second login:"; timeout 40 python3 repro.py fz0144 lobby "cs_request_shop_info 0" 2>&1 | grep -E "^login|SAME|DIFF" | cut -c1-120
  echo "lobby alive: ruby $(pgrep -fc 'ruby3/server/src/lobby.rb') rust $(pgrep -fc 'service lobby --db /tmp/fz/rustdb2/')"
done
tail -2 /tmp/fz/logs/ruby3-lobby.out | cut -c1-200; tail -2 /tmp/fz/logs/rust2-lobby.out | sed 's/\x1b\[[0-9;]*m//g' | cut -c1-200
