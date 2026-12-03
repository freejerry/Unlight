#!/bin/bash
# duelwin.sh TAG [SQL]: seeded first quest on rw (Ruby) / rwx (Rust), the deck's first card made Hugo (620) so the quest is won; replies and tables compared.
cd /tmp/accept; TAG=$1; SQL=$2
export UL_CMD_TRACE=/tmp/accept/cov/duel-trace.txt
SEED=${SEED:-7} ./raw-cmp.sh stage > /tmp/accept/cov/rawstage.log 2>&1
for d in rw rwx; do sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "update card_inventories set chara_card_id=620 where id=1947; $SQL"; done
P=/home/user/Unlight/server-rs/target/release/unlight-probe; echo ${SEED:-7} > /tmp/claude-0/qd/seed
for side in "ruby 19001 19005" "rust 19301 19305"; do set -- $side
  PROBE_REWARD=${REWARD:-down,up,cancel} PROBE_RAW=1 timeout 600 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 --quest --autoplay --user rawqa --pass playpass1 --wait 25 --pace 1 --send "cs_quest_confirm=1;1" --send "cs_quest_start=1;1" --send "cs_quest_next_land=1;1;1" $EXTRA > cov/out/$TAG-$1.txt 2>&1 &
done; wait; cd cov
python3 cmp.py out/$TAG-ruby.txt out/$TAG-rust.txt | tail -5
python3 dbcmp.py /tmp/accept/rw/app/server/data/game_dev2.db /tmp/accept/rwx/app/server/data/game_dev2.db | tail -8
