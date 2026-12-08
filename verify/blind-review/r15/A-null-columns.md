# Round 15 / A: sweep of DB reads that cannot take a NULL (server-rs `rb` 94fb1df)

Scope: every `#[derive(FromRow)]` field, every `query_as` / `query_scalar` tuple element or scalar, every `model_cache` `Row::get` / `i64` / `tuple` / `cols` / `col` read, and the raw `try_get` calls in `server-rs/crates/*/src`. Excluded: tests, `bin/unlight-probe.rs`, `bin/quest-sim.rs`, `bin/duel-trace.rs`, `rule/trace.rs`.

Blindness: I did not read tests, fixtures, tools/compare, tools/legacy, READMEs or commit messages. For Sequel semantics I read the gem source in scratchpad `gems/src/sequel-4.49.0`.

## 0. Key fact the earlier rounds missed: three tables have real NOT NULL columns

The database is SQLite (`STORE_TYPE = :sqlite3`, db_config.rb_orig). Ruby's `set_schema` / `create_table` creates every table, and Rust creates none of the game tables. Three declarations use `:null => false`, so the SQLite columns are `NOT NULL`:

| Table.column | Ruby | Rust reader |
|---|---|---|
| `card_inventories.position` | card_inventory.rb:24 `integer :position, :default => 0, :null =>false` | `CardInv.position: i64` (db/avatar.rs:104) |
| `achievement_inventories.state` | achievement_inventory.rb:22 `integer :state, :default => 0, :null =>false` | `InvRow.state: i64` (db/achievement.rs:373) |
| `quests.quest_land_id_X_Y`, `quests.next_X_Y` (all 30) | quest.rb:33-63 | read as `Option` through model_cache (live_avatar_quest.rs:265-306) |

No `alter_table` sets or relaxes nullability (I grepped every model for `null`, `set_column_not_null` and `set_column_allow_null`). The CSV import (`create_table!`) recreates tables from the same schema.

Sequel 4.49 sets `Model.raise_on_typecast_failure = false` (model.rb:81), so `a.position = nil` does not raise when assigned. The following `save_changes` sends `UPDATE ... position = NULL`. SQLite rejects it with a NOT NULL constraint failure, so Sequel raises `NotNullConstraintViolation` and the save transaction rolls back. Rust's `UPDATE card_inventories SET ... position = ?` with a `None` bind (live_avatar.rs:983) fails the same way.

**So `card_inventories.position` can never be NULL in either server.** Several earlier findings depend on a NULL position and are therefore UNREACHABLE (see §3). The real difference on that path is the in-memory side effect in N1 below.

## 1. Findings

### N1 (low, CONFIRMED by reading; client-reachable): a truncated `cs_update_card_inventory_info` leaves a phantom card in Ruby's cached target deck, but not in Rust's

**Ruby** avatar.rb:1338-1358:
```ruby
if (chara_card_decks[index].card_inventories.size > CHARA_CARD_DECK_MAX) && (index>0)   # cached, no refresh
  return ERROR_DECK_MAX
...
a = CardInventory[inv_id]
if a && inventories_list.include?(a.id)        # refresh; reloads decks and their card_inventories
  ...
  a.chara_card_deck = chara_card_decks[index]  # many_to_one setter
  a.position = position                        # nil
  a.save_changes                               # raises NotNullConstraintViolation
```
The many_to_one setter runs `_set_associated_object` (sequel associations.rb:2570-2577), which calls `add_reciprocal_object` (:2366-2372). The reciprocal is `CharaCardDeck one_to_many :card_inventories`. `inventories_list` has just loaded that array, and it does not yet hold `a`, because `a` now has a different `chara_card_deck_id`. So `a` is pushed into the avatar's cached `chara_card_decks[index].card_inventories` **before** the save raises. Nothing removes it. The avatar keeps that deck object until the next `refresh`.

**Rust** live_avatar.rs:980-994:
```rust
if old_deck != Some(target) || a.position != position {
    sqlx::query("UPDATE card_inventories SET chara_card_deck_id = ?, position = ?, ...")...execute(&self.pool).await?;   // fails on NULL
}
if old_deck != Some(target) {
    if let Some(cards) = ... d.cards.as_mut() { cards.push(CardRow { ... }) }   // never reached
}
```
Rust pushes only after a successful UPDATE.

In both servers the handler then raises before `CACHE.delete` and `sc_update_card_inventory_info_finish`. Rust's `set_updating(pid, false, true)` stays set, as Ruby's memcached flag does. The connection continues (r7 R2).

**Trigger (one session):**
1. Deck 1 holds 3 cards (`CHARA_CARD_DECK_MAX = 3`, common_constants.rb:842).
2. Send `cs_update_card_inventory_info(binder_inv, 1, <position missing>)`. In both servers the save fails. Ruby's cached deck 1 now holds 4 entries; Rust's holds 3.
3. Send `cs_update_card_inventory_info(binder_inv, 1, 3)`, a valid retry, or any move targeting deck 1, such as a reorder.
   - Ruby: the cached `size` is 4, and `4 > 3` gives `ERROR_DECK_MAX`. Ruby sends `sc_error_no` and writes nothing.
   - Rust: `3 > 3` is false, so Rust writes the move. Deck 1 gets a 4th card (Ruby would also allow 4 without the phantom), or the reorder is saved.

The phantom (with `position = nil`) also shows to any other non-refreshing reader of that avatar's cached deck before the next `refresh`, for example `cards_num` (avatar.rb:606-609). `update_slot_card_deck` and `cards` refresh first, so they drop it.

**Confidence:** high on the mechanism (Sequel source read). Medium on how often a later command reaches the cached size check without a refresh in between. In the direct back-to-back case above it does.

### N2 (low, CONFIRMED; operator data only): `load_master` decodes `feat_inventories.feat_id` and `passive_skill_inventories.passive_skill_id` as non-null for card 20011, eagerly, on every duel server

**Rust** db/duel_load.rs:124-127 → `chara_card` :145-151:
```rust
for id in [crate::rule::passives::TRANSFORM_OF_FIRE_CARD_ID] { if let Some(row) = chara_card(pool, &m, id).await? { ... } }
let feats: Vec<(i64,)> = sqlx::query_as("SELECT feat_id FROM feat_inventories WHERE chara_card_id = ? ORDER BY id")...
let passives: Vec<(i64,)> = sqlx::query_as("SELECT passive_skill_id FROM passive_skill_inventories WHERE chara_card_id = ? ...")...
```
Both columns are nullable (feat_inventory.rb:23, passive_skill_inventory.rb:23).

`load_master` runs through `get_or_try_init` on the first duel load of Game (game.rs:360), Quest (quest.rs:385), Raid (raid.rs:679) and Watch (watch.rs:1409). A NULL in either column for chara_card 20011 makes it fail with `UnexpectedNull`. Every duel load on those servers then fails, retried on each attempt. The same happens when a non-NULL id has no Feat or PassiveSkill row (the `m.feats.get` miss at :164-175).

The runtime path does not need this preload: `transform_of_fire` reads through `live::chara_card` first (passives.rs:52-55).

**Ruby:** card 20011 is touched only when Transform of Fire fires (chara_card.rb:1068/1089 → 26231 `owner.change_current_chara_card(20011)`). A NULL `feat_id` then fails as `nil.feat_no` inside that one duel only. The `cc_row` reads at :190/:202 in Rust use `Option` and fail lazily, as Ruby does.

**Trigger:** an operator row in `feat_inventories` / `passive_skill_inventories` with `chara_card_id = 20011` and a NULL (or dangling) skill id. The shipped data presumably has none.

### N3 (low, CONFIRMED; operator script only): `script/delete_all_cpu_data` decodes `players.name` as `String`

**Rust** scripts.rs:123-124:
```rust
let cpus: Vec<(i64, String, Option<i64>)> = sqlx::query_as("SELECT id, name, server_type FROM players WHERE (role = 4)")...
```
This read runs before the `cpu_player` cache check.

**Ruby** (delete_all_cpu_data.rb → player.rb:121-136 `Player.get_cpu_player`) never reads `name`. `players.name` is nullable (player.rb:25).

**Trigger:** a role-4 player row with a NULL name. Rust aborts the script with a decode error; Ruby deletes the Monster decks.

## 2. Table of every non-Option read of a column that may hold NULL

Primary-key `id`, `COUNT(*)`, `pragma_table_info` and `WHERE col > ? / player_id > 0` filtered reads are excluded as safe (listed in §4).

| # | Rust site | Rust type | Column | Nullable in schema? | How a NULL could get there | Ruby at that site | Result |
|---|---|---|---|---|---|---|---|
| 1 | db/avatar.rs:104 `CardInv.position` (load :328) | i64 | card_inventories.position | **No** (NOT NULL) | none; the client nil write fails in both (§0) | — | safe; r13 F2 UNREACHABLE; side effect = N1 |
| 2 | db/achievement.rs:373 `InvRow.state` (reads :764, :882, :1028, create_inv :1005-1031) | i64 | achievement_inventories.state | **No** (NOT NULL) | none; Rust `create_inv` omits the column when None, so the default 0 applies | — | safe |
| 3 | db/duel_load.rs:145 | `Vec<(i64,)>` | feat_inventories.feat_id | yes | (c) operator | lazy NoMethodError in the transform duel only | **N2** |
| 4 | db/duel_load.rs:150 | `Vec<(i64,)>` | passive_skill_inventories.passive_skill_id | yes | (c) operator | same | **N2** |
| 5 | scripts.rs:124 | `(i64, String, Option<i64>)` | players.name (role 4) | yes | (c) operator | never read | **N3** |
| 6 | scripts.rs:40 `extend` | `(i64, String)` | `{col}` timestamp | yes | — | — | safe: `WHERE ({col} > ?)` drops NULL rows |
| 7 | db/model.rs:66-79 `search_by_name_prefix` | `(i64, i64)` | avatars.player_id | yes | — | — | safe: `player_id > 0` |
| 8 | db/dialogue.rs:233 | `(i64, Option<String>)` | dialogues.id | pk | — | — | safe |
| 9 | db/profound.rs:215, match_log.rs:134, dialogue.rs:85, live_avatar_parts.rs:67, avatar.rs:197, scenario.rs:531, achievement.rs:238/2230, card_cache.rs:15/44/83, duel_load.rs:199/211 `Row::i64("id")` | i64 | id | pk | — | — | safe |
| 10 | db/model_cache.rs:170-174 `to_row` | (Value::Null for NULL) | any | — | — | — | safe: NULL kept as JSON null |

Every other typed read (listed in §4) uses `Option<_>` or `RawText` for nullable columns. `RawText::decode` maps NULL to `RawText(None)` (db/mod.rs:205-212), so it is NULL-tolerant.

## 3. Status changes to earlier findings caused by §0

These all assume a NULL `card_inventories.position` or `quests.quest_land_id_*`, which SQLite rejects (`:null=>false`):

- **r13 F2 (medium) `CardInv.position: i64`** → **UNREACHABLE.** The truncated-packet write fails in Ruby too (NotNullConstraintViolation), so no row ever holds NULL. Replace it with N1 (low).
- **r13 F3 (low) `duel_load::deck_cards` `COALESCE(position, 2)`** → UNREACHABLE (no NULL in the DB; Raid reloads from the DB).
- **r13 low `removed_deck_remain_card_update` with a nil position** → UNREACHABLE. It runs only after a successful save, and DB rows are never NULL.
- **r10 R10B-8 `check_end_position` with a NULL quest_land_id** → UNREACHABLE (quest.rb:33-63 NOT NULL).
- **r10 R10B-9 "NULL `next` column"** → already UNREACHABLE; now also by schema.

Not affected: the `chara_card_slot_inventories.card_position` mixed-NULL items. That column is nullable, and `cs_update_slot_card_inventory_info` with a missing last field can write NULL there in both servers.

## 4. All sites checked (inventory)

**FromRow structs (32):**
- profound.rs: ProfoundData, Profound, AvatarBrief, InvCols, ProfoundLog
- live_avatar_quest.rs: QuestInv
- ranking_update.rs: WeeklyRow
- live_avatar_items.rs: TotalRow, Lot
- social.rs: FriendLink, Ch
- model.rs: Avatar, CharaCardStory
- match_log.rs: MatchLog
- live_avatar_parts.rs: PartInv
- live_avatar.rs: Row, DeckRow, CardRow
- player.rs: Player
- avatar.rs: AvatarRow, Deck, CardInv, SlotInv, PartInv, ItemInv, QuestInv
- combine.rs: SlotRow, Case
- live_avatar_money.rs: SaleRow
- achievement.rs: Achievement, InvRow, AvatarCols

Every non-`id` field is `Option`/`RawText`, except `CardInv.position` and `InvRow.state` (both NOT NULL, safe). `PartInv.part_loaded: bool` is `#[sqlx(default)]` and not a selected column.

**query_as / query_scalar statements:** 304, extracted mechanically and each classified by its annotated, turbofish or inferred type. All tuple aliases were checked, single- and multi-line (duel_load A/E/Fe/Rd/C/S, profound R and InvRow, live_avatar_quest R/A, ranking_update Row, ranking Row, live_avatar_items R, social Row, scenario Row/Full, live_avatar_money R x2, matching Row). The non-Option elements are only:
- `id` / `COUNT(*)` / `count(*)`
- `pragma_table_info` name/type
- the filtered reads §2 #6-7
- the three findings
- the two NOT NULL fields

Aggregates `sum()`/`MIN()` are read as `Option` (scripts.rs:305, profound.rs:1874/1879/1950, ranking_update.rs:401, live_avatar_items.rs:785, ranking.rs:301). `fetch_optional` into `Option<T>` was checked for every scalar: each one whose inner `T` is non-Option selects `id`.

**model_cache reads:** about 77 sites (`cols`, `col`, `tuple`, `get`, `opt_i64`, `opt_str`, `i64`). Every non-id element is `Option`.

**Raw row access:** model_cache.rs:165-174 (null-checked first) and scripts.rs:854 (`Option<String>`).

Not in scope and not re-reported: the `n()`/`unwrap_or(0)` "NULL read as 0" class (r9–r13), and the `.unwrap()` calls on DB-derived options. The two of the latter that I checked are guarded: avatar.rs:835 runs after the value is set, and live_avatar_money.rs:175 runs after `gt(level, 0)`.

## 5. Coverage stats
- FromRow structs: 32 of 32 reviewed.
- query_as/query_scalar statements: 304 of 304 classified.
- model_cache typed reads: about 77 of 77 classified.
- Non-Option nullable reads found: 3 (N2 has 2 sites, N3 has 1). NOT NULL non-Option reads: 2 (safe).
- New findings: N1 (low, client-reachable), N2 (low, operator), N3 (low, operator script). Status corrections: 5 earlier items now UNREACHABLE, including r13 F2 (medium).
