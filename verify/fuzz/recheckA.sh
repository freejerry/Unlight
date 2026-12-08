#!/bin/bash
cd /tmp/fz/work; while pgrep -f "nsB.sh|recheck36.sh" >/dev/null; do sleep 10; done
FZ_COLS=state ./nullsweep.sh item_inventories
FZ_COLS=avatar_id ./nullsweep.sh chara_card_decks
FZ_COLS=status ./nullsweep.sh avatar_quest_inventories
