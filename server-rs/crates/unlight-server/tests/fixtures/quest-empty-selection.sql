INSERT INTO players (id, name, role, state, session_key) VALUES (1, 'Quest player', 0, 1, '1234567890abcdef');
INSERT INTO avatars (id, name, player_id, quest_flag) VALUES (1, 'Quest player', 1, 1);
-- Bundled map 5006 has no quest rows. Map 1 has quests 1 and 3.
INSERT INTO quest_maps (id, ap, difficulty) VALUES (5006, 1, 5), (1, 1, 3);
INSERT INTO quests (id, quest_map_id, kind, rarity) VALUES (1, 1, 0, 1), (3, 1, 2, 1);
