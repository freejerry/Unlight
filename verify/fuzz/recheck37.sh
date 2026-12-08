#!/bin/bash
# D37 recheck: each NULL column of the D37 table, then the deck one (withdrawn, run for completeness)
cd /tmp/fz/work
FZ_COLS=state ./nullsweep.sh item_inventories
FZ_COLS=status ./nullsweep.sh avatar_quest_inventories
FZ_COLS=chara_card_id ./nullsweep.sh card_inventories
FZ_COLS="relating_player_id related_player_id" ./nullsweep.sh friend_links
FZ_COLS=avatar_id ./nullsweep.sh chara_card_decks
