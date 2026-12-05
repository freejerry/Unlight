#!/bin/bash
# chaosduel.sh TAG CHAOS_SEED [PCT]: the seeded first quest duel (raw-cmp stage, SEED) with PROBE_CHAOS: extra
# repeated and out-of-phase duel commands among the autoplay replies. Replies and tables compared.
cd /tmp/accept; TAG=$1; CS=$2; PCT=${3:-30}
SEED=${SEED:-7} ./raw-cmp.sh stage > /tmp/accept/cov/rawstage.log 2>&1
P=/home/user/Unlight/server-rs/target/release/unlight-probe; echo ${SEED:-7} > /tmp/claude-0/qd/seed
for side in "ruby 19001 19005" "rust 19301 19305"; do set -- $side
  PROBE_CHAOS=$CS,$PCT PROBE_REWARD=${REWARD:-down,up,cancel} PROBE_RAW=1 timeout 600 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 --quest --autoplay --move-cards ${MC:-2} --user rawqa --pass playpass1 --wait 25 --pace 1 --send "cs_quest_confirm=1;1" --send "cs_quest_start=1;1" --send "cs_quest_next_land=1;1;1" $EXTRA > cov/out/$TAG-$1.txt 2>&1 &
done; wait; cd cov
echo "== $TAG chaos $CS,$PCT: ruby $(grep -c '^>>' out/$TAG-ruby.txt) sends, rust $(grep -c '^>>' out/$TAG-rust.txt) sends"
python3 cmp.py out/$TAG-ruby.txt out/$TAG-rust.txt | tail -3
python3 dbcmp.py /tmp/accept/rw/app/server/data/game_dev2.db /tmp/accept/rwx/app/server/data/game_dev2.db | grep -v "^same" | tail -6
