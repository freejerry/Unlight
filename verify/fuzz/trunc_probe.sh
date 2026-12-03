#!/bin/bash
# fresh main stacks from raid.db, then truncated single-int commands on Raid and RaidData
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
for s in ruby ruby2 rust; do ./stack.sh down $s; done
for p in 11211 11212; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
for s in ruby ruby2 rust; do ./stack.sh up $s /tmp/fz/raid.db >/dev/null; done
python3 repro.py fz0051 raid "raw: 4" "raw:0000 4" "cs_avatar_use_item 11" 2>&1 | grep -v "^login"
python3 repro.py fz0079 raid-data "raw: 15" "raw:0000 15" "cs_request_profound_hash 141" 2>&1 | grep -v "^login"
