#!/bin/bash
# syncall.sh: copy every table's rows of the Ruby database (cr) into the Rust copy (cx), after a random draw.
X=/tmp/accept/cx/app/server/data/game_dev2.db R=/tmp/accept/cr/app/server/data/game_dev2.db
for t in $(sqlite3 $R "select name from sqlite_master where type='table' and name not like 'sqlite_%' and name != 'channels'"); do
  sqlite3 $X "attach '$R' as r; delete from main.\`$t\`; insert into main.\`$t\` select * from r.\`$t\`;"
done
