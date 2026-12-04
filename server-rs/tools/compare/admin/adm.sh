#!/bin/bash
# adm.sh NAME RUBY_SCRIPT "RUST_ARGS" "STDIN" [prep.sql]
N=$1; RB=$2; RS=$3; IN=$4; PREP=$5
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile UNLIGHT_MEMCACHE=127.0.0.1:33712
D=/tmp/accept/adm; S=$D/ruby-stage-app/server; mkdir -p $D/out
cp $D/base.db $D/out/$N-ruby.db; cp $D/base.db $D/out/$N-rust.db
[ -n "$PREP" ] && for f in ruby rust; do sqlite3 $D/out/$N-$f.db "$PREP"; done
cp $D/out/$N-ruby.db $S/data/game_dev2.db
(cd $S && printf "$IN" | timeout 300 bundle exec ruby script/$RB > $D/out/$N-ruby.txt 2>&1; echo "exit $?" >> $D/out/$N-ruby.txt)
cp $S/data/game_dev2.db $D/out/$N-ruby.db
(cd $S && printf "$IN" | timeout 300 /home/user/Unlight/server-rs/target/release/unlight-admin --db $D/out/$N-rust.db $RS > $D/out/$N-rust.txt 2>&1; echo "exit $?" >> $D/out/$N-rust.txt)
python3 $D/dbdiff.py $D/out/$N-ruby.db $D/out/$N-rust.db
