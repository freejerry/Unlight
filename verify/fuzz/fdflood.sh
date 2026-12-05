#!/bin/bash
# fdflood.sh NOFILE N: fresh stacks started under `ulimit -n NOFILE`; fdflood.py N on ruby, rust, ruby2, plus each
# Lobby process's open-descriptor limit
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; nof=$1 n=$2
for s in ruby ruby2 rust; do ./stack.sh down $s; done
( if [ -n "${FZ_HARD:-}" ]; then ulimit -n $nof; else ulimit -Sn $nof; fi; for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/seed4_nb.db >/dev/null; done )
sleep 2
for p in $(pgrep -f "lobby.rb|--service lobby "); do echo "pid $p $(grep 'open files' /proc/$p/limits)"; done
for x in ruby:13000 rust:14000 ruby2:15000; do IFS=: read nm b <<< "$x"
  echo "== $nm"; ( ulimit -n 30000 2>/dev/null || ulimit -n 20000; timeout 300 python3 fdflood.py $b $n 2>&1 | tail -3 ); done
for s in ruby ruby2 rust; do ./stack.sh down $s; done
