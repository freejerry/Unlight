#!/bin/bash
# Re-run every confirmed difference on fresh stacks (seed4 snapshot). Prints SAME/DIFFERENT per step.
# usage: verify_findings.sh SNAPSHOT
snap=${1:-/tmp/fz/seed4.db}
cd "$(dirname "$0")"
for s in ruby ruby2 rust; do ./stack.sh down $s; done
(./stack.sh up ruby $snap & ./stack.sh up ruby2 $snap & ./stack.sh up rust $snap & wait) > /dev/null
R() { echo; echo "######## $1"; shift; python3 repro.py "$@" 2>&1 | grep -v '^login' | cut -c1-400; }

R "D3 truncated int (Lobby cs_achievement_special_clear_check, 0 of 4 bytes)" fz0130 lobby "raw: 36"
R "D3 truncated int (Lobby cs_create_avatar without invite_code)" fz0251 lobby "raw:00026e6e000531352c3130000131 10"
R "D3 truncated int (Quest cs_get_quest without find_time)" fz0000 quest "raw:00000001 5"
R "D3 truncated int (Auth register without server_type)" fz0131 auth "raw:000474727531000161000831323334353637380001ab 0"
R "D4 NUL in string (Data cs_find_avatar, Lobby cs_check_avatar_name, Auth register)" fz0132 data "cs_find_avatar x:610062"
R "D4" fz0133 lobby "cs_check_avatar_name x:610062" "cs_create_avatar x:610062 s:1,5,10 s:1 0"
R "D4" fz0134 auth "register x:6e00 s:a s:12345678 s:ab 0"
R "D5 LIKE case and order (Data cs_find_avatar)" fz0135 data "cs_find_avatar s:A" "cs_find_avatar s:av"
R "D6 friend list count 0 (Data)" fz0136 data "cs_request_friend_list 1 0 0" "cs_request_friend_list 1 0 1"
R "D9 player without avatar (Quest cs_get_quest bad map)" fz0120 quest "cs_get_quest 2147483647 0"
R "D10 multibyte salt (Auth register)" fz0137 auth "register s:mb1 s:a s:日本語テスト s:ab 0" "register s:mb2 s:a s:éééé s:ab 0"
R "D11 reregister short salt (Auth)" fz0138 auth "register s:rr1 s:a s:12345678 s:ab 0" "cs_reregister s:rr1 s:bc s:00 0" "auth_start s:rr1 s:ab"
echo
echo "######## D2 framing"; python3 framing_probe.py 140 lobby 0,1,4,5,6
echo
echo "######## D8 Data process crash"
python3 repro.py fz0139 data "cs_create_avatar_success" "raw: 18" "raw: 18" "raw: 18" "raw: 18" "raw: 18" 2>&1 | tail -3
sleep 1; for p in 13003 14003; do (echo > /dev/tcp/127.0.0.1/$p) 2>/dev/null && echo "port $p alive" || echo "port $p DEAD"; done
