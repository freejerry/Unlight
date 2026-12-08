#!/bin/bash
# trig2.sh: spending commands (shop, items, exchange, combine, quests) on trig2.db where gem decreases of even
# avatars, AP decreases of avatars id%3=0 and some inventory inserts fail inside the command
cd /tmp/fz/work
for s in ${TR:-11 12 13}; do
  FZ_FOCUS_W=10 ./chanrun.sh tr$s "" /tmp/fz/trig2.db --seed $((2500+s)) --players 0-49 --steps 40 --services lobby,quest --malformed 0.02 \
    --focus cs_request_exchange,cs_request_combine,cs_avatar_use_item,cs_avatar_buy_item,cs_avatar_buy_slot_card,cs_avatar_buy_chara_card,cs_avatar_buy_part,cs_part_drop,cs_get_quest,cs_quest_confirm,cs_quest_start,cs_set_avatar_part \
    --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  echo "tr$s: $(tail -1 /tmp/fz/runs/tr$s/progress.txt) | $(tail -1 /tmp/fz/runs/tr$s/dbdiff.txt) | triggers $(cat /tmp/fz/ruby/server/bin/pids/*.log | grep -o 'fz trigger t_[a-z]*' | sort | uniq -c | tr -s ' \n' ' ')"
done
