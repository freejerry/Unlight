# Round 55 A: seeded run-based differential of every client command (Lobby, Data, Match, RaidData, RaidRank, GlobalChat) at 89927e1

BRIEF rules followed: no tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory were read. Rust comments were ignored. `/home/user/Unlight` was not modified. No git command that changes state was run; `git fetch` only updated FETCH_HEAD. Baseline is pre-2.7 production Ruby: `blank?` is defined and `Module#name` returns an unfrozen string (`scratchpad/r53a/qbin/asblank.rb`, copied to `r55a/asblank.rb`).

## Result in one paragraph

- **Runs:** 1,897 login-plus-sequence runs (1,037 single-vector runs and 860 random sequences of 1–8 commands), with 4,972 command steps over 125 receive commands in 6 servers.
- **New behaviour differences: 0.**
- **What did differ:** every frame or DB difference was traced to one of these causes:
  - (a) Kernel#rand: `cs_draw_lot`, the α/β vortex-finder items, and the Match room-id hash. The non-random effects of these commands are identical.
  - (b) A harness artefact that I proved and removed:
    - RubyInline stub;
    - quiescence window shorter than Ruby's 500-insert transaction;
    - a port collision between two of my own workers.
  - (c) One timer-phase keep-alive in Match.
- **Prior items in scope:** no previously reported item was hit.
  - The lobby login matched in all runs, including login-bonus suppression and the `login_cert` keys once `UNLIGHT_CONSTDATA_ENCRYPTKEY`/`UNLIGHT_IMAGEFILE_HASHKEY` are set; the latter is the known R52C env item.
  - Errors were the same on both sides: Ruby raised inside a handler and Rust produced the same silence or the same frames, the same DB, and the same connection state.

## Setup

**Code under test.** `git fetch origin rust-backend` gives `89927e1d680617f99bd0c21b5c1ecc4237b2ad2f`, still the newest. `git archive 89927e1 server-rs app/server` was extracted to `scratchpad/r55a/src`.
- Build: `cargo build --release --offline -p unlight-server` (shared target dir `scratchpad/r8target`). Binary: `scratchpad/r55a/unlight-server`.
- `app/server/src` at 89927e1 is byte-identical to the checkout (`git diff --stat a5e332a 89927e1 -- app/server` is empty).

**Ruby side.** Real, unmodified Ruby 2.7.8 entry files (`lobby.rb`, `data_lobby.rb`, `matching.rb`, `raid_data.rb`, `raid_rank.rb`, `global_chat.rb`). Template: `scratchpad/r55a/tpl/rb`, a copy of r54b's deployment tree. It differs from the repo only in the deployment files:
- `db_config.rb` (memcached port);
- `server_ip.rb`, `crypt.rb`, `locale_constants.rb`, `script/constdata_keys.rb`;
- log-size caps in `constants.rb`.

**RubyInline.** The product compiles five C functions with RubyInline:
- `param64_to_point`, `point_to_param64`, `param32_to_point`, `point_to_param32` in chara_card_slot_inventory.rb:268-318;
- `param_to_point` in weapon_card.rb:106.

The earlier harness stub made `inline` a no-op, so those methods did not exist (see H1 below). This round's `scratchpad/r55a/stub/inline.rb` defines each function in Ruby with the C integer semantics: `NUM2ULL` masking to 64 bits, `(int)` truncation to signed 32 bits, the sign bit at bit 7, and 32/64-bit shifts. It was spot-checked: `param32_to_point(0xF0F0,0xFF00,8)=240` and `point_to_param64(0xFF,-1,0xF0,4)=2^64-1`, as the C code gives.

**Rust side.** `unlight-server --service <svc> --db <copy> -p <port>` with:
- `UNLIGHT_MEMCACHE` set to the worker's own memcached;
- `UNLIGHT_SV_IP=localhost`;
- `UNLIGHT_CONSTDATA_ENCRYPTKEY=testconstkey`, `UNLIGHT_IMAGEFILE_HASHKEY=testimagekey` (the Ruby harness file's values).

**Databases.** All were built from `r53a/qbase.db`: the schema comes from Ruby `create_table`, and the master data was loaded with the product's `import_csv_data.rb` (1,527 chara cards, 3,216 quests, 456 items, 330 shop rows, 824 parts, 1,205 achievements). Seeding used only Ruby model calls, run in the Ruby tree:
- `x/seed.rb` → `base0.db`:
  - `Avatar.regist` for players 14–19 (avatars 5–10).
  - Avatar 5 (player 14) got 100,000 gems, 26 items, 18 chara cards including duplicates and coins, 6 weapon cards and 3 event cards, 14 parts.
  - Friend links 14↔15 (friend), 14→16 and 17→14 (requests), 14 blocks 18, 11↔14 (friend).
  - Two cards and one weapon were moved into Deck 1 with sqlite.
- `x/seed_rank.rb` → `base_data.db`: points for avatars 1–10 and `TotalDuelRanking/TotalQuestRanking.update_ranking`, `WeeklyDuel/WeeklyQuestRanking.update_ranking`, `EstimationRanking::update_total_*`, `TotalEventRanking::start_up`.
- `x/seed_raid.rb` → `base_raid.db`: avatar 5 uses an α vortex detector (item 79), which creates profound 1 (hash `605f9f0d11e`). Avatars 6 and 1 join it through `get_profound_from_hash`.

**Per run.**
1. Copy the base DB to the Ruby `data/game_dev2.db` and to the Rust DB; the two copies are byte-identical.
2. In both copies set every non-null `players.login_at` and every `avatars.last_recovery_at` to now−60 s, with the same value in both. This suppresses the Kernel#rand login bonus and keeps energy recovery out of the run window.
3. For Match only, set `channels.port` to each side's own port; that column is excluded from the diff.
4. FLUSH both memcached instances and start both servers fresh.
5. One client per side runs the negotiation (cmd 0, uid) and the XOR-encrypted login (cmd 1), then the commands one at a time. Both sides are sent the step at the same moment. A step ends when both sides have been silent for 0.35 s (at least 0.25 s, at most 4 s).
6. A final `cs_keep_alive` probe tests whether the connection is alive. Then close, wait 0.6 s, stop both servers, dump both DBs in full (all tables, by rowid) and diff them.

**Normalisation.**
- **Frames.** Decrypted and decoded from the Ruby `SEND_COMMANDS` tables, including zlib for compressed commands. They are compared byte for byte.
  - The only tolerance is "near": the same command and length, differing in one 4-byte integer by ≤3. It matched only `sc_energy_info`'s remaining-recovery seconds at login (1737 vs 1736), which is `get_next_recovery_time` against Time.now.
  - Match room ids (`Digest::MD5.hexdigest((Time.now.to_i+rand(1024)).to_s)[0..10]`, match.rb:19) are replaced per side by `RRRRRRRRRRR`. The same placeholder in a command argument is replaced by that side's room id.
- **DB.** A datetime string is replaced by `NOW<pattern>` only when it is at or after run start − 150 s, and the digit pattern is kept, so formatting differences would still show. Every other value is compared exactly.

**Ports and logs.**
- Ports: 22900–22959, i.e. `22900 + svc_base + 2k` with svc_base lobby 0, data 10, match 20, raid-data 30, raid-rank 40, global-chat 50.
- Memcached: 11283/11282 for worker 0, 11301–11306 and 11341–11346 for the extra workers.
- Logs: Ruby's `bin/pids/*.log` and stdout and Rust's stdout (RUST_LOG=warn) were truncated per run. Only F/E/W lines were kept in the result records, and logs over 5 MB were cleared.

**Teardown.**
- All r55a servers and memcached instances were stopped, and the worker directories were deleted.
- Processes from the sibling sessions r55b/r55c (ports 23000+, memcached 11277–11281) were left alone and never collided with mine.
- Disk: 46 GB free. r55a now takes 135 MB.

**Files** (all under `scratchpad/r55a/`):
- `x/h.py` (harness), `x/gen.py` (vectors), `x/mkjobs.py`, `x/mkjobs2.py`, `x/run.py`, `x/ana.py`, `x/cov.py`;
- `x/cmds.json`, `x/sends.json` (command tables dumped from the Ruby `RECEIVE_COMMANDS`/`SEND_COMMANDS`);
- `out/*_res*.jsonl`: every step's frames per side, the DB diff, and Ruby/Rust error lines.

## Argument vectors (derived from the seeded DB)

**Id pools** (avatar 5 = player 14):
- Own card inventories 5, 11, 12, 14, 15, 21, 22, 25, 26, 28; other players' 1, 3, 29, 31.
- Own slot inventories 1, 2, 3, 7, 9.
- Own item inventories 1–26 (each item kind); other player's 27, 30.
- Own parts 7–35; other players' 1, 13, 36.
- Player ids 11, 12, 14 (self), 15–20, 41, 42 (CPU); avatar ids 1–10.
- Shop articles taken from `shops`, for example:
  - item 1 @500, item 5 @200 × 500 (exactly 100,000 gems) and × 501;
  - coin-priced item 38;
  - event cards 1 and 21 (21 × 2 = all gems);
  - chara cards 1, 11, 21 (× 100), 10012 (coins);
  - parts 69, 213, 269 (coins), 4 (already owned).
- Exchange targets 2, 3, 12, 1002, 5001.
- Combine lists from weapon/event slot ids.
- Notice indices against the seeded notice `1:1,3_9_3_0|1:285,3_10_1_0`.
- Profound 1, inventories 1–3, hash `605f9f0d11e` and a 10-character prefix of it.
- Ranking kinds 0–6 and 255 (char −1).
- Names: own, other, empty, 40 chars, Japanese, quotes, space.

**Boundary values:** 0, −1, 2^31−1, 99999 (nonexistent), other players' ids.

**Malformed frames** for every command with fields: empty body, body minus its last byte, and body plus 2 extra bytes. There are also invalid command numbers `n`, `n+1` and 999. `n` reaches Ruby's off-by-one `cmd[0] > @func_list.size` (ulserver.rb:80): `nil.call` raises and is rescued.

**Logins:** player 14 by default, 15 in 15% of random sequences, and player 20 (no avatar) whenever a sequence contains `cs_create_avatar`.

## Coverage table (command → vectors run → result)

Columns:
- *vec*: single-vector runs.
- *steps*: total executions, including inside random sequences.
- *same*: identical frames.
- *near*: time-derived int ±3.
- *first-diff*: first divergent step of a run.
- *after*: later steps of an already-diverged run.

Every run is also covered by a full-DB comparison and by the connection-state probe. Both were identical except in the runs listed under "Differences observed".

### Lobby (1,023 runs: 643 singles, 380 sequences; seed 55 and 57)
| command | vec | steps | same | near | first-diff | after | note |
|---|---|---|---|---|---|---|---|
| negotiation+login | – | 1023 | 1011 | 12 | 0 | 0 | near = sc_energy_info remaining seconds |
| cs_keep_alive | 1 | 5 | 5 | 0 | 0 | 0 | |
| cs_request_avater_info | 1 | 3 | 3 | 0 | 0 | 0 | |
| cs_update_card_inventory_info | 80 | 297 | 297 | 0 | 0 | 0 | incl. Ruby SQLite NOT NULL raise, same silence in Rust |
| cs_update_slot_card_inventory_info | 52 | 198 | 198 | 0 | 0 | 0 | |
| cs_update_deck_name | 27 | 92 | 92 | 0 | 0 | 0 | |
| cs_create_deck | 1 | 2 | 2 | 0 | 0 | 0 | |
| cs_delete_deck | 10 | 36 | 36 | 0 | 0 | 0 | |
| cs_create_avatar | 12 | 46 | 46 | 0 | 0 | 0 | player 20 |
| cs_check_avatar_name | 14 | 53 | 53 | 0 | 0 | 0 | |
| cs_update_current_deck_index | 10 | 44 | 44 | 0 | 0 | 0 | |
| cs_request_friend_list | 1 | 1 | 1 | 0 | 0 | 0 | |
| cs_request_exchangeable_info | 13 | 67 | 67 | 0 | 0 | 0 | Ruby always raises (`exchageable` on AvatarEvent); Rust same silence |
| cs_request_exchange | 12 | 49 | 49 | 0 | 0 | 0 | successful exchange 2←1,1 identical incl. 2 empty sc_update_achievement_info |
| cs_request_combine | 32 | 107 | 104 | 0 | 3 | 0 | 3 = stub artefact H1; 20 reruns identical |
| cs_avatar_update_check | 1 | 4 | 4 | 0 | 0 | 0 | |
| cs_avatar_use_item | 20 | 76 | 76 | 0 | 0 | 0 | vortex detector: random profound row (R1) |
| cs_request_shop_info | 8 | 33 | 33 | 0 | 0 | 0 | |
| cs_avatar_buy_item | 38 | 151 | 151 | 0 | 0 | 0 | ×500 exact-gems rerun with long window identical (H2) |
| cs_avatar_buy_slot_card | 34 | 119 | 119 | 0 | 0 | 0 | amount 0: both close the connection (EOF) |
| cs_avatar_buy_chara_card | 28 | 98 | 98 | 0 | 0 | 0 | ×100 rerun identical (H2) |
| cs_avatar_buy_part | 22 | 71 | 71 | 0 | 0 | 0 | |
| cs_request_real_money_item_info | 1 | 3 | 3 | 0 | 0 | 0 | |
| cs_real_money_item_result_check | 6 | 27 | 27 | 0 | 0 | 0 | |
| cs_request_friend_info | 1 | 3 | 3 | 0 | 0 | 0 | |
| cs_friend_apply | 17 | 77 | 77 | 0 | 0 | 0 | |
| cs_friend_confirm | 16 | 60 | 60 | 0 | 0 | 0 | |
| cs_friend_delete | 16 | 65 | 65 | 0 | 0 | 0 | |
| cs_draw_lot | 8 | 30 | 17 | 0 | 12 | 1 | rand (R1) |
| cs_copy_card | 13 | 49 | 49 | 0 | 0 | 0 | |
| cs_set_avatar_part | 18 | 72 | 72 | 0 | 0 | 0 | |
| cs_parts_vanish_check | 1 | 3 | 3 | 0 | 0 | 0 | |
| cs_part_drop | 18 | 65 | 65 | 0 | 0 | 0 | |
| cs_achievement_clear_check | 5 | 19 | 19 | 0 | 0 | 0 | |
| cs_achievement_special_clear_check | 10 | 32 | 32 | 0 | 0 | 0 | Ruby raises `include?` on Integer; same silence |
| cs_notice_clear | 11 | 36 | 36 | 0 | 0 | 0 | |
| cs_request_sale_limit_info | 1 | 2 | 2 | 0 | 0 | 0 | |
| cs_request_achievement_info | 1 | 1 | 1 | 0 | 0 | 0 | |
| cs_event_serial_code | 6 | 25 | 25 | 0 | 0 | 0 | (no serial rows seeded) |
| cs_block_apply | 16 | 61 | 61 | 0 | 0 | 0 | |
| cs_new_profound_inventory_check | 1 | 4 | 4 | 0 | 0 | 0 | |
| cs_change_favorite_chara_id | 12 | 56 | 56 | 0 | 0 | 0 | |
| cs_change_result_image | 11 | 47 | 47 | 0 | 0 | 0 | |
| cs_lobby_chara_dialogue_start | 1 | 7 | 7 | 0 | 0 | 0 | |
| cs_lobby_chara_dialogue_update | 1 | 6 | 6 | 0 | 0 | 0 | |
| cs_lobby_chara_select_panel | 7 | 25 | 25 | 0 | 0 | 0 | |
| cs_infection_collabo_serial_code | 5 | 22 | 22 | 0 | 0 | 0 | |
| cs_clamps_click | 1 | 5 | 5 | 0 | 0 | 0 | |
| cs_clamps_appear_check | 1 | 5 | 5 | 0 | 0 | 0 | rand draws (EVENT_201412_RATE) produced no appearance on either side |
| cs_get_notice_selectable_item | 8 | 32 | 32 | 0 | 0 | 0 | |
| cs_profound_notice_clear | 7 | 33 | 33 | 0 | 0 | 0 | |
| cs_inventory_update_check | 1 | 3 | 3 | 0 | 0 | 0 | |
| cs_deck_max_check | 1 | 8 | 8 | 0 | 0 | 0 | |
| logout | 1 | 5 | 5 | 0 | 0 | 0 | |
| invalid cmd 55 / 56 / 999 | 3 | 10 | 10 | 0 | 0 | 0 | |

### Data (269 runs: 119 singles, 150 sequences; base_data.db; seed 56). 0 differences.
| command | vec | steps | same | note |
|---|---|---|---|---|
| login | – | 269 | 269 | |
| cs_keep_alive | 1 | 5 | 5 | |
| cs_create_avatar_success | 1 | 7 | 7 | |
| cs_request_other_avatar_info | 16 | 104 | 104 | own/other/0/−1/nonexistent; `CACHE "oa#{id}"` re-read |
| cs_request_story_info | 9 | 59 | 59 | ids 1, 5, 302, 0, −1, 99999 |
| cs_request_friends_info | 1 | 9 | 9 | |
| cs_request_friend_list | 12 | 76 | 76 | types 0–3, 9; offset/count 0/−1 |
| cs_friend_invite | 7 | 51 | 51 | |
| cs_send_comeback_friend | 6 | 29 | 29 | |
| cs_check_exist_player | 8 | 54 | 54 | |
| cs_request_channel_list_info | 1 | 5 | 5 | |
| cs_request_rank_info | 19 | 122 | 122 | kinds 0–6, 255 × server_type 0/1 |
| cs_request_ranking_list | 14 | 88 | 88 | populated total/weekly rankings |
| cs_find_avatar | 14 | 99 | 99 | incl. empty prefix (all avatars) |
| cs_get_profound | 6 | 33 | 33 | |
| logout, invalid 17/18/999 | 4 | 30 | 30 | |

### Match (295 runs: 115 singles, 180 sequences; seeds 58 and 59; room-id substitution from the second batch on)
| command | vec | steps | same | first-diff | after | note |
|---|---|---|---|---|---|---|
| login | – | 295 | 295 | 0 | 0 | |
| cs_keep_alive | 2 | 18 | 17 | 1 | 0 | timer phase (T1) |
| cs_request_match_list_info | 2 | 19 | 17 | 0 | 2 | after = room id before substitution |
| cs_add_quickmatch_list | 14 | 96 | 96 | 0 | 0 | |
| cs_quickmatch_cancel | 2 | 24 | 24 | 0 | 0 | |
| cs_create_room | 20 | 173 | 165 | 8 | 0 | 8 = rand room id in the first batch (R1); 0 after substitution |
| cs_room_join | 17 | 123 | 123 | 0 | 0 | incl. own real room id |
| cs_room_exit | 2 | 20 | 20 | 0 | 0 | |
| cs_room_delete | 14 | 118 | 118 | 0 | 0 | incl. real room id, twice |
| cs_request_matching_info | 2 | 14 | 14 | 0 | 0 | |
| cs_select_game_session | 12 | 84 | 84 | 0 | 0 | undefined in both (method_missing / "undefined method") |
| cs_match_finish | 2 | 18 | 18 | 0 | 0 | |
| cs_achievement_clear_check | 2 | 10 | 10 | 0 | 0 | |
| cs_room_friend_check | 16 | 132 | 132 | 0 | 0 | incl. real room id |
| logout, invalid 16/17/999 | 8 | 74 | 74 | 0 | 0 | |

### RaidData (195 runs: 115 singles, 80 sequences; base_raid.db; seed 60)
| command | vec | steps | same | first-diff | note |
|---|---|---|---|---|---|
| login | – | 195 | 195 | 0 | includes sc_resend_profound_inventory of profound 1 |
| cs_keep_alive | 1 | 6 | 6 | 0 | |
| cs_avatar_use_item | 12 | 53 | 51 | 2 | 2 = β detector (inv 12) creates a random profound (R1) |
| cs_request_ranking_list | 11 | 38 | 38 | 0 | |
| cs_request_rank_info | 8 | 38 | 38 | 0 | |
| cs_request_notice | 1 | 5 | 5 | 0 | |
| cs_request_update_inventory | 9 | 39 | 39 | 0 | |
| cs_give_up_profound | 8 | 28 | 28 | 0 | |
| cs_check_vanish_profound | 7 | 17 | 17 | 0 | |
| cs_check_profound_reward | 1 | 3 | 3 | 0 | |
| cs_update_boss_hp | 8 | 29 | 29 | 0 | |
| cs_update_current_deck_index | 9 | 46 | 46 | 0 | |
| cs_get_profound | 7 | 20 | 20 | 0 | own hash, prefix, empty, junk |
| cs_request_profound_hash | 6 | 23 | 23 | 0 | |
| cs_change_profound_config | 10 | 40 | 40 | 0 | |
| cs_send_profound_friend | 6 | 28 | 28 | 0 | |
| cs_profound_notice_clear | 7 | 28 | 28 | 0 | |
| logout, invalid 19/20/999 | 4 | 21 | 21 | 0 | |

### RaidRank (71 runs: 31 singles, 40 sequences; seed 61). 0 differences.
cs_request_ranking_list 11 vec / 85 steps; cs_request_rank_info 8/52; cs_get_profound_result_ranking 7/50; keep_alive 1/5; logout 1/8; invalid 7/8/999 3/18. All same.

### GlobalChat (44 runs: 14 singles, 30 sequences; seed 62). 0 differences.
cs_add_help_list 9 vec / 105 steps (incl. empty, Japanese, 300/1000-char, repeat key); keep_alive 1/9; logout 1/7; invalid 5/6/999 3/27. All same.

## Differences observed and their disposition (none is a port difference)

### R1. Kernel#rand-driven outputs (expected; only non-random effects compared)
- **cs_draw_lot** (rare_card_lot.rb:146/178): 12 single and sequence steps.
  - Same on both sides: the first frame (`sc_use_item(<ticket>)`) and ticket consumption.
  - Same: one `lot_logs` row per draw and the closing `sc_draw_rare_card_success`.
  - Different: the reward kind and id, `lot_logs.description`/`geted_lot_no`, and the reward rows. These follow from the random reward.
  - The follow-on achievement frames were checked on deterministic paths:
    - Rust R0294 got event card 33 and cleared achievement 376 / added 377. The same achievement path fires identically on both sides in the deterministic event-card purchase (T0057/T0058).
    - Chara-card gains send 2 empty `sc_update_achievement_info` on both sides (exchange S0222/S0223; ×100 purchase Q0074b).
- **Vortex detectors.** Lobby `cs_avatar_use_item(11)` (item 79) and RaidData `cs_avatar_use_item(12)` create a profound with a random `data_id`/hash/map/pos.
  - Same: `sc_use_item`, profound/profound_inventory row creation, the finish frame.
  - Different: `score` and close_at, which follow from the random `data_id`.
- **Match `cs_create_room`.** The room id is MD5(Time.now.to_i+rand(1024)) (match.rb:19). In the first batch, 8 steps differed only in the 11-character id. After per-side substitution: 0 differences in 167 create_room steps and in every later join/delete/friend_check/list step.

### H1. Harness artefact: RubyInline stub (fixed, rerun identical)
- **Symptom.** In the first Lobby batch, `cs_request_combine('1,2')`, `('1,2,3')` and `#extra` failed in Ruby with `undefined method 'param32_to_point' for CharaCardSlotInventory` and sent nothing. Rust sent `sc_combine_result(0,1,1)`.
- **Cause.** The earlier rounds' `stub/inline.rb` made `inline` a no-op. In production, RubyInline compiles `param32_to_point` (chara_card_slot_inventory.rb:308-318), so the Ruby crash was not production behaviour.
- **Fix.** I replaced the stub with a faithful Ruby rendering of all five builder.c functions (see Setup).
- **Result.** All 20 combine singles plus 66 combine steps in 80 sequences were identical, including the Ruby-side raise `undefined method 'combine_cases' for EventCard` (event card as base: '1,7', '3,7', '5,8,9'), where Rust gives the same silence.
- **Note for other rounds.** Any earlier Ruby run that touched combine params through the no-op stub (combine, weapon data with combine params) did not reflect production Ruby.

### H2. Harness artefact: quiescence window vs long Ruby transactions (rerun identical)
- **Runs affected.** `cs_avatar_buy_item(0,5,500)` (T0035, Q0022, Q0036, Q0069) and `cs_avatar_buy_chara_card(0,21,100)` (Q0074).
- **Symptom.** Rust had more `item_inventories`/`card_inventories` rows, or frames landed one step later.
- **Cause.** Ruby (and Rust too) needs more than 4 s for 500 committed inserts. EventMachine writes nothing until the handler returns, so the 0.35 s silence window closed early, and the server was killed before it finished.
- **Rerun.** With quiet = 3–40 s and maxw = 90–200 s (`out/re1.jsonl`, `out/re2.jsonl`), all were identical: 502 frames each (`sc_get_item(34..533,5)`, `sc_use_coin('')`, `sc_update_gems(0)`), the same 500 rows, gems 0. The follow-on `buy_part` gives `sc_error_no(20)` on both.

### H3. Harness artefact: port collision between my own workers (discarded and rerun)
- **Cause.** In my first port formula, `match` worker 6 shared ports 22972/22973 with `raid-data` worker 1, and two runs briefly shared worker directories.
- **Symptom.** The affected records (`out/rd_res1_bad.jsonl`, the first `match2` attempt, and the overlapping tail of `match_res0.jsonl`) showed Match frames (`sc_channel_join_success(1)`) on RaidData sockets and random EOFs.
- **Fix.** All were discarded. The formula was made collision-free, and the affected jobs were rerun: `rd_res1.jsonl` (0 differences) and `m3_res*.jsonl`.
- **Lobby.** One lobby run (T0056) overlapped a manual rerun; rerun alone, it was identical.

### T1. Match timer-phase keep-alive (1 of 1,177 Match steps; not attributable)
- **Observation.** R0094 (m3): Rust sent two `sc_keep_alive` for one `cs_keep_alive`; Ruby sent one. All other frames and the DB were identical.
- **Mechanism.** `check_connection_sec` (ulserver.rb:264-286) pings the connections whose login minute's second-group contains the current wall-clock second.
  - The 6 s PeriodicTimer is re-armed after the callback on both sides (EM and ticks.rs), so the phase depends on each process's start time and drift.
  - One side's tick can land inside the 6 s group during a step while the other's lands before or after it, or skips the group.
- **Verdict.** Not reproducible by construction. Each server's tick phase depends on its own start time, so this is not a port difference. The deterministic part (the keep-alive reply itself) matched in all 1,177 Match steps.

## Findings (BRIEF format)

No new findings. No behaviour difference between Ruby (production-equivalent harness) and Rust 89927e1 was observed for any receive command of Lobby, Data, Match, RaidData, RaidRank or GlobalChat:
- with valid ids from the seeded DB;
- with boundary and other-player ids;
- with malformed lengths;
- with invalid command numbers;
- in 860 random multi-command sequences.

Compared: decoded response frames, full DB dumps (all tables; only timestamps inside the run window normalised, with their format kept) and connection state. Ruby handler exceptions (about 25 distinct kinds, e.g. `exchageable` on AvatarEvent, `include?` on Integer in `achievement_special_clear_check`, `NOT NULL card_inventories.position`, nil `unpack` on truncated frames, `odd number of arguments for Hash` in notice args, buy_slot_card amount 0 closing the socket) produced exactly the same frames, DB and connection state in Rust.

Already-known items touched:
- **R52C login_cert key env:** Rust needs the two env vars to send Ruby's keys; this is the known item, and I set them.
- **H4 (login-bonus table):** not exercised, because the login bonus was deliberately suppressed (rand).
- **N47-1 and the other memcached byte-format items:** not exercised, because each side has its own memcached.

## Limits (what this run does not cover)
- **One client per server.** Interactions with a second online player were not driven: friend notices to an online friend, room join by another player and match start, profound co-op damage by others. Match was single-player only; quickmatch pairing, duels and CPU rooms are out of scope.
- **Random draws.** Kernel#rand outcomes were not equalised. For draw_lot, vortex creation and room ids, only the non-random effects were compared (listed in R1). Combine draws `rand` only on a matching combine case, and none of the seeded weapon/material lists hit one (result code 0 on both), so random combine success paths were not reached.
- **Unseeded data.** `event_serials` and `infection_collabo_serials` were empty, so only the failure path of the serial commands ran. Valid seeded profound ids, hash and rankings were present.
- **Time windows.** Time-dependent branches (sales, event windows, energy recovery ticks, profound expiry) were run only at "now". Login bonus and recovery were deliberately kept out of the window.

## Coverage stats
- **Services:** 6.
- **Receive commands:** 125 (55 Lobby, 17 Data, 16 Match, 19 RaidData, 7 RaidRank, 5 GlobalChat, counting negotiation/login/logout/keep_alive). **125/125 exercised (100%)**, plus 18 invalid command numbers (3 per service).
- **Runs:** 1,897 (1,037 single-vector, 860 random sequences).
- **Command steps:** 4,972, plus 1,897 logins and 1,897 probes.
- **Frame differences:** 0 unexplained. 26 first-divergence steps:
  - 22 rand (R1): 12 Lobby draw_lot, 2 RaidData detector, 8 Match room ids before substitution;
  - 3 stub (H1);
  - 1 timer phase (T1).
  - H2/H3 records were replaced by reruns.
- **DB differences:** 0 unexplained. 13 Lobby + 2 RaidData runs had DB differences, all rand (R1) or H2 before rerun.
- **Findings:** 0 new (0 high, 0 medium, 0 low).
