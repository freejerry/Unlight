# 18 (Round 2): achievement model, operator scripts, model migrations

Reviewed: rust-backend 38c8a2a (`rb`) against the Round 1 base c2403c8.

Rust files changed since Round 1:
- `db/achievement.rs`: +686/-?
- `db/mod.rs`
- `db/model.rs`
- `db/model_cache.rs`: new file
- `db/ranking_update.rs`
- `scripts.rs`

Unchanged files: `bin/unlight-admin.rs`, `protocol/achievement_conditions.json`, `protocol/model_migrations.json` and `tools/dump_achievement_conditions.rb`.

Ruby sources: `app/server/src/model/achievement.rb`, `achievement_inventory.rb`, `clear_code.rb`, `avatar_apology.rb`, the achievement parts of `avatar.rb`, `player.rb`, and `app/server/script/*.rb`.

---

## (A) Status of the Round 1 findings

| # | Round 1 finding | Status | Notes |
|---|---|---|---|
| F1 | `get_new_list` memcache cache (no TTL) missing | **FIXED** | `check_new_achievement` (achievement.rs:1071-1091) now reads and writes `achi_new_list{a_id}` with ttl 0. On a miss it filters `SELECT * FROM achievements` with `check_expiration`. The cached rows are used as-is, like Ruby's marshalled `Achievement` objects. `flush_all` runs at server and admin start. |
| F2 | `event_point_check` `CACHE.set` missing; `event_point_cnt_check` cache-miss NoMethodError | **FIXED** | `cache_check_inv` (:734) runs after `add_progress` in `cond_check` (:1356) and in the progress-update path (:1316). `event_point_cnt_check` (:1556-1572) reads the key and bails on a miss. The residual nil-progress case is N3 (unreachable). |
| F3 | `other_duel_cnt_check` not ported | **FIXED** (log lines still missing, see F10) | :1631-1654 ports `duel_foe_avatar_check_match_log`. It uses `(a OR b) AND start_at > local_to_utc(2115,9,16,13,0)`, `other_avatar_id`, `uniq` then size, and `save_changes`. Ruby's query is the same: `filter(a).or(b).filter{start_at > ...}`. |
| F4 | `progress_inheriting` with a missing previous inventory or a nil achievement | **FIXED** | :853-872 now bails in both cases. A nil `prev_ai.progress` is copied as 0 where Ruby copies nil (part of N3, unreachable). |
| F5 | Unknown id or cond in CONDITION_SET: Ruby raises, Rust returns false/0 | STILL OPEN (UNREACHABLE) | `is_any_time_check` :124 and `get_inheriting_progress` :319 are unchanged. |
| F6 | Checks that `refresh` in Ruby did not refresh in Rust | **FIXED**, with one over-correction (N1) | `item_count`, `full_item_count`, `item_count_later` and `weapon_multi_num_check` now call `self.refresh()` (:1497-1500, :1696, :1710, :1722). `refresh` reads the row, sets `pending_row`, drops `invs`/`notice_seen` and sets `refreshed`. `LiveAvatar::sync` (live_avatar.rs:278) applies the row and drops `decks`/`notice`/`prf_invs`. The over-correction: `item_calc_check` goes through `item_count`, which now refreshes, but Ruby calls `item_count(i, false)` there (N1). |
| F7 | `halloween_check` / `chara_card_deck_check` read cached associations in Ruby | CHANGED: partly fixed | A missing quest now raises (`qi.quest.rarity`) and goes through the Quest model cache (:1400-1410). Both checks still read the DB, where Ruby reads the association as it was last loaded on the avatar object (no refresh). Records 49-51 and 58 ended in 2011. |
| F8 | `chara_card_deck_check` card list (unstable sort, `positon` typo, missing cards dropped) | STILL OPEN | :1447-1468 is unchanged: `ORDER BY position, id`, and every `chara_card_id` is kept, including missing cards, mapped to 0. Ruby `cards_id` drops inventories whose CharaCard does not exist. The new helper `avatar::deck_cards_of` is used only in `get_own_vanguard_card_id`. |
| F9 | Unparsable dates in `is_end` / `check_expiration` | STILL OPEN (UNREACHABLE) | Unchanged (:305, :841). |
| F10 | Missing SERVER_LOG lines | STILL OPEN (low) | Missing lines: `restart` start/end (:771), `raid_all_damage_check` `dmg:`, and, now that F3 is ported, the two `duel_foe_avatar_check_match_log` / `duel_foe_avatar_get_cache` `list:` lines. |
| F11 | `selectable_items#{id}` cache, the `Achievement` caching plugin, definitions loaded once | **FIXED** | `selectable_array_of` (:643) uses the memcache key with ttl 0. `Achievement[id]` and `ai.achievement` go through `model_cache::ACHIEVEMENT` (ttl 3600, :631-640), cached per inventory object (`InvRow.ach`, which `reload_inv` drops). `defs`/`def_order` were removed. |
| F12 | NULL `progress` treated as 0 | **FIXED** (residual N3, unreachable) | `InvRow::progress(op)` raises. `get_progress` and `chara_card_check` raise on nil, and `InfoLists::push` prints nil as "". |
| F13 | Clear code with NULL `code` | **FIXED** | `clear_code` returns `Option<String>` and stores nil (:907-934). It also adds `kind IS ?` (`filter(:kind=>nil)`), a raise on nil `max`, and a cache delete before the update. All of these match Ruby. |
| F14 | `get_card_level_record` with a nil card or nil kind/rarity | **FIXED** | :2199-2245: a nil card raises at the first iteration that reaches it, a nil kind matches nothing, and a nil rarity raises at `>=`. The inner loop breaks on a hit, as Ruby does. |
| F15 | `created_days_check` / `item_later_*` with nil `created_at` | STILL OPEN (UNREACHABLE) | :1548 still uses `unwrap_or_else(now)`, giving 0 days; Ruby raises on `Time - nil`. `item_count_later` (:1724) still returns 0 for a nil `since`; Ruby raises when some inventory matches the id. |
| F16 | Scripts use local time in Ruby, UTC in Rust | **FIXED** | `yesterday()` uses `time::local_today()` (scripts.rs:31). Also fixed: `ranking_event_reward` (`local_to_utc(2016,9,14,17)` and `(2016,9,28,13)`), `backup_db` (`local_now()`), ranking_update `midnight_days_ago`, the weekly `today`, and `TOTAL_EVENT_RANKING_CHECK_PRF_TIME` (local). |
| F17 | `ruby_to_i` underscore and overflow handling | CHANGED: mostly fixed | It now follows `rb_cstr_to_inum` for whitespace, sign and single `_` between digits, and saturates on overflow. Two residual differences (low, operator/CSV input only): (a) Ruby base 10 accepts a `0d`/`0D` prefix, so `"0d12".to_i` is 12 where Rust gives 0; (b) values past i64 are a Bignum in Ruby and saturate to i64::MAX/MIN in Rust. |
| F18 | `bp_ranking_reward` non-positive limit | **FIXED** | `border()` bails "Limits must be greater than or equal to 1" when n < 1 (scripts.rs:371). |
| F19 | `bp_ranking_reward` NULL border | **FIXED** | `upper` is now `Option` and binds NULL into `point < ?`, so the next tier matches nothing and the script continues. "上限 " prints the empty string. |
| F20 | `bp_ranking_reward` weapon id given as text | CHANGED | Rust now gives the weapon only when `val.trim().parse::<i64>()` succeeds. Residual difference: N4. |
| F21 | `reset_model` prompt column list | STILL OPEN (low, text only) | `reset_model` is unchanged. |

Summary: 12 FIXED (F1, F2, F3, F4, F6, F11, F12, F13, F14, F16, F18, F19), 6 STILL OPEN (F5, F8, F9, F10, F15, F21; F5, F9 and F15 are UNREACHABLE) and 3 CHANGED (F7 and F17 partly fixed, F20 carried as N4).

---

## (B) New findings

### N1: `item_calc_check` now refreshes the avatar, but Ruby does not (low, CONFIRMED; only active event data)

Ruby achievement.rb:1591-1600:
```ruby
def item_calc_check(avatar, v, inv, success_cond=nil)
  count = 0
  avatar.item_inventories                 # reloads only @item_inventories
  v[0].each do |i|
    count += avatar.item_count(i, false)  # r=false: no `refresh`
  end
```
Rust achievement.rs:1446-1452 (`"item_calc_check"`):
```rust
for i in ints(&v[0]) { count += self.item_count(i).await?; }
// item_count: `self.refresh().await?;` (:1697)
```
The F6 fix put an unconditional `refresh()` into `item_count`. So `item_calc_check` now runs `Avatar#refresh` once per item id, where Ruby runs none. The refresh:
- re-reads the avatar row into `pending_row` and sets `refreshed`;
- drops the cached `achievement_inventories` and `avatar_notice`;
- on the next `LiveAvatar::sync`, replaces the in-memory row and drops `decks`, `quest_treasure_cost`, `notice` and `prf_invs`.

Ruby keeps all of these cached, along with any unsaved avatar columns, across the check.

Trigger: an active `item_calc_check` record is checked. These are records 236-238, 411-412, 486-489 and 1003-1007 (any_time) and 302-303. Examples are any `achievement_check(false)` from the lobby, or after an item gain. Later code in the same request then reads freshly loaded associations in Rust and stale ones in Ruby. One example is a later `check_exclusion_achievement` iterating `achievement_inventories`, which Rust reloads from the DB.

Every shipped record of this kind ended in 2012-2016, so this needs a re-enabled event. The counts themselves are the same, because Ruby reloads `@item_inventories` with the default `r=true`.

### N2: `delete_all_cpu_data` with 2 or more CPU players does not store `cpu_player` in the shared cache (low, CONFIRMED)

Ruby player.rb:119-133 (`Player.get_cpu_player`, called by delete_all_cpu_data.rb:10):
```ruby
ai = Player.filter({:role=>ROLE_CPU}).all
if ai.size > 0
  ret = ai[rand(ai.size)]
...
CACHE.set("cpu_player", ret)
```
Rust scripts.rs:116-137:
```rust
} else if cpus.len() == 1 {
    cpu_avatar_id(pool).await?          // goes through duel_load::cpu_player_id, which sets "cpu_player"
} else {
    let pid = cpus[crate::rule::rng::kernel_below(cpus.len() as u64) as usize].0;
    sqlx::query_scalar("SELECT id FROM avatars WHERE (player_id = ?) LIMIT 1")...   // no cache set
};
```
memcached is shared by every process (db/cache.rs), and the script first flushes it.

Trigger: run `delete_all_cpu_data` on a database with 2 or more `role=4` players while servers are running.
- **Ruby:** the script leaves `cpu_player` set to the player whose Monster decks it just deleted. Every server's later `AI.player` / `Player.get_cpu_player` then returns that player, with its decks gone, until the next flush.
- **Rust:** the key stays empty, and each server picks its own random CPU player (duel_load.rs:372).

### N3: Residual nil-`progress` paths (low, UNREACHABLE)

- **`cache_check_inv` in the progress-update path** (:1316, :734). Ruby `event_point_check` does `inv.progress += point` first, which raises NoMethodError on nil even with point 0 (`cleared_achievement_progress_update` → `progress_update`). Rust stores `null` in the cache and continues. That stored `null` then reads back as a miss.
- **`progress_inheriting`** (:869). Ruby `self.progress = prev_ai.progress` copies nil. Rust writes `p.unwrap_or(0)`, which is 0.

The column default (0) makes both unreachable.

### N4: `bp_ranking_reward` weapon id: residual gaps in the new text-parse rule (low, LIKELY)

Ruby :30 `a.get_slot_card(SCT_WEAPON, val)` passes the raw String. Two steps follow:
1. `WeaponCard[val]` runs `WHERE id = '<val>'`. SQLite's INTEGER affinity converts the text whenever it is a well-formed number: `"5005.0"`, `"5e3"` and `" 5005 "` all match.
2. `i.card_id = card_id` typecasts with `Integer(val, 10)`. That raises `Sequel::InvalidValue` for `"5005.0"` and `"5e3"`, which aborts the script.

Rust scripts.rs:400 uses `val.trim().parse::<i64>()`, which differs in two ways:
- `"5005.0"` / `"5e3"`: Rust silently gives nothing and continues, where Ruby aborts.
- Unicode whitespace (for example a full-width space, `\u{3000}5005`): Rust trims it and gives the weapon. SQLite does not treat it as numeric, so Ruby gives nothing.

Trigger: the operator's weapon-id input at the prompt.

### N5: Script `Avatar#save_changes` paths skip Avatar's save-time validation (low, LIKELY)

Ruby Avatar has `validates { uniqueness_of :name }` (avatar.rb:79), which runs on every `save_changes`. It queries `avatars WHERE name = '<name>' AND id != <id>`. It raises `Sequel::ValidationFailed` when another avatar has the same name. It also raises in the sqlite3 quote when the stored name is invalid UTF-8; Rust models that case itself in `db::avatar_name_check` and applies it in `set_gems`.

Rust skips this check on several script paths that save avatars:
- `bp_ranking_reward`'s BP reset (scripts.rs:478-483): `UPDATE avatars SET point = 1500 ...`.
- `extend_limit` / `extend_sale_limit` `sale_limit_at` (scripts.rs:37-55, the `extend(pool, "avatars", ...)` call).

Both run neither the uniqueness check nor `avatar_name_check`.

Trigger: an avatar with a duplicate name or an invalid-UTF-8 name among the rows these scripts touch. Ruby aborts the loop at that avatar, so the rows after it stay unchanged. Rust updates every row.

### N6: `reload_inv` on a deleted row (low, UNREACHABLE)

Ruby `ai.refresh` (avatar.rb:4258) raises `Sequel::Error "Record not found"` when the row is gone. Rust `reload_inv` (:757-768) keeps the stale row and continues. Inventory rows are never deleted by game code, only moved to `avatar_id 0`.

### N7: `ensure_models` wraps each model in `BEGIN IMMEDIATE ... COMMIT/ROLLBACK` (low, UNREACHABLE in practice)

db/mod.rs:147-157. Ruby runs `create_table` and `alter_table` without a transaction. If an `alter_table` failed after `create_table`, Ruby would keep the new table and Rust would roll it back. Neither fails with the shipped schema. Two side effects of the change:
- The admin pool (`connect`, 4 connections) and the server pool (1 connection) both hold a write lock briefly per model.
- A `BEGIN IMMEDIATE` also waits on the 5 s busy timeout when another process holds the lock, which Ruby would not do for a pure `table_exists?` check.

Neither is game-visible.

Checked and found no difference:
- `model_cache.rs` against Sequel 4.49 `plugins/caching`:
  - the key `"Unlight::Model:pk"`;
  - ttl 3600, or 1200 for CharaCardStory and TotalCharaVoteRanking;
  - `ignore_exceptions` on get/delete only, not on set;
  - MatchLog without `ignore_exceptions`;
  - the list of 46 models, which matches the 46 `plugin :caching` lines.
- `clear_code` cache delete and `kind IS ?`.
- The new-list cache and its semantics.
- `apology_time` / `get_apology_items`. Spot-checked against Ruby 2.7 `month_arg`/`obj2ubits` and the day rollover. Detailed apology flow belongs to the avatar area.
- `set_gems` through `pending_row`, writing only on change.
- `exists()` through the model cache; all six tables it is used with are cached models.
- `get_item` through `AvatarItem[id].id`.
- `cached_data_version` against `Dialogue/CharaCardStory::data_version`; a cached 0 is truthy in Ruby and `Some(0)` in Rust.
- `search_by_name_prefix` literal SQL with `server_type IS ?`.
- The connection pragmas: `case_sensitive_like=1`, as Sequel's SQLite adapter sets; busy timeout 5000 ms; create_if_missing.
- `ranking_update.rs`: the weekly-row full-column `save` with cache delete, and `EstimationRanking` `save_changes` writing only the changed columns. The ranking internals belong to the ranking area.

---

## (C) Changed code covered

- `db/achievement.rs`: the whole diff except the inline `#[cfg(test)]` module, which was not read:
  - `ruby_to_i`;
  - `Achievement::from_row`;
  - `get_progress`, `InvRow.ach` and `progress(op)`;
  - `InfoLists::push` and `apology_time`;
  - `Achievements::new`, `ach`, `ach_lookup*`, `selectable_array_of`, `refresh`/`reset` and `cache_check_inv`;
  - `inv_finish`, `check_time_over`, `progress_inheriting` and `create_inv` stamps;
  - `clear_code`;
  - `achievement_check` (nil-achievement branch), `clear`, `check_new_achievement`, `check_exclusion`, `check_set_loop` and `week_record_check`;
  - `info_set` and `cleared_achievement_progress_update`;
  - `cond_check`/`run_check`: event point, halloween, weapon_multi, event_point_cnt, get_rare_card, other_duel_cnt;
  - `chara_card_check` and the item counters;
  - `confirmed_friend_num`, `write_notice`, `exists`, `binder_id`;
  - `get_own_vanguard_card_id` and `get_own_card` (only the parts that touch caches; the rest is the avatar area);
  - `set_gems`, `get_part`, `get_item`, `selectable_array`, `insert_card_inventory_opt`, `add_chara_card`;
  - `get_card_level_record_check` and `get_apology_items`.
- `db/model_cache.rs`: the new file, read in full.
- `db/mod.rs`: `connect`/`connect_server` options, the trap helpers (only checked for script impact), `transaction_begin` (no script uses it; the Ruby `DB.transaction` blocks in debug_item_ins and ranking_event_reward are respectively a `pool.begin()` transaction and unreachable after `exit()`), `ensure_models`, `RawText`, `avatar_name_check` and `sql_literal_check`.
- `db/model.rs`: `cached_data_version`, `search_by_name_prefix` and `CharaCardStory::find`.
- `scripts.rs`: the whole diff (`yesterday`, `delete_all_cpu_data`, `update_const_keys` RNG, `ranking_event_reward`, `bp_ranking_reward`, `backtick` ENOENT behaviour, `backup_db` date).
- `db/ranking_update.rs`: only the local-time changes (F16) and the save semantics.
- `bin/unlight-admin.rs`, both JSON inputs and the dumper: unchanged since Round 1, not re-read.

Coverage: all 21 Round 1 findings re-verified. Every hunk of the changed Rust in this area was reviewed against Ruby, except the inline test module, which was skipped under the blindness rules.

**Counts:**
- Round 1: 12 FIXED, 6 STILL OPEN (F5, F8, F9, F10, F15, F21; F5, F9 and F15 are UNREACHABLE) and 3 CHANGED (F7, F17 partly fixed; F20 residual carried as N4).
- New: 7 findings (N1-N7), all low. N1, N2, N4 and N5 are reachable; N3, N6 and N7 are UNREACHABLE.
