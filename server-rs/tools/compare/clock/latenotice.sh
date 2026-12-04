#!/bin/bash
# latenotice.sh: cq logs into Lobby with no avatar_notices row; 4 s later a row with vortex and other notices is
# written to both databases (as another server would). Notice reads and clears follow, as the client sends them.
for d in cr cx; do sqlite3 -cmd ".timeout 10000" /tmp/accept/$d/app/server/data/game_dev2.db "delete from avatar_notices where avatar_id=2"; done
R=$(sed -n "s/.*MEMCACHE_CONFIG = .127.0.0.1:\([0-9]*\).*/\1/p" /tmp/accept/cr/app/server/src/db_config.rb); for p in $R 19911; do echo flush_all | nc -q1 127.0.0.1 $p >/dev/null; done
( sleep ${LATE:-4}; for d in cr cx; do sqlite3 -cmd ".timeout 10000" /tmp/accept/$d/app/server/data/game_dev2.db "insert into avatar_notices (avatar_id, body, created_at, updated_at) values (2, '${BODY:-18:1,abc_def_x|1:hello|20:2,Boss}', '2026-12-04 00:00:00.000000', '2026-12-04 00:00:00.000000')"; done ) &
PACE=${PACE:-3} WAIT=${WAIT:-6} DBN=12 bash /home/user/Unlight/server-rs/tools/compare/cmd-cov/run.sh ln${TAG:-1} 2 "--lobby" --send "cs_achievement_clear_check=true" --send "cs_achievement_clear_check=true" --send "cs_achievement_clear_check=true" --send "cs_profound_notice_clear=1" --send "cs_achievement_clear_check=true" --send "cs_notice_clear=1;1,0" --send "cs_avatar_update_check" --send "cs_achievement_clear_check=true" --send "cs_profound_notice_clear=0" --send "cs_achievement_clear_check=true"
wait
for d in cr cx; do sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "select body from avatar_notices where avatar_id=2"; done
