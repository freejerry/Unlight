# nullfz

`nullfz.py [TABLES] [SVCS]` (clock stage): sets one integer column of cq's rows to NULL on both databases, runs a
Lobby/Data/Quest/RaidData bundle, compares replies and tables, restores the value. `SKIP_TABLES=a,b` skips tables.

2026-12-05: first run found 16 differences in avatars, chara_card_decks, card_inventories (energy, energy_max,
current_deck, free_duel_count, quest_flag, quest_clear_num, deck kind/level/exp/max_cost/status, chara_card_id).
Fixed: energy_max? uses ==, list columns join nil as "", nil packs raise in the listener (Lobby all value events,
Quest a subset; `LiveAvatar::listen`), events fired before a raise are sent, Data login sets @avatar first,
current_deck nil raises / negative counts from the end. Rerun with the fix: 135 cases OK up to
chara_card_decks.exp (stopped there). TODO: finish the rerun from chara_card_decks onward (card_inventories
chara_card_id D still needs checking: Ruby's cards_list nil vs achievement check), then item/part/achievement/
quest/event-flag tables, then the remaining ~200 `unwrap_or(0)` sites in game/match/raid code.
