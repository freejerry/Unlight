#!/bin/bash
# names.sh: avatar names with backslashes/quotes/wildcards (mk_names_db.py) and the same names in the string pool
# (FZ_EXTRA_STRS), name-carrying commands weighted
cd /tmp/fz/work
export FZ_EXTRA_STRS=/tmp/fz/work/names_strs.json FZ_FOCUS_W=8
F=cs_find_avatar,cs_request_friends_info,cs_request_friend_list,cs_friend_invite,cs_request_ranking_list,cs_check_avatar_name,cs_request_friend_info,cs_friend_apply,cs_friend_confirm,cs_friend_delete,cs_block_apply,cs_update_deck_name,cs_message,cs_message_channel,cs_set_comment,cs_request_comment,cs_send_profound_friend,cs_get_profound_result_ranking,cs_get_notice_selectable_item
for c in ${NM:-names1:1 names1:2 names_raid:3}; do IFS=: read snap s <<<"$c"
  if [ $snap = names_raid ]; then P=23-32 SV=raid-data,raid-chat,raid-rank,lobby,data; else P=0-49 SV=lobby,data,chat,global-chat; fi
  ./chanrun.sh nm$s "" /tmp/fz/$snap.db --seed $((2700+s)) --players $P --steps 40 --services $SV --malformed 0.02 --focus $F --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "nm$s ($snap): $(tail -1 /tmp/fz/runs/nm$s/progress.txt) | $(tail -1 /tmp/fz/runs/nm$s/dbdiff.txt)"
done
