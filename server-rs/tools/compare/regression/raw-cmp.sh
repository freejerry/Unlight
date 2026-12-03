#!/bin/bash
# raw-cmp.sh: original Ruby and Rust on copies of one staged database; the same command sequences go to both and
# every reply is compared as raw bytes (unlight-probe PROBE_RAW: length and hash of the decrypted wire body).
# Stage first: MODE=ruby ./sop.sh rw 7000 4441 "--playtest-user rawqa --playtest-first-quest"
cd /tmp/accept; P=/home/user/Unlight/server-rs/target/release/unlight-probe; U=${U:-rawqa}
if [ "$1" = stage ]; then
  echo ${SEED:-7} > /tmp/claude-0/qd/seed  # the seeded run.py (fixtures/seeded-run.py.diff) makes Ruby's duels use it
  MODE=ruby RUNPY=${RUNPY:-/tmp/claude-0/qd/ls/tools/legacy-server/run.py} ./sop.sh rw 7000 4441 "--playtest-user $U --playtest-first-quest" > raw/stage.log 2>&1
  pkill -f "unlight-accept --service .* --db /tmp/accept/rwx/"; rm -rf /tmp/accept/rwx; mkdir -p rwx/app/server/data rwx/app/server/script
  cp rw/app/server/script/constdata_keys.rb rwx/app/server/script/
  sqlite3 rw/app/server/data/game_dev2.db ".backup /tmp/accept/rwx/app/server/data/game_dev2.db"
  UNLIGHT_DUEL_SEED=${SEED:-7} ./rust-up.sh rwx 7300; for p in 19301 19302 19303 19305; do until (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null; do sleep 0.5; done; done; exit
fi
D=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 30 50 80; do D="$D --send cs_request_story_info=0;$n;0"; done
for k in 0 1 2 3 4 5 6 7; do D="$D --send cs_request_rank_info=$k;0 --send cs_request_ranking_list=$k;0;10;0"; done
D="$D --send cs_request_other_avatar_info=1 --send cs_request_other_avatar_info=2 --send cs_request_friends_info --send cs_request_friend_list=0;0;10 --send cs_check_exist_player=CPU --send cs_request_channel_list_info --send cs_find_avatar=CPU --send cs_find_avatar=nobody"
L="--send cs_request_avater_info --send cs_request_friend_list --send cs_request_real_money_item_info --send cs_request_friend_info --send cs_request_sale_limit_info --send cs_request_achievement_info --send cs_avatar_update_check --send cs_inventory_update_check --send cs_new_profound_inventory_check --send cs_parts_vanish_check --send cs_clamps_appear_check --send cs_create_deck --send cs_update_deck_name=1;abc --send cs_update_current_deck_index=1 --send cs_delete_deck=1 --send cs_check_avatar_name=zz"
for s in 0 1 2 3 4 5 6 7 8; do L="$L --send cs_request_shop_info=$s"; done
for s in 1 2 3 10 50; do L="$L --send cs_request_exchangeable_info=$s;1"; done
Q="--send cs_avatar_update_check --send cs_request_quest_map_info=0 --send cs_request_quest_map_info=1 --send cs_get_quest_log_page_info=0"
for s in 1 2 3 4 5 20 60 100; do Q="$Q --send cs_request_actioncard_info=$s --send cs_request_actioncard_ver_info=$s"; done
run() { # tag port flags sends
  local tag=$1 port=$2 fl=$3; shift 3
  for side in "ruby 19001 $((19000+port))" "rust 19301 $((19300+port))"; do set -- $side "$@"; local sd=$1 a=$2 d=$3; shift 3
    PROBE_RAW=1 timeout 400 $P --auth 127.0.0.1:$a --data 127.0.0.1:$d $fl --user $U --pass playpass1 --wait ${WAIT:-4} --pace 1 "$@" > raw/$tag-$sd.txt 2>&1 &
  done; wait
}
if [ "$1" = duel ]; then
  run duel 5 "--quest --autoplay" --send "cs_quest_confirm=1;1" --send "cs_quest_start=1;1" --send "cs_quest_next_land=1;1;1"; TAGS=duel
else run data 3 "" $D; run lobby 2 "--lobby" $L; run quest 5 "--quest" $Q; TAGS="data lobby quest"; fi
export TAGS
python3 - <<'PY'
import re
tot=same=valdiff=rawonly=0
import os
for tag in os.environ["TAGS"].split():
    recs={}
    for sd in ("ruby","rust"):
        out=[];cur=None
        for line in open(f"/tmp/accept/raw/{tag}-{sd}.txt",errors="replace"):
            line=line.rstrip("\n")
            if re.match(r"^[a-z]",line):
                cur=[line,None,[]]
                if line!="sc_keep_alive": out.append(cur)
            elif line.startswith("  # raw") and cur: cur[1]=line
            elif line.startswith("  ") and cur: cur[2].append(line)
        recs[sd]=out
    a,b=recs["ruby"],recs["rust"]
    print(tag,"replies ruby",len(a),"rust",len(b),"names equal",[x[0] for x in a]==[x[0] for x in b])
    for x,y in zip(a,b):
        tot+=1
        if x[0]!=y[0]: print("  ORDER",x[0],y[0]); continue
        if x[1]==y[1]: same+=1
        elif x[2]!=y[2]:
            valdiff+=1; d=[(p,q) for p,q in zip(x[2],y[2]) if p!=q][:2]; print("  VALUE",x[0],[ (p[:90],q[:90]) for p,q in d])
        else: rawonly+=1; print("  RAWONLY",x[0],x[1],y[1])
print("total",tot,"byte-identical",same,"value differs",valdiff,"same values but other bytes",rawonly)
PY
