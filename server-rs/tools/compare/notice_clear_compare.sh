#!/bin/bash
# nc.sh BODY "sends..." : sets avatar 2's notice body on both staged DBs (raw-cmp.sh stage), runs the Lobby sends on both, diffs replies and the rows.
cd /tmp/accept; P=/home/user/Unlight/server-rs/target/release/unlight-probe; U=rawqa
BODY=$1; shift
R=rw/app/server/data/game_dev2.db; X=rwx/app/server/data/game_dev2.db
for db in $R $X; do sqlite3 -cmd ".timeout 10000" $db "delete from avatar_notices where avatar_id=2; insert into avatar_notices(avatar_id,body,created_at,updated_at) values(2,'$BODY',datetime('now'),datetime('now')); update avatars set sale_type=0, sale_limit_at=NULL where id=2;"; done
S=""; for s in "$@"; do S="$S --send $s"; done
for side in "ruby 19001 19002" "rust 19301 19302"; do set -- $side; 
  PROBE_RAW=1 timeout 200 $P --auth 127.0.0.1:$2 --data 127.0.0.1:$3 --lobby --user $U --pass playpass1 --wait 4 --pace 1 $S > nc/out-$1.txt 2>&1 &
done; wait
for sd in ruby rust; do grep -v "^  # raw\|remainTime\|^sc_keep_alive" nc/out-$sd.txt | sed -n '/login_cert/,$p' > nc/v-$sd.txt; done
diff nc/v-ruby.txt nc/v-rust.txt > nc/diff.txt && echo "replies same ($(grep -c '^[a-z]' nc/v-ruby.txt))" || { echo REPLY DIFF; head -20 nc/diff.txt; }
q="select body from avatar_notices where avatar_id=2; select sale_type, sale_limit_at is not null from avatars where id=2;"
diff <(sqlite3 $R "$q") <(sqlite3 $X "$q") && echo "rows same: $(sqlite3 $R "$q" | tr '\n' ' ')"
