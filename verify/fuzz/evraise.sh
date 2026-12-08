#!/bin/bash
# evraise.sh: long random Quest/Lobby/Data sequences after event handlers start raising (NULL quest status and
# item state on players 2..21), so the AvatarEvent chain keeps a raised event and later events run against it
cd /tmp/fz/work
for s in ${ER:-1 2 3}; do
  ./chanrun.sh er$s "" /tmp/fz/evraise.db --seed $((1300+s)) --players 0-19 --steps 80 --services quest,lobby,data --malformed 0 \
    --focus cs_get_quest,cs_request_quest_map_info,cs_quest_confirm,cs_quest_start,cs_quest_abort,cs_quest_delete,cs_quest_next_land,cs_quest_check_find,cs_send_quest,cs_avatar_use_item,cs_achievement_clear_check,cs_get_quest_log_info --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "er$s: $(tail -1 /tmp/fz/runs/er$s/progress.txt) | $(tail -1 /tmp/fz/runs/er$s/dbdiff.txt)"
done
