#!/bin/bash
# csvcmp.sh NAME "OPTS" "STDIN"
N=$1; O=$2; IN=$3
export BUNDLE_GEMFILE=/tmp/legacy-gems/Gemfile UNLIGHT_MEMCACHE=127.0.0.1:33712
D=/tmp/accept/adm; S=$D/ruby-stage-app/server
cp $D/base.db $S/data/game_dev2.db; cp $D/base.db $D/csv-rust/data/game_dev2.db
(cd $S && printf "$IN" | timeout 1200 bundle exec ruby script/import_csv_data.rb $O > $D/out/$N-ruby.txt 2>&1; echo "exit $?" >> $D/out/$N-ruby.txt)
cp $S/data/game_dev2.db $D/out/$N-ruby.db
(cd $D/csv-rust && printf "$IN" | timeout 1200 /home/user/Unlight/server-rs/target/release/unlight-admin --db ./data/game_dev2.db import-csv-data $O > $D/out/$N-rust.txt 2>&1; echo "exit $?" >> $D/out/$N-rust.txt)
cp $D/csv-rust/data/game_dev2.db $D/out/$N-rust.db
python3 $D/dbdiff.py $D/out/$N-ruby.db $D/out/$N-rust.db
diff <(grep -v "^\s*from \|warning\|DEPRECATION\|sequel-4\|in .require'\|unlight.rb:\|param2\|OLD_LOT\|/model/" $D/out/$N-ruby.txt) $D/out/$N-rust.txt | head -20
