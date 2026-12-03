#!/bin/bash
# Compare CharaCardDeck.initialize_CPU_deck (Ruby in-process) with the Rust Quest startup after SQL $1.
ST=/tmp/claude-0/qd/stage
cp /tmp/snapshot.db $ST/data/game_dev2.db; sqlite3 $ST/data/game_dev2.db "$1"
cp /tmp/snapshot.db /tmp/claude-0/qd/cpu.db; sqlite3 /tmp/claude-0/qd/cpu.db "$1"
(cd $ST && UNLIGHT_LEGACY_STAGE=$ST TZ=UTC BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile bundle exec ruby cpu_init.rb 2>&1 | tail -3)
export UNLIGHT_CONSTDATA_ENCRYPTKEY=56a97f3d930548ec8e65729c91804076a97aad84dcc4fa50 UNLIGHT_IMAGEFILE_HASHKEY=06e14d9012b1008f76491b0a748ed0254573477f72629602
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
timeout 3 /home/user/Unlight/server-rs/target/release/unlight-server --service quest --db /tmp/claude-0/qd/cpu.db -p 14905 2>&1 | grep -iv "listening\|start" | tail -3
for t in "chara_card_decks:id,name,avatar_id,kind,level,exp,max_cost,status,created_at is null,updated_at is null" "card_inventories:id,chara_card_deck_id,chara_card_id,position,created_at is null" "chara_card_slot_inventories:id,chara_card_deck_id,deck_position,card_position,kind,card_id,weapon_type,combine_param2,created_at is null,updated_at is null" "players:id,name,role"; do
  tb=${t%%:*}; c=${t#*:}
  diff <(sqlite3 $ST/data/game_dev2.db "select $c from $tb") <(sqlite3 /tmp/claude-0/qd/cpu.db "select $c from $tb") >/dev/null && echo "$tb same" || { echo "$tb DIFF"; diff <(sqlite3 $ST/data/game_dev2.db "select $c from $tb") <(sqlite3 /tmp/claude-0/qd/cpu.db "select $c from $tb") | head; }
done
