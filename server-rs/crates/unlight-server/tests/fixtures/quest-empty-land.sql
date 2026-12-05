INSERT INTO players (id, name, role, state, session_key) VALUES
    (1, 'Quest player', 0, 1, '1234567890abcdef'),
    (2, 'CPU', 4, 0, NULL);
INSERT INTO avatars (id, name, player_id) VALUES
    (1, 'Quest player', 1),
    (2, 'CPU', 2);
INSERT INTO chara_cards (id, name) VALUES (1, 'Quest character');
INSERT INTO chara_card_decks (id, avatar_id, name, status) VALUES
    (1, 1, 'Binder', 0),
    (2, 1, 'Deck 1', 1),
    (3, 2, 'Monster: 0', 0),
    (4, 2, 'Monster: 1', 0),
    (5, 2, 'Monster: 2', 0),
    (6, 2, 'Monster: 3', 0);
INSERT INTO card_inventories (chara_card_deck_id, chara_card_id) VALUES (2, 1);
INSERT INTO quest_maps (id, ap) VALUES (1, 1);
INSERT INTO quest_lands (id, monstar_no, treasure_no) VALUES (1, 0, 0), (2, 0, 1);
INSERT INTO treasure_datas (id, treasure_type, slot_type, value) VALUES (1, 5, 0, 7);
INSERT INTO quests (id, quest_map_id, rarity, quest_land_id_0_0, next_0_0) VALUES
    (1, 1, 1, 1, 4),
    (2, 1, 1, 1, 1),
    (3, 1, 1, 1, 1),
    (4, 1, 1, 1, 1);
UPDATE quests SET quest_land_id_1_0 = 2, next_1_0 = 4, quest_land_id_2_0 = 1 WHERE id = 1;
INSERT INTO avatar_quest_inventories (id, avatar_id, quest_id, status, deck_index) VALUES (1, 1, 1, 2, 1);
