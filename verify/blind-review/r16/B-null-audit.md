# Round 16 / B: audit of our NULL findings against the real schema (rb = f5aaee4)

Read only. Blindness rules followed. I did not re-review code beyond what each classification needed. Sources: every `set_schema`, `create_table` and `DB.alter_table` block in app/server/src/model/*.rb (77 model files, parsed by script into `r16/schema.tsv`), plus app/server/script/ and app/server/data/.

## 0. Method and the schema that is actually in use

- **Ruby.** Each model runs `create_table unless table_exists?`, then `DB.alter_table ... add_column ... unless columns.include?`. `import_csv_data.rb` uses `create_table!`, which rebuilds from the same `set_schema`.
  - **No nullability changes anywhere.** A grep of app/server for `alter_table`, `add_column`, `set_column_*`, `drop_column`, `NOT NULL` and `DEFAULT` found only `add_column` calls. Each one adds a column with a `:default`, apart from three without one: `avatar_notices.send_at`, `achievement_inventories.end_at` and `event_quest_flag_inventories.avatar_id`. None sets or relaxes NOT NULL.
  - **No migrations.** app/server/db/ is empty.
  - **One SQL file.** app/server/data/csv/kr/tower.sql is an operator data load (MySQL INSERTs, KR tower data). It has no DDL. Its NULLs fall in the `chara_cards`, `cpu_card_datas` and `feat_inventories` rows, in trailing timestamp-like columns: `feat_inventories (…, NULL, NULL)` are created_at and updated_at.
- **Rust.** `db::ensure_models` (server-rs/crates/unlight-server/src/db/mod.rs:146-185) runs the `create`/`add` SQL in protocol/model_migrations.json.
  - **NOT NULL set matches Ruby.** I extracted every NOT NULL from that JSON. Apart from `id`, the set is exactly Ruby's: `card_inventories.position`, `achievement_inventories.state` and the 30 `quests.quest_land_id_X_Y` / `next_X_Y` columns.
  - **Defaults match.** r1 18-achievement-scripts.md:292 already compared defaults column by column and found them equal.
  - Rust's own tables (`rs_cache`, `quest_saves`, `import_temp`) are not game tables.

### 0.1 NOT NULL columns (complete: 32)

| Table.column | Ruby | Default |
|---|---|---|
| card_inventories.position | card_inventory.rb:24 | 0 |
| achievement_inventories.state | achievement_inventory.rb:22 | 0 |
| quests.quest_land_id_{0..4}_{0..2} (15) | quest.rb:33,35,37,40,42,44,46,48,50,52,54,56,58,60,62 | 0 |
| quests.next_{0..4}_{0..2} (15) | quest.rb:34,36,38,41,43,45,47,49,51,53,55,57,59,61,63 | 0 |

### 0.2 Columns with defaults

`r16/defaults.txt` has the full list (about 480 column rows across 77 models, generated from schema.tsv), followed by the list of nullable columns that have **no** default.

**Caveat for `(alter)` defaults.** In these tables `set_schema` declares no default, and the default comes only from the `alter_table add_column` branch. That branch runs only on databases older than the column. On a fresh database (Ruby `create_table`, or Rust from the same JSON), these columns have **no** default:
- `avatar_quest_inventories.before_avatar_id`
- `card_inventories.before_deck_id`
- `chara_card_slot_inventories.before_deck_id`
- `match_logs.lose_bp`, `a_deck_cost`, `b_deck_cost`
- `profounds.map_id`, `found_avatar_id`, `defeat_avatar_id`
- `total_chara_vote_rankings.server_type`

None of the open findings below depends on one of these columns.

**Nullable, no default, and relevant here** (everything else touched by a finding has a default):
- `avatars.name`
- `players.name`, `salt`, `verifier`, `session_key`
- `chara_cards.name`, `charactor_id`
- `charactors.name`
- `event_cards.event_no`
- `passive_skills.passive_skill_no`, `pow`
- `feats.feat_no`, `pow`
- `feat_inventories.feat_id`
- `passive_skill_inventories.passive_skill_id`
- `monster_treasure_inventories.num`, `step`, `treasure_data_id`
- `event_quest_flag_inventories.quest_flag`
- `estimation_rankings.rank_index`
- `profounds.data_id`, `state`, `pos_idx`
- `profound_inventories.profound_id`
- `avatar_quest_inventories.quest_id`, `status`
- `card_inventories.chara_card_id`
- `chara_card_slot_inventories.card_position`
- `rare_card_lots.article_id`
- `quests.quest_map_id`

### 0.3 Columns that code itself can leave NULL (the STANDS-CODE sources)

| Column | Writer | Status of related findings |
|---|---|---|
| players.server_type, players.tutorial | authserver.rb:30 `register` and :161 `cs_update_tuto_play` with the trailing field truncated (r1 01 F7c). Ruby `pl.server_type = nil` puts an explicit NULL in the INSERT. Rust stores NULL too (r2 01 F7c FIXED). | No open finding. r1 02 #12 (`server_type IS ?`) is FIXED. |
| avatars.server_type | lobby_controller.rb:89 `Avatar.regist(..., @player.server_type)` copies a NULL player server_type. | No open finding. |
| chara_card_slot_inventories.card_position | client nil in `cs_update_slot_card_inventory_info` (avatar.rb:1386; Rust live_avatar.rs:1046-1049). | r4 B1 and r10 C N2 are FIXED. |
| players.session_key / verifier | Rows created without them: get_cpu_player player.rb:128, get_prf_owner_player :146, and every player before its first login. | r1 01 F1 and F15 (NULL part) are FIXED. |
| estimation_rankings.rank_index | `reset_table` (estimation_ranking.rb:61-99) inserts 300 rows with only rank_type and server_type. | See r11 C F6 below: the reading path never reaches them. |
| card_inventories.position | Client nil in `cs_update_card_inventory_info`. The write is attempted but **rejected** (NOT NULL), so the column never holds NULL. | Withdrawals below. |

## 1. Classification of every still-open NULL finding

"Open" means: not marked FIXED in a later status table. I used r13/A-recheck.md (the last full status table, covering r6-r12), r13/B, r14/SUMMARY.md, r15/*, and the residual lists carried forward in r10 B/C (C) and r4 C / r6 A. Round 1-8 items that a later table marks FIXED are not listed (see §3).

| # | Finding id | Report file | Column(s) | Class | Evidence |
|---|---|---|---|---|---|
| 1 | r13 F2 `CardInv.position: i64` (medium) | r13/B-duplicate-sweep.md:65; r13/SUMMARY.md; r14/SUMMARY.md | card_inventories.position | **WITHDRAW** (already done in r15; confirmed) | card_inventory.rb:24 `integer :position, :default => 0, :null =>false`; JSON `position integer DEFAULT (0) NOT NULL` |
| 2 | r13 F3 `duel_load::deck_cards` `COALESCE(position,2)` (= r4 C F7b residual, r10 C (C) "F7b") | r13/B:92; r4/C-duel-services.md:33; r10/C-engine-cache.md (C) | card_inventories.position | **WITHDRAW** (r15; confirmed) | same line |
| 3 | r13 F4 `removed_deck_remain_card_update` nil position | r13/B:113 | card_inventories.position | **WITHDRAW** (r15; confirmed) | same line |
| 4 | r13 B sweep row: avatar.rs:398 `deck_cards` "no guard, masked by F2" | r13/B:22 | card_inventories.position | **WITHDRAW** | same line |
| 5 | **r9 C F6** `initialize_cpu_decks` never reads `deck.cards_id` when the CPU chara_card_id is "" (so Ruby's `positon=` raise on nil positions is lost); listed STILL OPEN in r13/A and as "r9 F6" in r10 C (C) | r9/C-avatar-duelload.md:80; r13/A-recheck.md (r9 C table) | card_inventories.position | **WITHDRAW (new)** | The only Ruby behaviour lost is the `a.positon = 2` NoMethodError for 2+ nil positions (chara_card_deck.rb:73-79), and positions cannot be NULL (card_inventory.rb:24). With non-NULL positions both sides read the same deck. |
| 6 | r1 07 F7, NULL-position part ("NULL positions: Ruby raises, Rust sorts silently"; `lAQ deck_card_ids`) | 07-quest.md:155-167 | card_inventories.position | **WITHDRAW** (that part only; the dangling-chara-card part is not NULL related and stands) | same line. r1 06-decks-combine.md:233 already noted "position is NOT NULL" |
| 7 | R10B-9 `check_road_exist` with a NULL `next` | r10/B-avatar-player.md:83-86 | quests.next_X_Y | **WITHDRAW** (r15; confirmed) | quest.rb:34,36,…,63 `:default => 0, :null =>false` |
| 8 | r10 A N2 / r13 F5 `duel_deck_cards` log (live_avatar_quest.rs:982) | r10/A-services.md N2; r13/B:134 | avatars.current_deck | STANDS-OPERATOR | avatar.rb:46 `:current_deck, :default => 1`. Writers: avatar.rb:178 (=1) and :1266-1268 `if 0 < index && …` (nil raises before the write) |
| 9 | N13-2 / r13 F5 `allocated_treasure` (live_avatar_quest.rs:1095) | r13/A-recheck.md N13-2; r13/B:134 | avatars.current_deck | STANDS-OPERATOR | same |
| 10 | r13 F5 third copy match_log.rs:38 | r13/B:134 | avatars.current_deck | STANDS-OPERATOR | same |
| 11 | N13-1 quest.rs:302-304 over-correction (raises for every CPU enemy) | r13/A N13-1 | avatars.current_deck | STANDS-OPERATOR | same |
| 12 | r10 A N1 item 6 (`get_cpu_room` `pick`: cpu_card_data_no / rule / level → 0) | r10/A-services.md N1; r13/A (PARTIAL) | cpu_room_datas.cpu_card_data_no, rule, level | STANDS-OPERATOR | cpu_room_data.rb:22-24 `:default => 0`. Master data only |
| 13 | r7 N2 NULL `avatars.name` (Game determine_session foe, Watch finish winner, duel avatar_names) | r7/send-fields.md:72; r13/A (STILL OPEN) | avatars.name | STANDS-OPERATOR | avatar.rb:38 `String :name` (no default, nullable). Writer `Avatar.regist` always sets the client String (r7 :77). `current_avatar`'s `Avatar.new(:name=>player.name)` (player.rb:357) is never saved |
| 14 | r10 C N3 `passive_no` NULL → 0 (live.rs, duel_load cc_row) | r10/C-engine-cache.md N3; r13/A (STILL OPEN) | passive_skills.passive_skill_no | STANDS-OPERATOR | passive_skill.rb:23 no default; master data |
| 15 | r2 12 N4 / r4 D / r10 C (C): `ec_of`/`ac_of`/`ac_refresh` NULL → 0 | r2/12-duel-ai.md:73; r4/D-engine-ach-scripts.md:46 | event_cards.event_no (no default); event_cards.max_in_deck, all action_cards value columns (default) | STANDS-OPERATOR (default for most; event_no master-only) | event_card.rb:22 `:event_no` no default, :25 `max_in_deck, :default => 0`; action_card.rb:24-28 all `:default` |
| 16 | r10 C (C) cc_row NULL name → "" (and other NULLs → 0); r2 08 F3 residual `@pl_cc.name/level/rarity` | r10/C (C); r2/08-reward-watch.md:30 | chara_cards.name (no default), level / rarity (default 1) | STANDS-OPERATOR | chara_card.rb:31 name no default; :33 level 1; :37 rarity 1 |
| 17 | r2 08 F1b (nil/odd `slot_type`) | r2/08-reward-watch.md:26 | treasure_datas.slot_type | STANDS-OPERATOR | treasure_data.rb:25 `:default => 0` |
| 18 | r2 08 F1c NULL num/value/step in wild items | r2/08:27 | monster_treasure_inventories.num, step (no default); treasure_datas.value (default 0) | STANDS-OPERATOR | monster_treasure_inventory.rb:23-24 no default (master CSV); treasure_data.rb:26 `:value, :default => 0` |
| 19 | r2 08 F2 residual = r13/A Note 2: `position_bonus_level` NULL value → 0 | r2/08:29; r13/A Notes 2 | treasure_datas.value | STANDS-OPERATOR | treasure_data.rb:26 |
| 20 | r13 F6 `quest_progress` event branch (live_avatar_quest.rs:606) and `event_quest_map_skip` :1731; StateUpdate `n(inv.quest_id)` :920/:947/:1687 | r13/B:149-164 | event_quest_flag_inventories.quest_flag (no default), quest_clear_num (default 0); avatar_quest_inventories.quest_id (no default) | STANDS-OPERATOR | Only insert: event_quest_flag_inventory.rb:40-45 `create_inv` always sets `quest_flag = map_start` (a constant, avatar.rb:5058-5061). Updates write `quest_flag + i`, or `quest_map_clear(inv.quest.quest_map_id)` (avatar.rb:3044). That is NULL only if an operator left `quests.quest_map_id` NULL. `quest_id` comes from `get_quest_id`, which never returns nil (quest_map.rb:94-98 falls back to 1) |
| 21 | r10 B note: NULL event-flag quest_flag | r10/B (C) | event_quest_flag_inventories.quest_flag | STANDS-OPERATOR | same |
| 22 | r13 F7 `cpu_deck_id` cost-condition parsing (nil cond / nil upper bound) (= r1 07 F8) | r13/B:166-185; 07-quest.md:169 | cpu_card_datas.chara_card_id | STANDS-OPERATOR | cpu_card_data.rb:25 `:default => "1001+1001+1001"` |
| 23 | r13 F8 selectable-item reward with missing fields → 0 | r13/B:187-195 | achievements.items (string fields, not a NULL column) | STANDS-OPERATOR (data string; column default "") | achievement.rb:22 `items, :default => ""` |
| 24 | r13 F9 quest clear dialogue with NULL `story_no`; nil parent id → `chara_id = 0` | r13/B:197-203 | quests.story_no; charactors.parent_id | STANDS-OPERATOR | quest.rb:31/81 `story_no, :default => 0`; charactor.rb:22/63 `parent_id, :default => 0` |
| 25 | N13-3 real_money DECK with NULL `num` | r13/A N13-3 | real_money_items.num | STANDS-OPERATOR | real_money_item.rb:25 `:num, :default => 0` |
| 26 | N13-8 exchange CCID log prints i64::MIN for a NULL key (log only) | r13/A N13-8 | card_inventories.chara_card_id | STANDS-OPERATOR | card_inventory.rb:23 no default. Every insert sets the id from master or split client ids (never nil) |
| 27 | r13/A Note 3 `invite_succeed` NULL player name (`""` vs `IS NULL`) | r13/A Notes 3 | players.name | STANDS-OPERATOR | player.rb:25 no default. `Player.regist` (player.rb:85-104): name is the first `register` field, so a nil name also means a nil salt, which fails `length_of :salt, :minimum=>8`. CPU and prf_owner rows have names (player.rb:128/146) |
| 28 | r15 N3 `delete_all_cpu_data` reads role-4 `players.name` as String | r15/A-null-columns.md N3 | players.name | STANDS-OPERATOR | same; the CPU row is created with `:name=>"CPU"` (player.rb:128) |
| 29 | r15 N2 `load_master` preload of card 20011 feat_id / passive_skill_id | r15/A N2 | feat_inventories.feat_id, passive_skill_inventories.passive_skill_id | STANDS-OPERATOR | feat_inventory.rb:23, passive_skill_inventory.rb:23 no default; master CSV only |
| 30 | r11 C F6: `match_logs.warn` NULL (`nil \| 1`) | r11/C-db-rules.md F6; r13/A (STILL OPEN) | match_logs.warn | STANDS-OPERATOR | match_log.rb:49 `:warn, :default => 0` |
| 31 | r11 C F6: estimation NULL `rank_index` / NULL `point` in `before` | r11/C F6; r13/A (STILL OPEN) | estimation_rankings.rank_index (no default), point (default 0) | STANDS-OPERATOR (with a code-NULL that never reaches the read; see note A) | estimation_ranking.rb:31 rank_index no default, :28 point 0. `get_ranking` (:111) reads only rows with `point > 0` |
| 32 | r10 B notes: `quest_dameged` with nil hp; NULL `quest_inventory_max`; NULL choose_one `pow`, `priority`, `limited` (also r1 06 #14f) | r10/B (C); 06-decks-combine.md:241 | avatar_quest_inventories.hp0-2; avatars.quest_inventory_max; combine_cases.pow / priority / limited | STANDS-OPERATOR | avatar_quest_inventory.rb:26-28 `:default => 0`; avatar.rb:54 `:default => Unlight::QUEST_MAX`; combine_case.rb:24-25, :27 `:default => 0 / 0 / 100` |
| 33 | r10 C (C) profound residuals: nil profound_id printed "0", nil score → 0 in ranking strings (also r12 D `is_vanished_profound` nil score) | r10/C (C); r12/D-misc-protocol.md:16 | profound_inventories.profound_id (no default), score (default 0) | STANDS-OPERATOR | profound_inventory.rb:22 no default, but the only insert (:69-71) sets `profound_id = prf_id` from an existing Profound; :28/:43 `score, :default => 0` |
| 34 | r2 11 N-a: `get_level_treasure_list` with NULL `rank_max` (endless range on Ruby ≥ 2.6) | r2/11-raid-profound.md:47; r10/C (C) | profound_treasure_datas.rank_max | STANDS-OPERATOR | profound_treasure_data.rb:21 `:rank_max, :default => 0` |
| 35 | r1 11 F7 residual: `send_prf_info` packet fields `n()` → 0 (open in r4 C:74 and r6 A:157; not in later status tables, so status unconfirmed) | r2/11-raid-profound.md:15; r4/C:74 | profounds.data_id/state/map_id/pos_idx (no default), copy_type (default); profound_inventories.profound_id, deck_idx, chara_card_dmg_*, damage_count, state (defaults) | STANDS-OPERATOR | Both `Profound.new` paths (profound.rb:82-91, :104-113) set data_id, state, map_id, pos_idx and copy_type. The inventory insert (profound_inventory.rb:69-72) sets profound_id; the rest default (:23-29) |
| 36 | r4 C C-5 Raid NULL deck status ignores `events_off` (open in r6 A:155; the related r12 D N1 is FIXED in r13) | r4/C-duel-services.md:135 | chara_card_decks.status | STANDS-OPERATOR | chara_card_deck.rb:29 `:status, :default => 0` |
| 37 | r4 B N3 residual: lot with NULL `article_id` used as 0 | r4/B-lobby-avatar.md:48 | rare_card_lots.article_id | STANDS-OPERATOR | rare_card_lot.rb:70 no default; master data |
| 38 | r6 B B3 residual / r6 C D3 sub-point: apology / achievement TG_OWN_CARD with a missing id/level field → 0 instead of `level IS NULL` | r6/B-db-lobby-quest.md:14; r6/C-marshal-ach-scripts.md:96 | none (missing field in an operator item string) | STANDS-OPERATOR (not a column NULL) | avatar_apology.rb `body, :default => ""`; achievement.rb:22 `items ""` |
| 39 | r15 N1 phantom card after a truncated `cs_update_card_inventory_info` | r15/A N1 | card_inventories.position | **STANDS** (not a NULL read; it *relies* on the NOT NULL rejection) | card_inventory.rb:24 makes the save raise *after* the many_to_one setter has pushed the card into the cached deck |

**Totals.** 39 rows.
- WITHDRAW: 7 (rows 1-7).
  - Already withdrawn in r15 and confirmed here: rows 1, 2, 3, 7.
  - Withdrawn by this audit: rows 4, 5 and 6. Row 5 is r9 C F6, which r13/A still listed as STILL OPEN. Row 6 is the NULL-position part of r1 07 F7.
- STANDS-OPERATOR: 31 (rows 8-38).
- STANDS-CODE: 0.
- STANDS, not NULL-read: 1 (row 39).

## 2. Notes

**A. estimation_rankings (row 31).**
- Ruby's `reset_table` *does* write NULL `rank_index` by code: 300 seed rows with only `rank_type` and `server_type`.
- Those rows keep `point = 0` (the default). `get_ranking` filters `point > 0` (estimation_ranking.rb:111), so `er` is never such a row.
- `before = EstimationRanking[er.id-1]` reads only `before.point`, which is the default 0 or a value written by `create_estimate_rank` (:221-231, from `step_sets`, never nil).
- So the finding's NULL `rank_index` / `point` cannot come from code: STANDS-OPERATOR.
- The seeding difference itself is r11 C F5 (not a NULL read).

**B. Defaults vs code-created rows (task item 3).** Every STANDS-OPERATOR row except 13, 14, 15 (event_no), 16 (name), 18 (num/step), 20 (quest_flag), 26, 27/28, 29, 33 (profound_id), 35 (profounds columns) and 37 names a column with a `:default`. Code inserts that omit the column get the default, and no code path assigns nil to it, so rows created by code never hold NULL there.
- For the no-default exceptions I checked each insert path instead (evidence column). Every one assigns a non-nil value: master CSVs, `create_inv`'s constant, `Profound.new`'s explicit assignments, `Avatar.regist`'s client String, and `Player.regist`'s validated row.
- So none of them is STANDS-CODE either.

**C. No STANDS-CODE remains open.** The code-produced NULLs I found (§0.3) are:
- `players.server_type` / `tutorial`, and `avatars.server_type` through `Avatar.regist`;
- `chara_card_slot_inventories.card_position`;
- `players.session_key` / `verifier`;
- the estimation seed rows.

Every finding about those columns is already FIXED, or (estimation) cannot reach the read.

**D. Possible gap (not a finding, not re-reviewed).** `players.server_type` NULL is client-reachable through a truncated `register` in both servers, and it propagates to `avatars.server_type`. Any Rust site that still reads either column with `n()`/`unwrap_or(0)` (instead of `IS ?` / Option) would be a client-reachable STANDS-CODE difference. r2 02 #12 says "`server_type IS ?` everywhere", and r13/B checked 45 `IS ?` sites. I did not re-sweep the reads.

## 3. Older NULL items confirmed closed (not in the table)

The later status tables mark these FIXED:
- r1 01 F1 (verifier; salt residual fixed in r4 A) and F15 NULL key (r2 01).
- r1 02 #12, #13 (r2 02).
- r1 04 #15 (r4 B).
- r1 07 F6 (absent from the r6 still-open list).
- r1 08 F3 main part (r2 08).
- r1 10 F7 (r2 08 F7).
- r1 11 F5 and F8 (r2 11).
- r1 13 F4 (r2 12).
- r1 18 F12, F13, F19 (r2 18).
- r4 B N1, N2, N4-N6 and B1.
- r9 C F1(b) and F5 (treasure Option fields).
- r10 A N1 items 1-5, N3 (except N13-1/N13-2), N4.
- R10B-4, -5, -6, -7, -8.
- r10 C N1, N2.
- r11 A2, A4.
- r11 C F6 parts: rm_item_type, num, item name, parts_type.
- r12 D N1.

r1 18 F12 also concerned `achievement_inventories.state`, which is NOT NULL (achievement_inventory.rb:22). It was already UNREACHABLE.

## Coverage
- Schema: 77 model files; 899 column rows parsed, including alter duplicates (r16/schema.tsv); 32 NOT NULL; 0 nullability changes in any migration, script or SQL file.
- Open NULL findings classified: 39 of 39 that I could identify as open (r1-r15).
- Not traced: the exact post-r6 status of rows 35 and 36. Both are STANDS-OPERATOR either way.
