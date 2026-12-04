#!/bin/bash
# d3bseq.sh: D3b as it runs inside regress_alt.sh (after D2 framing and D3a), full messages
cd /tmp/fz/work; export FZ_BASES=16000,17000,18000
up() { for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
  for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
  for s in ruby3 ruby4 rust2; do ./stack.sh up $s $1 >/dev/null; done; }
up /tmp/fz/seed4.db
[ -n "$WITH_D2" ] && timeout 300 python3 framing_probe.py 140 lobby 0,1,4,5,6 >/dev/null 2>&1
[ -n "$WITH_D3A" ] && timeout 120 python3 repro.py fz0130 lobby "raw: 36" >/dev/null 2>&1
timeout 120 python3 repro.py fz0251 lobby "raw:00026e6e000531352c3130000131 10" 2>&1
