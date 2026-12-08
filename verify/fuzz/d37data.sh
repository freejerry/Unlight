#!/bin/bash
# rerun the D37 cases and keep the original Ruby logs
cd /tmp/fz/work; out=/home/user/Unlight/verify/fuzz/d37data; mkdir -p $out
for tc in "avatar_quest_inventories status" "chara_card_decks avatar_id"; do set -- $tc
  FZ_ALLREC=1 FZ_ALLSTEPS=1 FZ_COLS=$2 ./nullsweep.sh $1
  d=$out/$1_$2; mkdir -p $d/ruby_logs $d/ruby2_logs
  cp /tmp/fz/ruby/server/bin/pids/*.log $d/ruby_logs/; cp /tmp/fz/ruby2/server/bin/pids/*.log $d/ruby2_logs/
  cp /tmp/fz/runs/nl_$1_$2/{steps.jsonl,progress.txt,dbdiff.txt} $d/
  [ -f /tmp/fz/runs/nl_$1_$2/cov.jsonl ] && cp /tmp/fz/runs/nl_$1_$2/cov.jsonl $d/
done
s=/tmp/fz/seed4_nb.db
{ for t in players avatars chara_card_decks avatar_quest_inventories; do
  case $t in players) w="id in (8,9)";; *) w="avatar_id in (select id from avatars where player_id in (8,9))";; esac
  [ $t = avatars ] && w="player_id in (8,9)"
  echo "== $t ($w)"; sqlite3 -header $s "select * from $t where $w"; done; } > $out/seed4_rows_fz0006_fz0007.txt
