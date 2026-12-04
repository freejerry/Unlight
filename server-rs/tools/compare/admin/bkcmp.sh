#!/bin/bash
N=$1; O=$2; PRE=$3
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile UNLIGHT_MEMCACHE=127.0.0.1:33712
D=/tmp/accept/adm
for s in ruby rust; do S=$D/$s-stage-app/server; cp $D/base.db $S/data/game_dev2.db; [ -d $S/data/backup ] && mv $S/data/backup $D/out/old-backup-$s-$(date +%s%N); mkdir -p $S/data/backup/old; [ -n "$PRE" ] && (cd $S && eval "$PRE"); done
(cd $D/ruby-stage-app/server && timeout 1200 bundle exec ruby script/backup_db.rb $O > $D/out/$N-ruby.txt 2>&1; echo "exit $?" >> $D/out/$N-ruby.txt)
(cd $D/rust-stage-app/server && timeout 1200 /home/user/Unlight/server-rs/target/release/unlight-admin --db ./data/game_dev2.db backup-db $O > $D/out/$N-rust.txt 2>&1; echo "exit $?" >> $D/out/$N-rust.txt)
diff -r $D/ruby-stage-app/server/data/backup $D/rust-stage-app/server/data/backup | head -20; (cd $D/ruby-stage-app/server/data/backup && find . | sort | md5sum); (cd $D/rust-stage-app/server/data/backup && find . | sort | md5sum); ls $D/ruby-stage-app/server/data/backup | wc -l
diff <(grep -v "^\s*from \|warning\|DEPRECATION\|sequel-4\|in .require'\|unlight.rb:\|param2\|OLD_LOT\|/model/" $D/out/$N-ruby.txt) $D/out/$N-rust.txt | head -10
