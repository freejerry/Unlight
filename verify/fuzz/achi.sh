#!/bin/bash
# achi.sh BIN USER SERVICE: Match/Lobby cs_achievement_clear_check right after login on fresh alt stacks from raid.db
# usage: achi.sh BIN USER SERVICE STEP...  (av0045 holds event achievements 288/429 whose end_at has passed)
export FZ_BASES=16000,17000,18000 FZ_RSBIN=$1
cd /tmp/fz/work
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby3 ruby4 rust2; do ./stack.sh up $s /tmp/fz/raid.db >/dev/null; done
shift; timeout 120 python3 repro.py "$@" 2>&1 | tail -16
