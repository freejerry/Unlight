#!/bin/bash
# d42strace.sh: D42 with strace on Rust's Match process (writes and closes on the creator's socket)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; ./stack.sh down rust; ./stack.sh up rust /tmp/fz/seed4_nb.db >/dev/null; sleep 1
pid=$(pgrep -f "unlight-server --service match --db /tmp/fz/rustdb/")
strace -f -tt -e trace=write,writev,sendto,sendmsg,close,shutdown,read,recvfrom,epoll_wait,epoll_ctl -p $pid -o /tmp/fz/runs/d42.strace &
sp=$!; sleep 1
MR_HOST=logout MR_HOST_DELAY=0.002 MR_DEBUG=1 MR_BASES=14000,14000,14000 timeout 200 python3 matchrace.py 30 1 2 1 0 2>&1 | grep "creator\|sent at"
kill $sp; ./stack.sh down rust
