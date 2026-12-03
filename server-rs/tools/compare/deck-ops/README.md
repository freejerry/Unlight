# Deck CARD+1, rename and reset with the new client

`run.sh` stages Ruby (`dr`, offset 7600) and Rust (`dx`, offset 7800) with `full-stage.sh`, adds the fixture (`fixture.sh`: three copy tickets and binder cards 1, 1, 2), and drives the new client with `deckops.py`. The script copies card 1 with CARD+1 and YES, renames the deck with `New,"Deck` (the field drops `,` and `"`), presses reset and then Back. It then compares the tables and the decrypted Lobby frames.

`probe.sh` uses `BAD=1` (two extra cards in the full starter deck) and compares the Data login replies. This case found that `deck_clean_up_all` must leave the reset deck's cached inventories empty and load the binder's afresh, as Sequel's reciprocal setter does. Before the fix, Rust sent the deck as it was before the reset, and the new client could not read it.

Result after the fix: the tables after the flow are equal, and the client sends the same commands. The replies are the same apart from one `sc_keep_alive` sent by the 60 s timer. The Data login replies differ only in `remain_time`.
