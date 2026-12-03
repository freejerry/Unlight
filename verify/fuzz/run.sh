#!/bin/bash
# run.sh NAME SNAPSHOT [difffuzz args...] : fresh stacks from SNAPSHOT, fuzz, then compare databases
name=$1; snap=$2; shift 2
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
(./stack.sh up ruby $snap & ./stack.sh up ruby2 $snap & ./stack.sh up rust $snap & wait)
sleep 2
mkdir -p /tmp/fz/runs/$name
python3 difffuzz.py --out /tmp/fz/runs/$name/steps.jsonl "$@" > /tmp/fz/runs/$name/progress.txt 2>&1
sleep 1
for s in ruby ruby2 rust; do ./stack.sh down $s; done
cp /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/runs/$name/ruby.db
cp /tmp/fz/ruby2/server/data/game_dev2.db /tmp/fz/runs/$name/ruby2.db
cp /tmp/fz/rustdb/game.db /tmp/fz/runs/$name/rust.db
python3 dbdiff.py /tmp/fz/runs/$name/ruby.db /tmp/fz/runs/$name/rust.db /tmp/fz/runs/$name/ruby2.db --show 8 > /tmp/fz/runs/$name/dbdiff.txt
mkdir -p /tmp/fz/runs/$name/logs; cp /tmp/fz/ruby/server/bin/pids/*.log /tmp/fz/runs/$name/logs/ 2>/dev/null; cp /tmp/fz/logs/rust-*.out /tmp/fz/runs/$name/logs/
tail -1 /tmp/fz/runs/$name/progress.txt; tail -1 /tmp/fz/runs/$name/dbdiff.txt
