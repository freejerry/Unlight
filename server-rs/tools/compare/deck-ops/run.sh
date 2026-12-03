#!/bin/bash
# run.sh: the deck CARD+1 / rename / reset flow on Ruby (stage dr) and Rust (stage dx), then the tables and Lobby frames side by side.
cd /tmp/accept
dump() { sqlite3 $1 "select 'card',c.chara_card_deck_id,c.chara_card_id,c.position,c.before_deck_id from card_inventories c join chara_card_decks d on d.id=c.chara_card_deck_id join avatars a on a.id=d.avatar_id join players p on p.id=a.player_id where p.name='dk' order by c.id; select 'deck',d.name,d.kind,d.level,d.exp,d.max_cost,d.status from chara_card_decks d join avatars a on a.id=d.avatar_id join players p on p.id=a.player_id where p.name='dk' order by d.id; select 'item',i.avatar_item_id,i.state,i.server_type,(i.use_at is not null) from item_inventories i join avatars a on a.id=i.avatar_id join players p on p.id=a.player_id where p.name='dk' order by i.id; select 'avatar',current_deck,energy,gems,exp,level from avatars a join players p on p.id=a.player_id where p.name='dk'"; }
for side in "ruby dr 7600 4461 4462" "rust dx 7800 4463 4464"; do set -- $side
  [ $1 = ruby ] && M=ruby || M=rust
  MODE=$M ./full-stage.sh $2 $3 $4 $5 "--playtest-user dk --playtest-first-quest" > d22/$1-stage.log 2>&1
  DB=/tmp/accept/$2/app/server/data/game_dev2.db
  d22/fixture.sh $DB dk; dump $DB > d22/$1-before.txt
  timeout 600 python3 -Bu d22/deckops.py $4 $DB dk d22/$1 > d22/$1-run.log 2>&1; echo "$1 exit $? $(tail -1 d22/$1-run.log)"
  sleep 3; dump $DB > d22/$1-after.txt
done
diff d22/ruby-before.txt d22/rust-before.txt && echo before-same; diff d22/ruby-after.txt d22/rust-after.txt && echo after-same
python3 - <<'PY'
import json
a=json.load(open("/tmp/accept/d22/ruby.json"))["frames"]; b=json.load(open("/tmp/accept/d22/rust.json"))["frames"]
print("frames", len(a), len(b))
ka=[f for f in a if not (f[0]=="SC" and f[1] in (1,))]; kb=[f for f in b if not (f[0]=="SC" and f[1] in (1,))]
for i,(x,y) in enumerate(zip(a,b)):
    if x!=y: print("DIFF", i, x[:2], x[2][:120], "|", y[:2], y[2][:120])
PY
