#!/bin/bash
# ksr-batch.sh SEED: restage with UL_KERNEL_SRAND/UNLIGHT_KERNEL_SRAND=SEED and compare lots, login bonus, quest finds, combine.
cd /tmp/accept; S=$1
UL_KERNEL_SRAND=$S UNLIGHT_KERNEL_SRAND=$S RUBYOPT="-r/tmp/accept/kernel-srand.rb" ./raw-cmp.sh stage > /dev/null 2>&1
echo "== seed $S raw"; ./raw-cmp.sh 2>&1 | tail -1
export Q="select gems from avatars where id=2; select avatar_item_id, state, count(*) from item_inventories where avatar_id=2 group by 1,2; select chara_card_id, count(*) from card_inventories where chara_card_deck_id=1619 group by 1; select card_id, kind, count(*) from chara_card_slot_inventories where chara_card_deck_id=1619 group by 1,2; select count(*) from lot_logs;"
G="update avatars set gems=5000 where id=2; $(for i in $(seq 1 12); do echo -n "insert into item_inventories (avatar_id, avatar_item_id, state, created_at, updated_at) values (2, 9, 0, datetime('now'), datetime('now')); insert into item_inventories (avatar_id, avatar_item_id, state, created_at, updated_at) values (2, 10, 0, datetime('now'), datetime('now'));"; done)"
echo "== lots"; nc/tm.sh "$G" "cs_draw_lot=0" "cs_draw_lot=1" "cs_draw_lot=0" "cs_draw_lot=2" "cs_draw_lot=3" "cs_draw_lot=1"
export Q="select avatar_item_id, state, count(*) from item_inventories where avatar_id=2 group by 1,2; select body from avatar_notices where avatar_id=2; select sale_type, sale_limit_at is null from avatars where id=2;"
echo "== login"; nc/tm.sh "update players set login_at=datetime('now','-1 days'), logout_at=datetime('now','-1 days') where id=2; update avatars set sale_limit_at=NULL where id=2" "cs_request_avater_info" "cs_avatar_update_check"
export Q="select quest_id, status from avatar_quest_inventories where avatar_id=2 order by id; select energy from avatars where id=2; select count(*), group_concat(data_id) from profounds;"
echo "== quest"; nc/tq.sh "delete from avatar_quest_inventories where avatar_id=2; update avatars set energy=50, quest_inventory_max=30, quest_flag=40, quest_clear_num=30, floor_count=30 where id=2" "cs_get_quest=2;0" "cs_get_quest=3;1" "cs_get_quest=5;2" "cs_get_quest=8;3" "cs_get_quest=12;1" "cs_get_quest=20;0" "cs_get_quest=1;3"
echo "== combine"; python3 combfz.py $((S*7+1)) 30 | tail -1
