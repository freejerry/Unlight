#!/bin/bash
cd /tmp/fz/work
echo "== saltprobe NULL"; ./saltprobe.sh 2>&1 | head -8
echo "== saltprobe 7"; SALTSQL="update players set salt=substr(salt,1,7) where id between 2 and 11" ./saltprobe.sh 2>&1 | head -8
FZ_COLS="salt server_type penalty state" ./nullsweep.sh players
FZ_COLS="name level energy energy_max win point draw friend_max part_inventory_max quest_inventory_max quest_flag quest_clear_num exp_pow gem_pow quest_find_pow quest_point sale_type sale_limit_at favorite_chara_id floor_count server_type last_recovery_at created_at updated_at " ./nullsweep.sh avatars
