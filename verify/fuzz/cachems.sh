#!/bin/bash
# cachems.sh: one avatar driven on Lobby, Quest, Data and RaidData at the same time (multisvc.py, alt stacks) on the
# rich snapshot with spending commands weighted, so each server's cached avatar/decks/inventories go stale under it
cd /tmp/fz/work
for s in ${CM:-1 2 3}; do
  ./multisvc_alt.sh cm$s /tmp/fz/${CMSNAP:-rich_nb.db} 0-19 30 $((2800+s)) lobby,quest,data,raid-data \
    cs_avatar_buy_item,cs_avatar_use_item,cs_avatar_buy_chara_card,cs_avatar_buy_part,cs_request_exchange,cs_request_combine,cs_get_quest,cs_quest_start,cs_update_deck_name,cs_update_current_deck_index,cs_delete_deck,cs_set_avatar_part,cs_part_drop > /dev/null 2>&1
  echo "cm$s: $(tail -1 /tmp/fz/runs/cm$s/progress.txt) | $(tail -1 /tmp/fz/runs/cm$s/dbdiff.txt 2>/dev/null)"
done
