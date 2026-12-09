#!/bin/bash
# racelogin.sh USER TRIALS [SERVICES]: alt stacks from raid.db, then racelogin.py
cd /tmp/fz/work
export FZ_BASES=16000,17000,18000
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214 11216; do printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $p >/dev/null; done
(./stack.sh up ruby3 /tmp/fz/raid.db & ./stack.sh up ruby4 /tmp/fz/raid.db & ./stack.sh up rust2 /tmp/fz/raid.db & wait) >/dev/null
sleep 2
python3 racelogin.py $1 ${3:-lobby,data,quest,chat,match,game,watch,raid,raid-data,raid-rank,raid-chat,global-chat} $2
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
