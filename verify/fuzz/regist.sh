#!/bin/bash
# regist.sh: avatar creation (Avatar.regist, now a transaction in Rust) on trig2.db where some inserts fail
# (card id %4=1, part id %3=1, slot card id %3=2, quest id %5=2): fz0250..fz0259 each create an avatar with a
# different card/part list, then try again with a list that works; alt stacks, replies and databases compared
cd /tmp/fz/work
export FZ_BASES=16000,17000,18000
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
for p in 11213 11214 11216; do printf "flush_all\r\nquit\r\n" | nc -q1 127.0.0.1 $p >/dev/null; done
(./stack.sh up ruby3 /tmp/fz/trig2.db & ./stack.sh up ruby4 /tmp/fz/trig2.db & ./stack.sh up rust2 /tmp/fz/trig2.db & wait) >/dev/null
CASES=("1 15,5,2" "2 15,5,2" "3 1,4,7" "5 15,5,2" "1,2,3 15,5,2" "2 2,3,6" "6 15,5,2" "7 15,5,2" "2,6 15,5,2" "3 3,6,9")
for k in 0 1 2 3 4 5 6 7 8 9; do u=fz$(printf %04d $((250+k))); read cards parts <<<"${CASES[$k]}"
  echo "### $u cards=$cards parts=$parts"
  timeout 90 python3 repro.py $u lobby "cs_create_avatar s:r$u $parts s:$cards 0" "cs_create_avatar s:q$u 2,3,6 s:2 0" "cs_avatar_update_check" 2>&1 | grep -v "^login" | cut -c1-600
done
for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
out=/tmp/fz/runs/regist; mkdir -p $out
cp /tmp/fz/ruby3/server/data/game_dev2.db $out/ruby.db; cp /tmp/fz/ruby4/server/data/game_dev2.db $out/ruby2.db; cp /tmp/fz/rustdb2/game.db $out/rust.db
python3 dbdiff.py $out/ruby.db $out/rust.db $out/ruby2.db --show 8 | tail -20
for d in ruby rust; do echo "$d avatars: $(sqlite3 $out/$d.db "select group_concat(p.name||'='||ifnull(a.name,'-')) from players p left join avatars a on a.player_id=p.id where p.name between 'fz0250' and 'fz0259'")"; done
