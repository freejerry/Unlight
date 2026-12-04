#!/bin/bash
# tm.sh "SQL" "send" ... : same SQL on both staged DBs (raw-cmp.sh stage), Lobby login + sends on both, diff replies (remainTime dropped) and rows.
cd /tmp/accept; P=/home/user/Unlight/server-rs/target/release/unlight-probe; U=rawqa
SQL=$1; shift
R=rw/app/server/data/game_dev2.db; X=rwx/app/server/data/game_dev2.db
sleep 2  # the previous run's logouts
for db in $R $X; do sqlite3 -cmd ".timeout 10000" $db "$SQL"; done
S=""; for s in "$@"; do S="$S --send $s"; done
for side in "ruby 19001 19005" "rust 19301 19305"; do set -- $side
  PROBE_RAW=1 timeout 200 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 --quest --user $U --pass playpass1 --wait 4 --pace 1 $S > nc/out-$1.txt 2>&1 &
done; wait
for sd in ruby rust; do grep -v "^  # raw\|remainTime\|^sc_keep_alive\|session_key\|hash_key\|msg = " nc/out-$sd.txt | sed -n '/login_cert/,$p' > nc/v-$sd.txt; done
diff nc/v-ruby.txt nc/v-rust.txt > nc/diff.txt && echo "replies same ($(grep -c '^[a-z]' nc/v-ruby.txt))" || { echo REPLY DIFF; head -30 nc/diff.txt; }
q="${Q:-select energy, free_duel_count, sale_type, sale_limit_at is null, last_recovery_at is null, gems, exp from avatars where id=2; select state, total_time>0 from players where id=2;}"
diff <(sqlite3 $R "$q") <(sqlite3 $X "$q") && echo "rows same: $(sqlite3 $R "$q" | tr '\n' ' ')"
