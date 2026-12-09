#!/bin/bash
# d43strace.sh: pvpclose with one pair (fz0100/fz0101, 60 steps) on the main stacks, strace on Rust's Game process
cd /tmp/fz/work
( for i in $(seq 1 120); do pid=$(pgrep -f "unlight-server --service game --db /tmp/fz/rustdb/"); [ -n "$pid" ] && break; sleep 0.5; done
  strace -f -tt -e trace=accept4,accept,read,recvfrom,close,shutdown,epoll_ctl -p $pid -o /tmp/fz/runs/d43.strace ) &
sleep 1
./pvpwatch_main.sh d43s /tmp/fz/pvp.db 100-101 60 77
for db in ruby ruby2 rust; do echo "$db: $(sqlite3 /tmp/fz/runs/d43s/$db.db 'select id,free_duel_count from avatars where id between 102 and 103' | tr '\n' ' ')"; done
pkill -f "strace -f -tt -e trace=accept4" ; true
