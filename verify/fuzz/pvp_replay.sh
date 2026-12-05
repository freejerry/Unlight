#!/bin/bash
# pvp_replay.sh SNAPSHOT STREAMS PAIR [--from N]: fresh main stacks, then pvp_replay.py
export FZ_DUEL_SEED=12345 FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s $1 >/dev/null; done
python3 pvp_replay.py $2 $3 "${@:4}"
