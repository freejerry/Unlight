#!/bin/bash
# stage.sh: the cmd-cov stage (cr Ruby, cx Rust) with both clocks read from /tmp/accept/clock/now, plus fixture.sql and cq2.
mkdir -p /tmp/accept/clock; : > /tmp/accept/clock/now
export RUBYOPT="-r/home/user/Unlight/server-rs/tools/compare/clock/clock-file.rb -r/home/user/Unlight/server-rs/tools/compare/kernel-srand/kernel-srand.rb" UL_KERNEL_SRAND=${SRAND:-5} UNLIGHT_KERNEL_SRAND=${SRAND:-5} UL_CLOCK_FILE=/tmp/accept/clock/now UNLIGHT_CLOCK_FILE=/tmp/accept/clock/now
cd /tmp/accept/cov && bash /home/user/Unlight/server-rs/tools/compare/cmd-cov/stage.sh > /tmp/accept/clock/stage.log 2>&1
unset RUBYOPT
S=$(sqlite3 /tmp/accept/cr/app/server/data/game_dev2.db "select salt from players where id=2")
V2=$(cd /tmp/accept/cr/app/server && ruby -e 'require "./src/net/srp.rb"; s=SRP.new; print s.get_verifier(s.get_private_key("cq2","playpass1",ARGV[0]))' $S)
for d in cr cx; do D=/tmp/accept/$d/app/server/data/game_dev2.db
  sqlite3 $D < /home/user/Unlight/server-rs/tools/compare/cmd-cov/fixture.sql
  sqlite3 $D "update players set verifier='$V2' where id=3"
done
sqlite3 /tmp/accept/cx/app/server/data/game_dev2.db "update channels set port=20716,chat_port=20710,watch_port=20780,duel_port=20704"
tail -3 /tmp/accept/clock/stage.log
