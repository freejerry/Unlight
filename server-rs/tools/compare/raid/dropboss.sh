#!/bin/bash
# dropboss.sh TAG [EXIT_TURN]: cq drops the Raid connection when the move phase of EXIT_TURN starts in a boss duel
# (profound 990 via concboss.sh), then logs in again: RaidData notices and inventory, a second boss duel, then
# give up. Replies and tables compared after each step (clock stage).
tag=$1; et=${2:-2}; R=/home/user/Unlight/server-rs/tools/compare
BSEND= XFL="--exit-turn $et" TURN=${TURN:-5} WAIT=${WAIT:-60} PTO=${PTO:-150} $R/raid/concboss.sh $tag-1 ${DATA:-1001} ${DONE:-0} | tail -5
sleep ${GAP:-3}
WAIT=4 bash $R/cmd-cov/run.sh $tag-2 100 "--proto raid_data" --send cs_request_notice --send cs_update_boss_hp=990,0 --send cs_request_update_inventory=990 | tail -4
WAIT=40 PACE=2 bash $R/cmd-cov/run.sh $tag-3 50 "--proto raid --autoplay --attack-only" --send cs_boss_duel_start=990,${TURN:-5},0 | tail -4
WAIT=4 bash $R/cmd-cov/run.sh $tag-4 100 "--proto raid_data" --send cs_give_up_profound=990 --send cs_check_vanish_profound=990 --send cs_request_notice | tail -4
for d in cr cx; do echo "$d: $(sqlite3 /tmp/accept/$d/app/server/data/game_dev2.db "select group_concat(avatar_id||':'||damage,' ') from profound_logs where profound_id=990; select group_concat(id||':'||state||':'||damage_count||':'||score||':'||btl_count||':'||chara_card_dmg_1||'/'||chara_card_dmg_2||'/'||chara_card_dmg_3,' ') from profound_inventories where profound_id=990; select energy from avatars where id=2")"; done
