#!/bin/bash
# d24c.sh: after d24b.sh, restart both stacks from their after-TERM databases and negotiate into Lobby with the
# stored session key of player 2 (no new Auth login)
export FZ_RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work
./stack.sh up ruby /tmp/fz/d24_ruby_after.db >/dev/null; ./stack.sh up rust /tmp/fz/d24_rust_after.db >/dev/null; sleep 3
python3 d24probe.py ${1:-2} /tmp/fz/ruby/server/data/game_dev2.db /tmp/fz/rustdb/game.db
./stack.sh down ruby; ./stack.sh down rust
