#!/bin/bash
# regress.sh: re-run the round 1/2 repro steps (D1-D17) on fresh ruby/rust/ruby2 stacks from seed4.db.
# Prints each repro's SAME/DIFFERENT lines; D7 and D8 (which hang or kill the original Lobby/Data) run last.
cd /tmp/fz/work; export FZ_BASES=16000,17000,18000
R() { echo "=== $1"; shift; timeout 120 python3 repro.py "$@" 2>&1 | grep -E '^>>|SAME|DIFFERENT|^login'; }
up() { for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
  for p in 11213 11214; do printf 'flush_all\r\nquit\r\n' | nc -q1 127.0.0.1 $p >/dev/null; done
  for s in ruby3 ruby4 rust2; do ./stack.sh up $s $1 >/dev/null; done; }
# D1 needs a snapshot with '' in the integer columns
cp /tmp/fz/seed4.db /tmp/fz/d1x.db
sqlite3 /tmp/fz/d1x.db "update charactors set parent_id='' where parent_id is null; update chara_cards set next_id='' where next_id is null"
up /tmp/fz/d1x.db
R D1 fz0252 lobby "cs_create_avatar s:d1av s:1,5,10 s:1 0"
up /tmp/fz/seed4.db
echo "=== D2"; timeout 300 python3 framing_probe.py 140 lobby 0,1,4,5,6 2>&1 | tail -8
R D3a fz0130 lobby "raw: 36"
R D3b fz0251 lobby "raw:00026e6e000531352c3130000131 10"
R D3c fz0000 quest "raw:00000001 5"
R D3d fz0131 auth  "raw:000474727531000161000831323334353637380001ab 0"
R D4a fz0132 data  "cs_find_avatar x:610062"
R D4b fz0133 lobby "cs_check_avatar_name x:610062" "cs_create_avatar x:610062 s:1,5,10 s:1 0"
R D4c fz0134 auth  "register x:6e00 s:a s:12345678 s:ab 0"
R D5 fz0135 data "cs_find_avatar s:A"
R D6 fz0136 data "cs_request_friend_list 1 0 0"
R D9 fz0120 quest "cs_get_quest 2147483647 0"
R D10 fz0137 auth "register s:mb1 s:a s:日本語テスト s:ab 0" "register s:mb2 s:a s:éééé s:ab 0"
R D11 fz0138 auth "register s:rr1 s:a s:12345678 s:ab 0" "cs_reregister s:rr1 s:bc s:00 0" "auth_start s:rr1 s:ab"
R D13 fz0002 data
for d in /tmp/fz/ruby3/server/data/game_dev2.db /tmp/fz/rustdb2/game.db; do echo "D13 $d: $(sqlite3 $d 'select id,avatar_id,before_avatar_id,status from avatar_quest_inventories where id=7')"; done
echo "=== D14 channel lookup (host localhost row, as the original reads it)"
sqlite3 /tmp/fz/rustdb2/game.db "update channels set host='localhost'"
R D14 fz0143 match "cs_create_room s:fz 0 1 0 0"
echo "=== D12 rs_cache table: $(sqlite3 /tmp/fz/rustdb2/game.db "select count(*) from sqlite_master where name='rs_cache'")"
R D17 fz0161 chat "cs_audience_channel_in s:日本" "cs_message_audience s:abc" "cs_message_audience s:漢"
echo "=== D15"; timeout 120 python3 b2b.py fz0009 2>&1 | tail -6
echo "=== D16"; timeout 400 python3 ttl_probe.py fz0163 779 2>&1 | tail -3
R D20 fz0142 data "cs_create_avatar_success" "logout" "cs_keep_alive"
echo "D20 data alive: ruby $(pgrep -fc 'ruby3/server/src/data_lobby.rb') rust $(pgrep -fc 'service data --db /tmp/fz/rustdb2/')"
R D8 fz0139 data "cs_create_avatar_success" "raw: 18" "raw: 18" "raw: 18" "raw: 18" "raw: 18"
echo "D8 data alive: ruby $(pgrep -fc 'ruby .*ruby3/server/src/data_lobby.rb') rust $(pgrep -fc 'unlight-server --service data --db /tmp/fz/rustdb2/')"
R D7 fz0141 lobby "cs_profound_notice_clear -1"
echo "D7 lobby alive: ruby $(pgrep -fc 'ruby .*ruby3/server/src/lobby.rb') rust $(pgrep -fc 'unlight-server --service lobby --db /tmp/fz/rustdb2/')"
sleep 20; for s in ruby3 ruby4 rust2; do ./stack.sh down $s; done
