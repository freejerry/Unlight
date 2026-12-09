#!/bin/bash
# logicA.sh: game-logic regression on the main stacks: PvP feat play (featrun 0/1, 10 pairs each), shop/item/deck
# focused logic-mode sequences on the rich snapshot
cd /tmp/fz/work
for n in 0 1; do rm -rf /tmp/fz/runs/ft$n; ./featrun.sh $n main 100-119 > /dev/null 2>&1
  echo "ft$n: $(grep -c same /tmp/fz/runs/ft$n/progress.txt) same, $(grep -c DIFF /tmp/fz/runs/ft$n/progress.txt) DIFF, $(grep -c ' nd' /tmp/fz/runs/ft$n/progress.txt) nd | $(tail -1 /tmp/fz/runs/ft$n/dbdiff.txt 2>/dev/null)"; done
export FZ_LOGIC=1 FZ_KERNEL_SRAND=7 FZ_FOCUS_W=8
F=cs_avatar_buy_item,cs_avatar_buy_part,cs_avatar_buy_chara_card,cs_avatar_buy_slot_card,cs_avatar_use_item,cs_set_avatar_part,cs_part_drop,cs_request_exchange,cs_request_combine,cs_copy_card,cs_create_deck,cs_update_deck_name,cs_update_card_inventory_info,cs_update_slot_card_inventory_info,cs_delete_deck,cs_achievement_clear_check
for s in ${LGA:-1 2}; do ./chanrun.sh lgA$s "" /tmp/fz/rich_nb.db --seed $((3300+s)) --players 0-29 --steps 50 --services lobby --focus $F --malformed 0 --exclude cs_draw_lot,cs_clamps_click > /dev/null 2>&1
  r=/tmp/fz/runs/lgA$s; echo "lgA$s: $(tail -1 $r/progress.txt) | $(grep -c '"nd": true' $r/steps.jsonl) nd | $(tail -1 $r/dbdiff.txt)"; done
