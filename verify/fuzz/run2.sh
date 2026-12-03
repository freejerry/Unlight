#!/bin/bash
# run.sh NAME SNAPSHOT [difffuzz args...] : fresh stacks from SNAPSHOT, fuzz, then compare databases
name=$1; snap=$2; shift 2
cd /tmp/fz/work
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214; do printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $p >/dev/null; done
(./stack.sh up ruby3 $snap & ./stack.sh up ruby4 $snap & ./stack.sh up rust2 $snap & wait)
sleep 2
mkdir -p /tmp/fz/runs/$name
FZ_BASES=16000,17000,18000 python3 difffuzz.py --out /tmp/fz/runs/$name/steps.jsonl "$@" > /tmp/fz/runs/$name/progress.txt 2>&1
sleep 1
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
cp /tmp/fz/ruby3/server/data/game_dev2.db /tmp/fz/runs/$name/ruby.db
cp /tmp/fz/ruby4/server/data/game_dev2.db /tmp/fz/runs/$name/ruby2.db
cp /tmp/fz/rustdb2/game.db /tmp/fz/runs/$name/rust.db
python3 dbdiff.py /tmp/fz/runs/$name/ruby.db /tmp/fz/runs/$name/rust.db /tmp/fz/runs/$name/ruby2.db --show 8 > /tmp/fz/runs/$name/dbdiff.txt
mkdir -p /tmp/fz/runs/$name/logs; cp /tmp/fz/ruby3/server/bin/pids/*.log /tmp/fz/runs/$name/logs/ 2>/dev/null; cp /tmp/fz/logs/rust2-*.out /tmp/fz/runs/$name/logs/
tail -1 /tmp/fz/runs/$name/progress.txt; tail -1 /tmp/fz/runs/$name/dbdiff.txt
