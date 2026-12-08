#!/bin/bash
cd /tmp/fz/work; while pgrep -f "recheck36.sh|recheckA.sh" >/dev/null; do sleep 10; done
FZ_COLS=chara_card_id ./nullsweep.sh card_inventories
FZ_COLS="relating_player_id related_player_id" ./nullsweep.sh friend_links
