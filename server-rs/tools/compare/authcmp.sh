#!/bin/bash
# Auth compare with the same SRP secrets on both sides. The Ruby stack must have been started with UL_SRP_RAND=$RND
# (patch_game.py makes the staged srp.rb read it); Rust takes UNLIGHT_SRP_RAND, the probe PROBE_SRP_A.
RND=${RND:-0123456789abcdef0123456789abcdef01234567}; A=${A:-89abcdef0123456789abcdef0123456789abcdef}
P=/home/user/Unlight/server-rs/target/release/unlight-probe; B=/home/user/Unlight/server-rs/target/release/unlight-server
R=/tmp/legacy-serve/app/server/data/game_dev2.db; O=/tmp/claude-0/qd/a; mkdir -p $O
sqlite3 -cmd ".timeout 10000" $R ".restore /tmp/snapshot-m.db"; sqlite3 $R "update players set state=0"
cp /tmp/snapshot-m.db /tmp/rust.db; sqlite3 /tmp/rust.db "update players set state=0"
pkill -f "unlight-server --service"; sleep 0.3
. /home/user/Unlight/server-rs/tools/compare/rust-memcache.sh
(UNLIGHT_SRP_RAND=$RND $B --service auth --db /tmp/rust.db -p 14001 > /tmp/rust-auth.log 2>&1 &)
($B --service data --db /tmp/rust.db -p 14003 > /tmp/rust-data.log 2>&1 &)
until (exec 3<>/dev/tcp/127.0.0.1/14001) 2>/dev/null && (exec 3<>/dev/tcp/127.0.0.1/14003) 2>/dev/null; do sleep 0.3; done
export PROBE_RAW=1 PROBE_SRP_A=$A
for c in "ok player1 playpass1" "ok2 player2 playpass2" "badpw player1 wrong" "nouser nobody x" "again player1 playpass1"; do set -- $c
  for side in "ruby 13" "rust 14"; do s=${side% *}; pre=${side#* }
    timeout 20 $P --auth 127.0.0.1:${pre}001 --data 127.0.0.1:${pre}003 --user $2 --pass $3 --wait 1 2>&1 | grep -v "^ *[0-9]*: \|^ *at \|^$\|Stack backtrace" > $O/$s-$1.txt &
  done; wait
  echo "== $1: $(grep -A1 '^auth_reply\|^Error' $O/ruby-$1.txt | tr '\n' ' ' | cut -c1-200)"; diff <(grep -A1 "^auth_reply\|^Error" $O/ruby-$1.txt) <(grep -A1 "^auth_reply\|^Error" $O/rust-$1.txt)
done
pkill -f "unlight-server --service"
