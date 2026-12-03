#!/bin/bash
# D21 duel check: the seeded first quest duel on Ruby and Rust with short (missing-field) duel commands.
cd /tmp/accept; P=/home/user/Unlight/server-rs/target/release/unlight-probe
[ "$1" = stage ] && { SEED=${SEED:-7} ./raw-cmp.sh stage; }
echo ${SEED:-7} > /tmp/claude-0/qd/seed  # stream A rewrites it per case; Ruby reads it at MultiDuel.new
for side in "ruby 19001 19005" "rust 19301 19305"; do set -- $side
  PROBE_RAW=1 timeout 600 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 --quest --autoplay --duel-script ${SCRIPT:-/tmp/accept/d21/script.json} --user rawqa --pass playpass1 --wait ${WAIT:-25} --pace 1 \
    --send "cs_quest_confirm=1;1" --send "cs_quest_start=1;1" --send "cs_quest_next_land=1;1;1" > /tmp/accept/d21/${TAG:-}$1.txt 2>&1 &
done; wait
grep -v "^  # raw" d21/${TAG:-}ruby.txt | grep -v "sc_keep_alive" > d21/ruby.cmp; grep -v "^  # raw" d21/${TAG:-}rust.txt | grep -v "sc_keep_alive" > d21/rust.cmp
wc -l d21/ruby.cmp d21/rust.cmp; diff d21/ruby.cmp d21/rust.cmp | head -60
