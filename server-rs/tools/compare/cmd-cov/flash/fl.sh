#!/bin/bash
# fl.sh DIR "cmd" ...: append commands to a running flreplay session and wait until they ran.
D=$1; shift
for c in "$@"; do echo "$c" >> $D/cmd.txt; done
n=$(wc -l < $D/cmd.txt)
for i in $(seq 1 600); do [ $(grep -c "^done\|^error" $D/driver.log) -ge $n ] && break; sleep 1; done
grep "^error" $D/driver.log | tail -2
