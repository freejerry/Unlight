# 18 — Achievement model, operator scripts, model migrations (blind review)

Ruby: `app/server/src/model/achievement.rb`, `achievement_inventory.rb`, `app/server/script/*.rb`, the `create_table`/`alter_table` code in every model.
Rust: `server-rs/crates/unlight-server/src/db/achievement.rs`, `src/scripts.rs`, `bin/unlight-admin.rs`, `db/mod.rs`, `db/model.rs`, plus `db/ranking_update.rs` (the `update_ranking` script body). Generated inputs: `protocol/achievement_conditions.json` (from `tools/dump_achievement_conditions.rb`) and `protocol/model_migrations.json`.

How I checked:
- I re-ran `ruby server-rs/tools/dump_achievement_conditions.rb`. Its output is byte-identical to the committed `achievement_conditions.json`. That gives 1205 ids, 0..1205 without 695, with 695 also missing from the Ruby source. The hash literal is in ascending order, so the sorted JSON keeps the Ruby iteration order. No arguments contain symbols or ranges.
- No `sequel` gem is installed here, so `model_migrations.json` could not be regenerated. Instead I parsed every model's `set_schema` and `alter_table` block with a script and compared them with the JSON. The comparison covered column names, order, types, defaults (constant defaults resolved by hand), `NOT NULL`, the number of indexes, UNIQUE, the add-column list, the target table and the guard class. Everything matched, see section C.
- I checked the shipped CSV data (`data/csv/*/Achievements.csv`) to decide what is reachable.

---

## Coverage table

### achievement.rb

| Ruby def | Rust | Status |
|---|---|---|
| `Achievement::get_new_list` (78) | `check_new_achievement` filter, achievement.rs:924 | **DIFF** (F1: memcache cache missing) |
| `get_card_check_achievement_ids` (93) | `card_check_achievement_ids` :129 | same |
| `is_chara_card_check` (112) | `is_chara_card_check` :120 | same |
| `get_card_level_record` (121) | inside `get_card_level_record_check` :1954 | same (nil card / nil kind edge: F14) |
| `get_set_end_at_record` (149) | not found | dead (no caller anywhere) |
| `get_exclusion_list` (165) | `get_exclusion_list` :241 | same |
| `get_set_loop_list` (174) | `get_set_loop_list` :245 | same |
| `get_items` (184) | `get_items` :217 | same (`ruby_to_i` edge F17) |
| `get_selectable_items` (197) | :225 | same |
| `get_selectable_array` (201) | :229 | DIFF, low (F11: no cache) |
| `get_end_at` (221) | :250 | same |
| `get_code` (237) + `ClearCode.get_code` | `clear_code` :768 | same (nil code edge F13) |
| `cond_check` (242) | `cond_check` :1167 | same, except the event_point cache (F2) |
| `check_expiration` (262) | :266 | same |
| `progress_update` (278) | `cleared_achievement_progress_update` :1136 | same (cache side effect only, F2) |
| `is_any_time_check` (289) | `is_any_time_check` :124 | same for valid ids; unknown id: F5 |
| `level_check` (1512) | run_check :1206 | same |
| `duel_win_check` | :1211 | same |
| `quest_clear_check` | :1216 (+ `get_quest_flag`) | same |
| `friend_num_check` | :1221 (`confirmed_friend_num`) | same (Ruby's `get_link` never caches: `unless` takes the assignment as its condition) |
| `item_num_check` | :1226 | same value; refresh side effect missing (F6) |
| `halloween_check` | :1231 | same value; Ruby reads a stale association (F7) |
| `item_check` | :1255 | same (F6) |
| `item_complete_check` | :1264 | same (F6) |
| `item_calc_check` | :1277 | same |
| `item_set_calc_check` | :1285 | same (F6); max 5 slots, so no shift overflow |
| `chara_card_check` | `chara_card_check` :1459 | same; max 3 slots, so no overflow |
| `chara_card_deck_check` | :1299 | DIFF, low (F8) |
| `get_record_clear_quest_no` / `get_record_clear_prf_no` / `get_record_part` | not found | dead: only `get_cond_info_str` uses them |
| `get_cond_info_str` / `get_data_csv_str` | not found | dead for the servers; only the client build script `app/client/script/create_const_data.rb` uses them |
| `quest_no_clear_check` | :1407 | same |
| `get_rare_card_check` | :1419 | same (Sequel `graph` LEFT JOIN plus WHERE on the joined columns = inner join) |
| `duel_clear_check`, `duel_clear_win_check`, `quest_present_check`, `record_clear_check` | :1407 | same |
| `get_card_level_check` | :1437 | same |
| `week_duel_clear_check`, `get_weapon_check`, `week_quest_clear_check`, `find_raid_profound`, `raid_btl_cnt`, `multi_quest_clear_check`, `invite_count_check`, `raid_boss_defeat_check`, `get_part_check`, `daily_record_clear_check`, `other_raid_btl_cnt`, `use_item_check`, `self_raid_claer_check` | :1438-1450 | same |
| `quest_point_check` | :1322 | same |
| `weapon_multi_num_check` | :1327 | same value (F6); Ruby crashes on an empty list (data has none) |
| `raid_all_damage_check` | :1350 | same value; SERVER_LOG line missing (F10) |
| `created_days_check` | :1375 | same (nil `created_at` edge F15) |
| `event_point_check` | in `cond_check` :1192 | **DIFF** (F2: `CACHE.set` missing) |
| `event_point_cnt_check` | :1381 | **DIFF** (F2: Ruby raises NoMethodError on a cache miss) |
| `other_duel_cnt_check` (2218) | **not found** (falls into the `other =>` warn arm at :1451) | **DIFF** (F3) |
| `item_full_num_check` | :1394 | same (F6) |
| `item_later_num_check` / `item_later_calc_check` | :1399 | same (F6; nil `created_at` edge F15) |
| `get_inheriting_progress` | :280 | same for valid conds; unknown cond: F5 |
| `get_chara_card_progress` / `get_item_set_calc_check` / `get_progress` | `get_progress` :296 | same (both key on `self.id`, not `cond`) |

### achievement_inventory.rb

| Ruby def | Rust | Status |
|---|---|---|
| `restart` | `inv_restart` :626 | same; 2 SERVER_LOG lines missing (F10) |
| `finish` | `inv_finish` :642 | same |
| `failed` | `inv_failed` :660 | same |
| `finish_delete` | `inv_detach(.., false)` :668 | same |
| `is_end` | `inv_is_end` :1028 | same |
| `check_time_over?` | `check_time_over` :689 | same |
| `progress_inheriting` | `progress_inheriting` :712 | **DIFF** (F4) |

### Scripts

| Script | Rust | Status |
|---|---|---|
| backup_db.rb (+`csv_output`) | `scripts::backup_db` :730 | same; local-time date (F16) |
| bp_ranking_reward.rb | `scripts::bp_ranking_reward` :361 | DIFF, low (F18, F19, F20) |
| check_combine_weapons_param.rb | `missing_sql_create` :104 | same (LoadError: `script/sql_create.rb` does not exist) |
| create_event_profound.rb | admin `CreateEventProfound => {}` | same (`PRF_AUTO_CREATE_EVENT_FLAG = false`) |
| debug_item_ins.rb | `scripts::debug_item_ins` :181 | same |
| delete_all_cpu_data.rb | `scripts::delete_all_cpu_data` :114 | same (the no-CPU path ends in the same `charactor_id` NoMethodError via `regist`) |
| delete_rental_card.rb | `missing_sql_create` | same (LoadError) |
| event_ranking_reward.rb | `scripts::event_ranking_reward` :243 | same (Sequel 4 without core_extensions: `:point.desc` raises; `start_up` without its argument raises ArgumentError) |
| extend_limit.rb / extend_parts_limit.rb / extend_sale_limit.rb | `extend_limit` / `extend_parts_limit` / `extend_sale_limit` | same, except local `Date.today` (F16) |
| import_csv_data.rb (+`print_file_list`, `csv_import`) | `scripts::import_csv_data` :588 | same (on SQLite, Ruby drops and recreates the first table, `achievements` from `sb/Achievements.csv`, then dies at `suffix.blank?`) |
| ranking_event_reward.rb | `scripts::ranking_event_reward` :277 | same; `Time.new(...)` is local time (F16) |
| reset_model.rb | `scripts::reset_model` :316 | same; prompt column list edge (F21) |
| update_const_keys.rb (+`genSecret`) | `scripts::update_const_keys` :230 | same (byte-identical template, no DB) |
| update_ranking.rb | `ranking_update::update_ranking` :368 | same dispatch; local-time weeks/days (F16). Ranking internals belong to the ranking review. |
| create_font_swf.rb / create_spec.rb / create_sv_ip.rb | not ported | build helpers, not reachable from servers or operator flows |

### Model load-time schema

76 models are loaded by `unlight.rb`; `combine_weapon_card_inventory` is the 77th and is not loaded. Rust: `model_migrations.json` plus `db::ensure_models` / `ensure_model` (mod.rs:54-87). Status: same, see section C.

### db/model.rs

| Item | Status |
|---|---|
| `version_of` / `data_version` vs `CharaCardStory::data_version` / `version` | same values. Ruby caches the version in memcache with no TTL; Rust recomputes it each time (low, data-server scope). |
| `Avatar::first_of_player` | same (`avatars[0]`) |
| `search_by_name_prefix` | same (`Sequel.like` does not escape `%`/`_`; both use `ESCAPE '\'`) |

---

## Findings

### F1 — `Achievement::get_new_list` result is cached in memcache with no TTL; Rust recomputes every time (medium, CONFIRMED)

Ruby achievement.rb:78-89:
```ruby
ret = CACHE.get("achi_new_list#{clear_id}")
unless ret
  Achievement.all.each { |a| if a.check_expiration&&(a.prerequisite == 0||clear_id == a.prerequisite) ... }
  CACHE.set("achi_new_list#{clear_id}",ret)   # no TTL
```
Rust achievement.rs:924-932:
```rust
let new_list: Vec<i64> = self.def_order.iter().filter(|id| { let a = &self.defs[id];
    a.check_expiration(now) && (a.prerequisite.unwrap_or(0) == 0 || a.prerequisite == Some(a_id)) })
```
In Ruby, `check_expiration` is evaluated once per `clear_id`, when the cache is filled after the last `CACHE.flush_all`. That flush happens on every Ruby process start or script run. Rust evaluates it on each call.

Scenarios:
1. **Event start.** An event record with `prerequisite 0` and `event_start_at` 04:00 is not offered by Ruby when the list for clear id 0 was cached at 03:00. It stays absent until some process restarts. Rust starts offering it at 04:00.
2. **Event end.** A record that was cached while active is still offered after `event_end_at`. Ruby's `check_new_achievement` then creates a new `achievement_inventories` row and sends `sc_add_new_achievement`. The next `achievement_check` hits `check_time_over?`, which moves the row to `avatar_id=0`. Because the avatar no longer owns a row for that id, the next `check_new_achievement` creates another row, and so on. Each achievement check therefore inserts a row and sends add-new and info packets. Rust stops offering the record at `event_end_at`.

Shipped data: every event record's window is already in the past at cache-fill time, so this is only reachable with new or edited event dates. Those dates are how events were run. Rust has a memcache emulation (`db/cache.rs`), but achievements do not use it.

### F2 — `event_point_check` / `event_point_cnt_check`: Rust drops the memcache handoff, and Ruby's cache-miss path raises NoMethodError (medium, CONFIRMED)

Ruby achievement.rb:2129 and 2141-2145:
```ruby
CACHE.set("achi_check_inv:#{avatar.id}_#{inv.achievement_id}",inv)          # event_point_check
...
check_inv = CACHE.get("achi_check_inv:#{avatar.id}_#{v[0]}")
unless check_inv
  check_inv = avatar.get_achievement(v[0])                                   # event_point_cnt_check
```
`Avatar#get_achievement` does not exist; only `get_achievementB` is defined (avatar.rb:4499). `Avatar#method_missing` (avatar.rb:3001) forwards to `@event.send(:get_achievement, ..)`. AvatarEvent has no such method, so the call raises NoMethodError. Without `@event`, it raises on nil.

Rust achievement.rs:1381-1392 always reads the DB row:
```rust
"SELECT progress FROM achievement_inventories WHERE avatar_id = ? AND achievement_id = ? ORDER BY id LIMIT 1"
```
Trigger: records 529-534 are `event_point_cnt_check` on 528 with `any_time=true`. When they are active and an avatar has not gained event points since the last cache flush, Ruby raises from any achievement check that reaches them. That includes `check_new_achievement` immediately after 529 is created, because 529 is any-time. The handler's request aborts mid-way, after earlier DB writes. Rust copies the progress and carries on. When the cache key does exist, Ruby uses the cached inventory object rather than the DB row. That only matters if progress changed outside `event_point_check`.

Shipped data: 528-534 ended on 2014-09-03, so this is reachable only when the event is re-enabled.

### F3 — `other_duel_cnt_check` is not ported (medium, CONFIRMED)

Ruby achievement.rb:2218-2230:
```ruby
list = avatar.duel_foe_avatar_get_cache          # distinct foes from MatchLog since RECORD_OTHER_AVATAR_DUEL_CHECK_START (+2 SERVER_LOG lines)
inv.progress = progress; inv.save_changes
success_cond = v unless success_cond
if inv.progress >= success_cond then ret = true
```
Rust achievement.rs:1451-1454:
```rust
other => { tracing::warn!("achievement {ach_id}: condition {other} not ported yet"); false }
```
Trigger: the game server calls `achievement_check(RECORD_OTHER_AVATAR_DUEL_IDS)` (records 822-825) after every duel (game_controller.rb:214; Rust services/game.rs:709). With 822 active, Ruby sets progress to the number of distinct opponents and clears at 3. Rust never updates progress and never clears, so the reward, the `sc_achievement_clear` and the progress string all differ. Shipped data: 822-825 ended on 2015-09-30, so `check_time_over` removes them first. Reachable when the event is re-enabled.

### F4 — `progress_inheriting` when the previous record's inventory is missing (low, CONFIRMED)

Ruby achievement_inventory.rb:115-121:
```ruby
prev_ai = AchievementInventory.filter([:avatar_id => self.avatar_id, :achievement_id => prev_id]).all.first
self.progress = prev_ai.progress          # NoMethodError when nil
```
Rust achievement.rs:729-731 skips instead:
```rust
if let Some((p,)) = prev { self.set_progress(inv, p.unwrap_or(0)).await?; }
```
The Ruby method also raises when `self.achievement` is nil; Rust returns `Ok`.

Trigger: `check_set_loop_achievement` first moves every set member to `avatar_id 0`, then creates the lowest id and calls `progress_inheriting`. If that record's cond is `invite_count`, `raid_boss_defeat`, `other_duel_cnt` or `item_full_num`, and its prerequisite is in the set or was never held, Ruby raises after inserting the row. Rust continues and also runs the follow-up `achievement_check`. No shipped active record uses `set_loop`, so this is not reachable with shipped data.

### F5 — Unknown cond or id in CONDITION_SET: Ruby raises, Rust returns false/0 (low, UNREACHABLE with shipped data)

Ruby `is_any_time_check` is `CONDITION_SET[self.id][2]` (:290). `get_inheriting_progress` is `CONDITION_SET[self.cond][0]` (:2262). Both raise NoMethodError when the entry is nil. Rust `is_any_time_check` :124 and `get_inheriting_progress` :281 return false/0.

The only data id without an entry is 695. It has `prerequisite 9999999`, which no code ever clears, so it never enters a new list. Every shipped `cond` is valid.

### F6 — Checks that call `avatar.refresh` in Ruby do not mark the avatar refreshed in Rust (low-medium, LIKELY)

In Ruby, `item_count`, `item_count_later`, `set_item_count_later`, `full_item_count` and `get_some_weapon_list` all start with `refresh if r`, and `r` defaults to true (avatar.rb:377-430). So `item_num_check`, `item_check`, `item_complete_check`, `item_set_calc_check`, `item_full_num_check`, `item_later_*` and `weapon_multi_num_check` each reload the avatar row, discarding unsaved column changes, and drop every cached association, including `achievement_inventories`.

Rust `item_count` and friends (achievement.rs:1490-1528) are plain queries. They never call `self.refresh()`, so `refreshed` stays false. `LiveAvatar::sync` (live_avatar.rs:203) then does not reload the row or drop `decks` / `notice` / `prf_invs`, and `Achievements.invs` stays cached.

Trigger: the item records are any-time records (399 `item_num_check` entries). Any `achievement_check(false)` while one is running refreshes the avatar in Ruby, for example lobby_controller.rb:354 or match_controller.rb:846. A Ruby caller holding unsaved avatar columns loses them, while Rust keeps them.

The stale `invs` cache can also change later loops. Example: `check_exclusion_achievement` in Rust can still see a row that `check_time_over` already detached and push `Delete` for it. Ruby would have reloaded the list without that row.

### F7 — `halloween_check` / `chara_card_deck_check` read cached associations in Ruby, fresh rows in Rust (low, LIKELY)

Ruby reads `avatar.avatar_quest_inventories` (:1554) and `avatar.chara_card_decks` (:1665) without a refresh, so it uses the association as last loaded on that avatar object. Rust queries the DB each time (:1232, :1301). Ruby also raises when `qi.quest` is nil; Rust's LEFT JOIN yields rarity 0. The records involved (49-51, 58) ended in 2011.

### F8 — `chara_card_deck_check` card list (low, CONFIRMED, inactive data)

Ruby `cards_id` (chara_card_deck.rb:64-94) sorts the inventories with an unstable `sort` on `position`. It raises on a nil position, because of the `a.positon=` typo, and it drops inventories whose CharaCard does not exist (`ret << c if c`). Rust (:1308-1314) uses `ORDER BY position, id` and keeps every `chara_card_id`, including missing cards, mapped to 0.

### F9 — `is_end` / `check_expiration` on unparsable dates (low, UNREACHABLE)

Rust treats an unparsable `end_at` as expired (`is_none_or`, :700) and an unparsable start or end as absent. Ruby/Sequel would raise while typecasting. Values written by Sequel always parse.

### F10 — Missing SERVER_LOG lines (low, CONFIRMED)

The missing lines are:
- `restart`: "achievement inv restart start/end".
- `raid_all_damage_check`: `dmg:`.
- `duel_foe_avatar_*`: lists (see also F3).

### F11 — Other memcache and model caches not reproduced (low, CONFIRMED)

- `get_selectable_array` is cached as `selectable_items#{id}` forever.
- `Achievement` has `plugin :caching`: `Achievement[id]` and `ai.achievement` come from memcache with the default TTL of 1h.
- Rust loads the definitions once per `Achievements::new` (achievement.rs:502) and never reloads them.

Editing the `achievements` table while servers run is therefore picked up at different times: Ruby after the TTL (never, for the selectable list) and Rust only for newly created avatar sessions.

### F12 — NULL `progress`, `state` and other nil columns (low, UNREACHABLE)

Rust uses `unwrap_or(0)` throughout (`InvRow::progress`, the info lists). Ruby `nil + 1` raises, and an info string with nil progress prints "" where Rust prints "0". The column defaults (0) prevent this in practice.

### F13 — Clear code with a NULL `code` (low)

Ruby `ClearCode.get_code` returns `cc.code`, which can be nil, so `inv.code` becomes nil. Rust `code.unwrap_or_default()` (:792) stores "". The column is `UNIQUE`, so at most one such row can exist.

### F14 — `get_card_level_record` with a nil card or nil kind/rarity (low, UNREACHABLE)

Ruby `new_cards.push(CharaCard[c_id])` can push nil, and `cc.kind` then raises. A nil `kind` matches no `when` branch. Rust skips missing cards (:1962) and treats a nil kind as 0, which is `CC_KIND_CHARA` and therefore matches. Every caller passes existing cards.

### F15 — `created_days_check` / `item_later_*` with nil `created_at` (low, UNREACHABLE)

Ruby raises: `Time - nil` in one case, `Time > nil` in the other. Rust uses "now", giving 0 days (:1376), or returns count 0 (:1513).

### F16 — Scripts use local-time `Date.today` / `Time.new` / `Time.now.strftime`; Rust uses UTC (low, LIKELY, depends on the server's TZ)

Affected places:
- extend_limit.rb:16, extend_parts_limit.rb:17 and extend_sale_limit.rb:16: `yday = Date.today - 1`.
- weekly_duel_ranking.rb:130 (`Date.today.wday`) and total_duel_ranking.rb:89 (`Date.today - 30`), both reached through update_ranking.
- ranking_event_reward.rb:173-174: `Time.new(2016,9,14,17).utc`.
- backup_db.rb:84: `Time.now.strftime("%y%m%d")` for the file name.

The Rust equivalents use `time::now().date()`, or the hard-coded `'2016-09-14 17:00:00.000000'`, all in UTC (scripts.rs:32-34, 293, 751; ranking_update.rs:36, 82-84).

Example: on a JST host at 03:00 local time, the Ruby extend scripts select rows with `sale_limit_at > <local yesterday> 00:00 UTC`, one day later than Rust. The weekly ranking week can also start on a different Sunday, and the 2016 raid window shifts by 9h. `TOTAL_EVENT_RANKING_CHECK_PRF_TIME` (2116) is far in the future either way.

### F17 — `ruby_to_i` differs from `String#to_i` on a leading `_` and on overflow (low)

Rust (achievement.rs:162-176) keeps `_` anywhere among the digits: `"_5"` gives 5 where Ruby gives 0, and `"1__2"` gives 12 where Ruby gives 1. Numbers past i64 give 0, where Ruby returns a Bignum. Only malformed item strings, operator input or CSV data would trigger this.

### F18 — `bp_ranking_reward`: a non-positive rank or top count (low, CONFIRMED)

Ruby bp_ranking_reward.rb:26/70 call `.limit(top)` / `.limit(rank)`. Sequel 4 converts the String with `to_i` and raises `Sequel::Error "Limits must be greater than or equal to 1"` for values below 1, so the script aborts before handing anything out.

Rust scripts.rs:369-376 binds the value into `LIMIT ?`:
- 0 returns no rows and raises a different error ("undefined method `point' for nil").
- A negative value is "no limit" in SQLite. `b` becomes the lowest BP on the server, and every avatar with `point >= b` receives the weapon (or the tier rewards).

Trigger: the operator types `-1` (or `0`, or text) at the rank prompt.

### F19 — `bp_ranking_reward`: border BP is NULL (low, CONFIRMED)

Ruby :82 `upper = b` accepts nil. The next tier then queries `point < NULL`, which matches nothing, and the script continues to the later prompts (the 1800-BP reward and the resets). Rust :461:
```rust
let Some(b) = b else { anyhow::bail!("comparison of Integer with nil failed (ArgumentError)") };
```
This aborts the whole script. It needs the rank-th avatar to have a NULL `point`.

### F20 — `bp_ranking_reward`: weapon id given as text (low, LIKELY)

Ruby passes the raw String `val` to `get_slot_card`, so `WeaponCard["5005x"]` runs `id = '5005x'`. SQLite cannot convert that text, so nothing matches and no card is given. Rust uses `ruby_to_i(&val)`, which gives 5005, and the card is given (:396). The same applies in reverse for an empty string or `"abc"` (both give nothing).

### F21 — `reset_model` prompt lists the columns (low, edge)

Ruby prints `Model.columns`, which was cached when the model loaded, before that run's `alter_table` added columns. So on the first run after an upgrade, newly added columns are missing from the prompt. Rust reads `pragma_table_info` after `ensure_model` (:339) and lists them all. The difference is only in the text shown.

---

## C. Model migrations (`model_migrations.json` / `ensure_models`)

The static comparison of all 77 model files against the JSON found no difference:
- Column names and order, types (including the literal Sequel types `bignum`, `int`, `string`, `Boolean`), defaults and `NOT NULL` all match. Constant defaults match: `DUEL_CHANNEL_MAX` 2000, `DSS_DOWN` 1, `PARAM2_DEFAULT` 536881152, `AVATAR_RECOVERY_SEC` 1800, `FREE_DUEL_COUNT` 3, `AP_INV_MAX` 30, `QUEST_MAX` 4, `CPU_AI_OLD` 10, `RAID_*_DEF` 10/100, `PRF_COPY_TYPE_OWNER` 1, the rest 0.
- `:unique` columns get inline `UNIQUE` plus a separate index, as Sequel generates them.
- `event_serial.rb` has an empty `alter_table :real_money_items` block, kept as no adds.
- `action_card.rb`'s hand-written `create_table` matches.
- `combine_weapon_card_inventory` is `loaded:false` and is only created by `reset_model`/`backup_db`, the scripts that `require` it.

Every guard uses the same model and table it alters. `ensure_model` checks the target table's columns, which is equivalent because Ruby's cached `Model.columns` reflects the pre-alter table. `ensure_models` runs on one connection in `unlight.rb` load order, after `cache::flush_all`, in both main.rs:80-83 and unlight-admin.rs:69-72. That matches Ruby, where `constants.rb` flushes memcache before the models load.

Not verifiable here: the exact SQL text Sequel would emit, because Sequel is not installed. The structure and values agree.

---

## Coverage stats

- Ruby defs in scope: 79 (achievement.rb 67, achievement_inventory.rb 7, script defs 5), plus 16 script top-level bodies, 3 build helpers and 77 model schema blocks.
- Reviewed: 79/79 defs, 16/16 scripts, 77/77 schema blocks; build helpers noted.
- Not found in Rust:
  - `other_duel_cnt_check`: reachable when its event is active (F3).
  - `get_set_end_at_record`: dead.
  - `get_cond_info_str`, `get_data_csv_str`, `get_record_clear_quest_no`, `get_record_clear_prf_no`, `get_record_part`: client build only, dead for the servers.
  - The 3 build-helper scripts.
- Coverage: 100% reviewed. Of the defs, 8 are not ported: 1 reachable and 7 dead.
