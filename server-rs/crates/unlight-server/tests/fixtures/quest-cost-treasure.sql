INSERT INTO players (id, name, role, state, session_key, last_ip) VALUES
    (1, 'Quest recipient', 0, 1, '1234567890abcdef', '127.0.0.1'),
    (2, 'Quest sender', 0, 1, '1234567890abcdef', '127.0.0.2'),
    (3, 'CPU', 4, 0, NULL, '127.0.0.3');
UPDATE players SET login_at = '2023-11-14 22:13:20.000000' WHERE id = 1;
INSERT INTO avatars (id, name, player_id) VALUES (1, 'Quest recipient', 1), (2, 'Quest sender', 2), (3, 'CPU', 3);
INSERT INTO chara_cards (id, name) VALUES (1, 'Quest character');
INSERT INTO chara_card_decks (id, avatar_id, name, status) VALUES
    (1, 1, 'Binder', 0), (2, 1, 'Deck 1', 0),
    (3, 2, 'Binder', 0), (4, 2, 'Deck 1', 0),
    (5, 3, 'Monster: 0', 0), (6, 3, 'Monster: 1', 0), (7, 3, 'Monster: 2', 0), (8, 3, 'Monster: 3', 0);
INSERT INTO card_inventories (chara_card_deck_id, chara_card_id) VALUES (2, 1), (4, 1);
INSERT INTO quest_maps (id, ap, difficulty) VALUES (1, 1, 3);
INSERT INTO quest_lands (id, monstar_no, treasure_no) VALUES (1, 0, 1);
INSERT INTO treasure_datas (id, treasure_type, slot_type, value) VALUES (1, 5, 0, 7);
INSERT INTO quests (id, quest_map_id, kind, ap, difficulty, rarity, quest_land_id_0_0) VALUES (1, 1, 1, 1, 4, 3, 1);
INSERT INTO avatar_quest_inventories (id, avatar_id, quest_id, status, deck_index, before_avatar_id) VALUES (1, 1, 1, 6, 1, 2);

INSERT INTO chara_card_decks (id, avatar_id, name, status, max_cost) VALUES (9, 1, 'Deck 2', 0, 75);
UPDATE chara_card_decks SET max_cost = 55 WHERE id = 2;
UPDATE chara_cards SET deck_cost = 50 WHERE id = 1;
INSERT INTO chara_cards (id, name, deck_cost) VALUES (2, 'Second character', 60);
INSERT INTO card_inventories (chara_card_deck_id, chara_card_id) VALUES (9, 2);
INSERT INTO avatar_items (id, item_no) VALUES (11, 10), (2, 1);
INSERT INTO treasure_datas (id, treasure_type, slot_type, value) VALUES (50001, 5, 0, 30), (50002, 5, 0, 50), (30011, 3, 0, 11), (30002, 3, 0, 2);
INSERT INTO treasure_datas (id, treasure_type, slot_type, value, allocation_type, allocation_id) VALUES
    (90001, 5, 0, 0, 1, '1~55:50001,56~75:50002,76~999:50003'),
    (90006, 3, 0, 0, 1, '1~55:30011,56~75:30002,76~999:30352');
UPDATE quest_lands SET treasure_no = 90006 WHERE id = 1;
INSERT INTO quest_lands (id, monstar_no, treasure_no) VALUES (2, 0, 90001);
UPDATE quests SET next_0_0 = 4, quest_land_id_1_0 = 2 WHERE id = 1;
