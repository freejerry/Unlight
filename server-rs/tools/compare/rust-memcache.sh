#!/bin/bash
# Sourced by the compare scripts: the Rust services keep CACHE in a memcached server of their
# own (as the Ruby servers do in theirs), on port ${RUST_MC_PORT:-11411}. Started when missing.
RUST_MC_PORT=${RUST_MC_PORT:-11411}
if ! (exec 3<>/dev/tcp/127.0.0.1/$RUST_MC_PORT) 2>/dev/null; then
  # In a subshell, so that a later `wait` of the sourcing script does not wait for it.
  (setsid nohup memcached -u root -l 127.0.0.1 -p $RUST_MC_PORT -U 0 -m 64 > /dev/null 2>&1 &)
  for i in $(seq 1 20); do (exec 3<>/dev/tcp/127.0.0.1/$RUST_MC_PORT) 2>/dev/null && break; sleep 0.1; done
fi
# Each run starts from an empty cache, as the Ruby side does.
python3 -c "import socket;s=socket.create_connection(('127.0.0.1',$RUST_MC_PORT));s.send(b'flush_all\r\n');s.recv(10)"
export UNLIGHT_MEMCACHE=127.0.0.1:$RUST_MC_PORT
