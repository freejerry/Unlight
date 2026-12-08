#!/bin/bash
# invite.sh: invite_logs.invited in several storage forms (invite.db rows for fz0250..fz0259), then each of those
# players creates an avatar (Avatar.regist -> Player#invited? / invite_succeed) and logs into Data; alt stacks
cd /tmp/fz/work
export FZ_BASES=16000,17000,18000
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214 11216; do printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $p >/dev/null; done
(./stack.sh up ruby3 /tmp/fz/invite.db & ./stack.sh up ruby4 /tmp/fz/invite.db & ./stack.sh up rust2 /tmp/fz/invite.db & wait) >/dev/null
for k in 0 1 2 3 4 5 6 7 8 9; do u=fz$(printf %04d $((250+k)))
  echo "### $u"; timeout 60 python3 repro.py $u lobby "cs_create_avatar s:av$u 15,5,2 s:1 0" 2>&1 | grep -v "^login"
done
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
out=/tmp/fz/runs/invite; mkdir -p $out
cp /tmp/fz/ruby3/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby4/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb2/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 | tail -12
for d in ruby rust; do echo "$d: $(sqlite3 $out/$d.db "select group_concat(id||':'||quote(invited)) from invite_logs")"; done
