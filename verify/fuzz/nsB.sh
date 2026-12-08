#!/bin/bash
cd /tmp/fz/work; while pgrep -f nsA.sh >/dev/null; do sleep 10; done; ./nullsweep.sh achievement_inventories card_inventories chara_card_slot_inventories avatar_notices friend_links
