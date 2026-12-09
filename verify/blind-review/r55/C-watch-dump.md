# C — raw evidence for r54 F3: watch_duel_command Marshal (Ruby vs Rust)

## Setup
- Rust: `git fetch origin rust-backend`. FETCH_HEAD = **0885cd87532a96616d9a76d5080577fd562391c3**. It was extracted with `git archive FETCH_HEAD` into scratchpad/r55c/src and built with `cargo build --release --bin unlight-server`. The binary is pristine and was copied to r55c/unlight-server.
- Ruby: app/server from the same archive, copied to r55c/rb. `diff -rq` against /home/user/Unlight/app/server is identical apart from deploy files.
  - Deploy files added:
    - db_config.rb: memcached `localhost:11278`;
    - locale_constants.rb, copied from `_sb`;
    - server_ip.rb;
    - net/crypt.rb from crypt.rb_orig with the `.pack('C*')` fix, as in r53a;
    - script/constdata_keys.rb.
  - Shims: r53a/qbin/asblank.rb (blank?, pre-2.7 Module#name) and stub/inline.rb.
  - Ruby 2.7.8 / Dalli 2.0.5 (no compression) / Sequel 4.49.
- Both sides use the real Game server: Ruby `game.rb -p 23101`, Rust `unlight-server --service game -p 23102`.
  - Memcached: Ruby on 11278, Rust on 11277.
  - Same DB copy (r53a/qbase.db → r55c/base.db).
  - Alice (player 11, avatar 1, deck 2) and Bob (player 12, avatar 2, deck 4). Each has chara card 1 (Evarist), 1vs1.
- Match: match_logs row 900 inserted (rule 1VS1, PLAYER_MATCH, `watch_mode=1`), and memcached `unlight:WATCHTEST01}` = Marshal(900), flags 1. This is exactly what `MatchLog#set_cache` writes.
- Flow:
  1. Bob logs in, then Alice logs in. Encrypted login without Auth, r50h-style.
  2. Alice sends `cs_match_start("WATCHTEST01")`, so Alice's connection holds `@watch_duel` and its commands are recorded from her point of view.
  3. Both clients play from a script (x/duel.py): start_ok; each move phase adds 2 hand cards, set_direction 1, init_done; move_done; the attacker adds 2 cards, attack_done; the defender adds 1 card, deffence_done; chara_change 0; result_cancel.
  4. The duel ends naturally with `duel_finish_handler`.
- RNG pinning:
  - Rust: `UNLIGHT_DUEL_SEED=12345` (services/game.rs:950).
  - Ruby: the harness preloader x/seed.rb prepends a module on `GameServer#cs_match_start` that does `srand(12345)` and then `super`. App source is unchanged.
  - Result: identical decks, dice, damage and match_logs result row on both sides.
  - The client-visible frames of both players are equal as a multiset, apart from Ruby's keep_alive.
- Two scenarios:
  - run1 (review/r55/run1/): the plain DB. 139 commands, **no `@` links on either side**.
  - **run2 (primary, review/r55/)**: the same DB, plus one `passive_skill_inventories` row giving chara card 1 the A.W.C.S. passive (passive_skills id 114, no 44). The AWCS passive raises `duel_message_event(SWORD/ARROW_DEF_UP)` at turn start, which reaches `pl/foeEntrant_duel_message_event_handler → set_cache_act_command(ret[0], DUEL_NAME_PL|FOE)`. This is the only handler family in the run that reuses a constant object. 269 commands.
- Everything is stopped: the servers on ports 23101/23102 and memcached on 11277/11278. Logs are small (out 540 KB).

## Files (review/r55/)
| file | content |
|---|---|
| watch_ruby.bin / watch_rust.bin | Raw memcached value of `unlight:watch_duel_command:WATCHTEST01`. Both flags=1 (Dalli Marshal), TTL 7200 (7192 at dump). Ruby **17422 B**, Rust **18847 B**. |
| watch_ruby.hex / watch_rust.hex | Full hexdumps. |
| watch_listing.txt | Decoded side-by-side listing per command index. Shows the func string with its encoding and object index, and every arg's type, encoding and value. `@N->` marks a link and gives the target object and where it was first written. |
| watch_summary.md | func × arg-position table: Ruby type/encoding vs Rust type/encoding. |
| watch_links.txt | Every `@` link on each side, with its target and a count. |
| watch_duel_data_ruby.bin / _rust.bin | `unlight:watch_duel:WATCHTEST01` `{:pl_id=>11,:foe_id=>12}`, 23 B. **Byte-identical.** |
| run1/* | The same set for the run without AWCS: Ruby 9085 B vs Rust 9865 B. |
| ../../r55c/x/mdec.py, cmp.py, valcmp.py, duel.py, seed.rb, run.sh | Decoder, comparers, client, preloader, runner. |

## Results (run2)

### 1. Values
- Ignoring encodings, both entries hold the same 269 `{:func,:args}` Hashes as a multiset.
- Object table size is equal: 1289.
- The order differs at 20 positions (60-67, 73, 75-78, 108-114). Each is a swap of the pl_* and foe_* action events inside one phase. The swaps come from the harness: the two clients' commands arrive in a different interleaving, and each server handles them in arrival order. Run1 shows the same kind of swaps at other positions. This is not a port difference.
- No negative integers or Bignums occurred, so N47-1 was not exercised here.

### 2. func name strings
- Ruby, all 37 caller-derived names are **US-ASCII**: `I"..\x06:\x06EF`. The name is `$3` of the regex match on `caller.first` in duel_controller.rb:1636-1642.
- Ruby, `duel_finish_handler` (from the `DUEL_FINISH_FUNC_STR` literal) is **UTF-8**.
- Rust: all 38 func names are UTF-8 (`ET`).
- Byte size is the same; only one byte differs (`F`→`T`), as at offset 0x39 in both hexdumps.

### 3. args encodings (Ruby → Rust)
| Ruby encoding | where (func: arg position) | why (Ruby) | Rust |
|---|---|---|---|
| **ASCII-8BIT** (no `I` wrapper) | All Strings that were also passed to an `sc_*` send. See the list below this table. | The generated send code runs `str.force_encoding("ASCII-8BIT")` **in place** on every String arg (protocol/command/command.rb:154), and `@act_command` keeps a reference to that same object. | UTF-8 |
| **US-ASCII** | duel_refill_card_phase_handler args[0], duel_refill_event_card_phase_handler args[0] (`"0,0,0,0,0"`) | Built by `ac_arr.join(",")` and never sent. | UTF-8 |
| **UTF-8** | duel_determine_move_phase_handler args[0][1] and duel_battle_result_phase_handler args[0][1] (`"Aliceさん"`/`"Bobさん"`); duel_message args[1] (`"あなた"`/`"相手"`); duel_finish_handler args[0] (`"Bob"`) | Built by `DUEL_NAME_WATCH.gsub` (a UTF-8 literal), or are UTF-8 constants. The winner name comes from the DB and was not mutated (a different object from the one sent in sc_determine_session). | UTF-8 (same) |

The ASCII-8BIT positions are:
- plEntrant_point_update_event_handler args[0];
- plEntrant_update_weapon_event_handler args[0..1];
- duel_attack/deffence_card_phase_start_handler args[0][0] and args[1][0];
- duel_attack/deffence_card_phase_finish_handler args[0][0], args[1][0] and args[2][0..3];
- duel_det_battle_point_phase_handler args[1][0..3];
- duel_determine_move_phase_handler args[1][2..5];
- duel_battle_result_phase_handler args[1][1..2].

Every row is in watch_summary.md. Totals:

| | Ruby | Rust |
|---|---|---|
| Strings | 285 ASCII-8BIT + 280 US-ASCII + 16 UTF-8 | 581 UTF-8 |
| `I` wrapper | Not on the ASCII-8BIT ones | On all |

The size difference is 285 × 5 B (`I`, ivar count, `;\x00` E-symlink, `T`) = **1425 B = 18847 − 17422**, exactly. Run1 gives 156 × 5 = 780 = 9865 − 9085.

Note: which strings are binary depends on object identity and on the order of send vs record. A string is binary in the final dump if any `sc_*` call received the *same object* before the last `CACHE.set`. The arrays are re-dumped on every command, so the value written later in the duel is what counts.

### 4. Object sharing (`@` links)
- Ruby links only the constant Strings `DUEL_NAME_FOE` (`"相手"`) and `DUEL_NAME_PL` (`"あなた"`) used as args[1] of `foe/plEntrant_duel_message_event_handler`:
  - `$[54][:args][1] → @7`, which is `"相手"`, first written at `$[1][:args][1]`;
  - `$[103][:args][1] → @14`, which is `"あなた"`, first written at `$[3][:args][1]`;
  - `$[237][:args][1] → @7`.
- Rust writes exactly the same 3 links to the same object indices, via `RVal::Shared` in db/watch_duel.rs `conv`.
- No other object is shared in Ruby in this run (0 links in run1). The func strings, the `ret` arrays and the `"…さん"` strings are all fresh objects per command.
- Handlers that could also pass `DUEL_NAME_PL`/`FOE` (AVOID_DAMAGE/CONSTRAINT/WEAPON_STATUS_UP paths) or reuse objects were not reached. The handlers seen are listed in the table at the end.

### 5. Hexdump excerpt (offset 0x00-0x4f; the first difference is at 0x39)
```
Ruby 00000030  6e 64 6c 65 72 06 3a 06 45 46 3a 09 61 72 67 73  |ndler.:.EF:.args|   func US-ASCII
Rust 00000030  6e 64 6c 65 72 06 3a 06 45 54 3a 09 61 72 67 73  |ndler.:.ET:.args|   func UTF-8
```
The first binary-vs-UTF-8 divergence is command [4] `plEntrant_update_weapon_event_handler`:
- Ruby: `"\x15 0,0,0,0,0,0,0,0,` (bare `"`);
- Rust: `I"\x15 ...\x06;\x00T`.

## Summary table (func × position; only String/link positions; Ruby vs Rust)
| func | position | Ruby | Rust |
|---|---|---|---|
| all 37 handler funcs | func | US-ASCII | UTF-8 |
| duel_finish_handler | func | UTF-8 | UTF-8 |
| duel_finish_handler | args[0] winner name | UTF-8 | UTF-8 |
| duel_refill_card_phase_handler / duel_refill_event_card_phase_handler | args[0] | US-ASCII | UTF-8 |
| plEntrant_point_update_event_handler | args[0] | ASCII-8BIT | UTF-8 |
| plEntrant_update_weapon_event_handler | args[0], args[1] | ASCII-8BIT | UTF-8 |
| duel_attack_card_phase_start_handler / duel_deffence_card_phase_start_handler | args[0][0], args[1][0] | ASCII-8BIT | UTF-8 |
| duel_attack_card_phase_finish_handler / duel_deffence_card_phase_finish_handler | args[0][0], args[1][0], args[2][0..3] | ASCII-8BIT | UTF-8 |
| duel_det_battle_point_phase_handler | args[1][0..3] | ASCII-8BIT | UTF-8 |
| duel_determine_move_phase_handler | args[0][1] "Xさん" | UTF-8 | UTF-8 |
| duel_determine_move_phase_handler | args[1][2..5] | ASCII-8BIT | UTF-8 |
| duel_battle_result_phase_handler | args[0][1] "Xさん" (or nil) | UTF-8 | UTF-8 |
| duel_battle_result_phase_handler | args[1][1..2] | ASCII-8BIT | UTF-8 |
| plEntrant_duel_message_event_handler | args[1] | UTF-8, `@14` link on reuse | UTF-8, `@14` link on reuse |
| foeEntrant_duel_message_event_handler | args[1] | UTF-8, `@7` link on reuse | UTF-8, `@7` link on reuse |

Handlers observed in run2, with the number of times each was recorded:

| Handler | Count |
|---|---|
| plEntrant_point_update_event_handler | 17 |
| foe_entrant_battle_card_add_action_handler | 17 |
| pl_entrant_battle_card_add_action_handler | 16 |
| pl_entrant_move_card_add_action_handler | 12 |
| foe_entrant_move_card_add_action_handler | 12 |
| pl_entrant_move_action_handler | 12 |
| duel_attack_card_phase_start_handler | 11 |
| duel_attack_card_phase_finish_handler | 11 |
| duel_deffence_card_phase_start_handler | 11 |
| duel_deffence_card_phase_finish_handler | 11 |
| duel_det_battle_point_phase_handler | 11 |
| duel_battle_result_phase_handler | 11 |
| plEntrant_clear_card_locks_event_handler | 10 |
| turn phases, refill, move phase start/finish, determine_move, set_direction, init_done, on_passive | 6 each |
| attack_done / deffence_done | 5–6 |
| duel_finish_turn_phase_handler | 5 |
| use_feat | 1–3 |
| duel_message | 2–3 |
| plEntrant_damaged_event_handler | 2 |
| update_weapon | 1 |
| duel_bonus | 1 |
| duel_finish_handler | 1 |

Integer, true, false and nil positions match in type on all rows (watch_summary.md).

## Conclusion for F3
- Confirmed with real servers: Ruby writes func names as US-ASCII and Rust as UTF-8. Same size, 1 byte differs per string.
- Every String that went through an `sc_*` send is ASCII-8BIT in Ruby, because the send path mutates it in place. Rust writes these as UTF-8, 5 B larger each.
- `join` strings that are never sent are US-ASCII in Ruby and UTF-8 in Rust.
- Strings built from UTF-8 literals or gsub are UTF-8 on both sides.
- Object sharing matched in this duel: 3 links, both to `DUEL_NAME_FOE`/`DUEL_NAME_PL`, at the same indices on both sides.
- Loaded values are equal. Rust's entry is larger by 5 B per Ruby-binary String: +8.2 % here (+1425 B over 269 commands).
