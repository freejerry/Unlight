INSERT INTO players (id, name, role, state, session_key)
VALUES (1, 'Raid player', 0, 1, '1234567890abcdef');
INSERT INTO avatars (id, name, player_id) VALUES (1, 'Raid player', 1);

-- Shipped Dowsing Rod 1 and Type Alfa Vortex Detector I.
INSERT INTO avatar_items (id, name, item_no, duration) VALUES
    (89, 'Dowsing Rod 1', 88, 0),
    (79, 'Type Alfa Vortex Detector I', 78, 0);
INSERT INTO item_inventories (id, avatar_id, avatar_item_id) VALUES
    (1, 1, 89),
    (2, 1, 79);

-- Shipped group 100 candidates. Event group 106 is unavailable.
INSERT INTO profound_datas
    (id, prf_type, name, rarity, level, ttl, core_monster_id, quest_map_id, group_id, treasure_level, stage, finder_start_point, member_limit)
VALUES
    (1016, 2, '赤き咆哮', 1, 1, '6', 40021, 5, 100, 1016, 2, 9000, 9999),
    (1017, 2, '黒き咆哮', 1, 1, '6', 40022, 6, 100, 1017, 2, 9000, 9999),
    (1018, 2, '青き咆哮', 1, 1, '6', 40023, 7, 100, 1018, 2, 9000, 9999);
