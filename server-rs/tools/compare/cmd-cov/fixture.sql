-- second account cq2 (player 3, avatar 3) as a copy of cq; gems, items, cards and parts for the lobby commands
insert into players (id,name,email,salt,verifier,role,state,last_ip,penalty,tutorial,server_type,created_at,updated_at) select 3,'cq2',email,salt,verifier,role,state,last_ip,penalty,tutorial,server_type,created_at,updated_at from players where id=2;
create temp table t as select * from avatars where id=2; update t set id=3, player_id=3, name='cq2'; insert into avatars select * from t; drop table t;
update avatars set gems=50000, energy=5 where id in (2,3);
insert into chara_card_decks (avatar_id,kind,level,exp,status,max_cost,name,created_at,updated_at) select 3,kind,level,exp,status,max_cost,name,created_at,updated_at from chara_card_decks where avatar_id=2 order by id;
insert into card_inventories (chara_card_deck_id,chara_card_id,position,created_at,updated_at) select d3.id, c.chara_card_id, c.position, c.created_at, c.updated_at from card_inventories c join chara_card_decks d on d.id=c.chara_card_deck_id join chara_card_decks d3 on d3.avatar_id=3 and d3.name=d.name where d.avatar_id=2 order by c.id;
insert into part_inventories (avatar_id,avatar_part_id,used,before_avatar_id,created_at,updated_at) select 3,avatar_part_id,used,before_avatar_id,created_at,updated_at from part_inventories where avatar_id=2 order by id;
-- binder cards for exchange, combine and copy
insert into card_inventories (chara_card_deck_id,chara_card_id,position,created_at,updated_at) select 1619,v,0,datetime('now'),datetime('now') from (select 1 v union all select 1 union all select 2 union all select 3 union all select 11 union all select 21 union all select 21 union all select 1001 union all select 1002);
-- one of each of the first 60 items, for avatar 2
insert into item_inventories (avatar_id,avatar_item_id,state,server_type,created_at,updated_at) select 2,id,0,0,datetime('now'),datetime('now') from avatar_items where id<=60 order by id;
-- a few parts, not used
insert into part_inventories (avatar_id,avatar_part_id,used,before_avatar_id,created_at,updated_at) select 2,id,0,0,datetime('now'),datetime('now') from avatar_parts where id in (4,5,20,40,60,100,200) order by id;
