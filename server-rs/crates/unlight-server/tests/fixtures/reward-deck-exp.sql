INSERT INTO players (id, name, state) VALUES (1, 'Deck player', 1);
INSERT INTO avatars (id, player_id, name, current_deck) VALUES (1, 1, 'Deck player', 1);
INSERT INTO chara_card_decks (id, avatar_id, name, exp, level, max_cost) VALUES
    (1, 1, 'Binder', 0, 1, 45),
    (2, 1, 'First deck', 255, 1, 45),
    (3, 1, 'Second deck', 0, 1, 45);
