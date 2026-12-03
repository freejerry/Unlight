#!/bin/bash
# sync.sh TABLE...: copy these tables' rows from the Ruby database into the Rust one (after a known RNG or setup difference).
X=/tmp/accept/cx/app/server/data/game_dev2.db
for t in "$@"; do sqlite3 $X "attach '/tmp/accept/cr/app/server/data/game_dev2.db' as r; delete from main.$t; insert into main.$t select * from r.$t;"; done
