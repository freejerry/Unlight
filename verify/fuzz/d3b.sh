#!/bin/bash
# d3b.sh BIN: D3b repro (Lobby cs_create_avatar missing invite_code) on fresh alt stacks with BIN
export FZ_BASES=16000,17000,18000 FZ_RSBIN=$1
cd /tmp/fz/work
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/seed4.db >/dev/null; done
timeout 120 python3 repro.py fz0251 lobby "raw:00026e6e000531352c3130000131 10" 2>&1 | tail -30
