#!/bin/bash
# bootseq.sh: Rust services started one at a time (each after the previous one listens) on a missing database file;
# prints which services listen and the first error line of the others
RSBIN=${FZ_RSBIN:-/tmp/fz/rs_new_target/release/unlight-server}
cd /tmp/fz/work; ./stack.sh down rust; rm -f /tmp/fz/rustdb/game.db; [ "${1:-}" = empty ] && : > /tmp/fz/rustdb/game.db
for s in auth:1 lobby:2 data:3 quest:5 chat:6 match:7 game:8 watch:9 raid:10 raid-chat:11 raid-data:12 raid-rank:13 global-chat:20; do IFS=: read n o <<< "$s"
  UNLIGHT_MEMCACHE=localhost:11215 UNLIGHT_CONSTDATA_ENCRYPTKEY=fuzzconstkey0123 UNLIGHT_IMAGEFILE_HASHKEY=fuzzimagehash456 \
    nohup $RSBIN --service $n --db /tmp/fz/rustdb/game.db -p $((14000+o)) > /tmp/fz/logs/rust-$n.out 2>&1 &
  ok=no; for i in $(seq 40); do (echo > /dev/tcp/127.0.0.1/$((14000+o))) 2>/dev/null && { ok=yes; break; }; sleep 0.25; done
  echo "$n $ok $(sed 's/\x1b\[[0-9;]*m//g' /tmp/fz/logs/rust-$n.out | grep -m1 '^Error' | cut -c1-150)"
done
./stack.sh down rust
