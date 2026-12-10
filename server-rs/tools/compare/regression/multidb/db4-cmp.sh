#!/bin/bash
# db4-cmp.sh: the Rust servers on SQLite, PostgreSQL, MySQL and PostgreSQL-through-a-transaction-pooler
# (Supabase mode), each on a copy of one staged database. The same seeded command sequences go to all
# four (pinned clock, kernel srand, duel seed, SRP randomness); every reply is compared as raw bytes and
# the four databases are dumped and compared afterwards.
#   db4-cmp.sh stage   stage a first-quest user once (original Ruby staging, then stopped)
#   db4-cmp.sh up      four Rust stacks on copies of it
#   db4-cmp.sh run     command sequences + dumps, compared
cd /tmp/accept; export ACC_ADMIN=/tmp/rsdb4/release/unlight-admin; . ./acc-db.sh; P=/tmp/rsdb4/release/unlight-probe; U=${U:-rawqa}; O=db4
SIDES="s:sqlite:7300 p:postgres:7400 m:mysql:7500 b:supabase:7600"
base() { case $1 in postgres) echo "${DB4_PG:?postgres://user:pass@host}";; mysql) echo "${DB4_MY:?mysql://user:pass@host}";; supabase) echo "${DB4_SB:?supabase://user:pass@pgbouncer-host:port}";; *) echo;; esac; }
if [ "$1" = stage ]; then
  MODE=ruby ./sop.sh d4 7200 4442 "--playtest-user $U --playtest-first-quest" > $O/stage.log 2>&1
  pkill -f "loopback.rb .* -p 1920[0-9]( |$)"; pkill -f "loopback.rb .* -p 1922[0-9]( |$)"; pkill -f "[.]py .*--native --port 4442 "
  tail -1 $O/stage.log; exit
fi
if [ "$1" = up ]; then
  echo "${CLOCK_US:-1796900400000000}" > $O/clock
  for sd in $SIDES; do IFS=: read k kind off <<< "$sd"; N=d4$k
    pkill -f "unlight-db4 --service .*/tmp/accept/$N/"; rm -rf /tmp/accept/$N; mkdir -p $N/app/server/data $N/app/server/script
    cp d4/app/server/script/constdata_keys.rb $N/app/server/script/
    sqlite3 d4/app/server/data/game_dev2.db ".backup /tmp/accept/$N/app/server/data/game_dev2.db"
    ACC_DB=$kind ACC_DB_BASE=$(base $kind) ACC_DB_ADMIN_BASE=$( [ $kind = supabase ] && echo "$DB4_PG" ) \
      UNLIGHT_CLOCK_FILE=/tmp/accept/$O/clock UNLIGHT_KERNEL_SRAND=${SEED:-7} UNLIGHT_DUEL_SEED=${SEED:-7} UNLIGHT_SRP_RAND=${SEED:-7} \
      ./rust-up-db4.sh $N $off > $O/up-$k.log 2>&1
  done
  for sd in $SIDES; do IFS=: read k kind off <<< "$sd"; for p in 12001 12002 12003 12005; do until (exec 3<>/dev/tcp/127.0.0.1/$((p+off))) 2>/dev/null; do sleep 0.5; done; done; done
  echo up; exit
fi
D=""; for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 30 50 80; do D="$D --send cs_request_story_info=0;$n;0"; done
for k in 0 1 2 3 4 5 6 7; do D="$D --send cs_request_rank_info=$k;0 --send cs_request_ranking_list=$k;0;10;0"; done
D="$D --send cs_request_other_avatar_info=1 --send cs_request_other_avatar_info=2 --send cs_request_friends_info --send cs_request_friend_list=0;0;10 --send cs_check_exist_player=CPU --send cs_request_channel_list_info --send cs_find_avatar=CPU --send cs_find_avatar=nobody"
L="--send cs_request_avater_info --send cs_request_friend_list --send cs_request_real_money_item_info --send cs_request_friend_info --send cs_request_sale_limit_info --send cs_request_achievement_info --send cs_avatar_update_check --send cs_inventory_update_check --send cs_new_profound_inventory_check --send cs_parts_vanish_check --send cs_clamps_appear_check --send cs_create_deck --send cs_update_deck_name=1;abc --send cs_update_current_deck_index=1 --send cs_delete_deck=1 --send cs_check_avatar_name=zz"
for s in 0 1 2 3 4 5 6 7 8; do L="$L --send cs_request_shop_info=$s"; done
for s in 1 2 3 10 50; do L="$L --send cs_request_exchangeable_info=$s;1"; done
L="$L --send cs_buy_item=1;0;1 --send cs_buy_item=2;0;1 --send cs_request_lot_info --send cs_draw_lot=0 --send cs_draw_lot=1"
Q="--send cs_avatar_update_check --send cs_request_quest_map_info=0 --send cs_request_quest_map_info=1 --send cs_get_quest_log_page_info=0 --send cs_get_quest=1;0 --send cs_get_quest=1;0"
for s in 1 2 3 4 5 20 60 100; do Q="$Q --send cs_request_actioncard_info=$s --send cs_request_actioncard_ver_info=$s"; done
run() { # tag port flags sends
  local tag=$1 port=$2 fl=$3; shift 3
  for sd in $SIDES; do IFS=: read k kind off <<< "$sd"
    PROBE_SRP_A=${PROBE_SRP_A:-1234abcd} PROBE_RAW=1 timeout 400 $P --auth 127.0.0.1:$((12001+off)) --data 127.0.0.1:$((12000+port+off)) $fl --user $U --pass playpass1 --wait ${WAIT:-4} --pace 1 "$@" > $O/$tag-$k.txt 2>&1 &
  done; wait
}
if [ "$1" = duel ]; then
  : > $O/clock  # duel phases are timers: a pinned clock never moves them on
  run duel 5 "--quest --autoplay" --send "cs_quest_confirm=1;1" --send "cs_quest_start=1;1" --send "cs_quest_next_land=1;1;1"; TAGS=duel
else run data 3 "" $D; run lobby 2 "--lobby" $L; run quest 5 "--quest" $Q; TAGS="data lobby quest"; fi
export TAGS
python3 - <<'PY'
import os, re
tot = same = 0
for tag in os.environ["TAGS"].split():
    recs = {}
    for sd in "spmb":
        out, cur = [], None
        for line in open(f"/tmp/accept/db4/{tag}-{sd}.txt", errors="replace"):
            line = line.rstrip("\n")
            if re.match(r"^[a-z]", line):
                cur = [line, None, []]
                if line != "sc_keep_alive": out.append(cur)
            elif line.startswith("  # raw") and cur: cur[1] = line
            elif line.startswith("  ") and cur: cur[2].append(line)
        recs[sd] = out
    print(tag, "replies", {k: len(v) for k, v in recs.items()})
    for i, x in enumerate(recs["s"]):
        tot += 1
        others = [recs[k][i] if i < len(recs[k]) else None for k in "pmb"]
        if all(o is not None and o[0] == x[0] and o[1] == x[1] for o in others):
            same += 1
        else:
            print("  DIFF", i, x[0], [(o[0], o[2][:2]) if o else None for o in others], x[2][:2])
print("replies", tot, "identical on all four", same)
PY
# after a duel (real clock) timestamps and players.total_time are wall-clock values: masked
mask() { if [ "$1" = duel ]; then sed -E 's/t:20[0-9]{2}-[0-9]{2}-[0-9]{2} [0-9:.]+/T/g; s/\|total_time=i:[0-9]+/|total_time=X/'; else cat; fi; }
mode=$1
{
  for sd in $SIDES; do IFS=: read k kind off <<< "$sd"; N=d4$k
    if [ $kind = sqlite ]; then u=/tmp/accept/$N/app/server/data/game_dev2.db; else u=$(ACC_DB_BASE=$(base $kind) acc_db_url $N); fi
    $ACC_ADMIN --db "$u" dump-db --skip rs_cache 2>/dev/null | mask "$mode" > $O/dump-$k.txt
  done
  md5sum $O/dump-?.txt
  for k in p m b; do cmp -s $O/dump-s.txt $O/dump-$k.txt && echo "dump $k = sqlite" || { echo "dump $k differs"; diff $O/dump-s.txt $O/dump-$k.txt | head -6; }; done
}
