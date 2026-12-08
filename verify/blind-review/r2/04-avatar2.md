# Round 2 review 04: avatar.rb lines 1800-5406

Repo at rust-backend 38c8a2a (`rb`), compared with round 1 (c2403c8). Ruby paths are relative to `app/server/src/`. Rust paths are relative to `server-rs/crates/unlight-server/src/`.

## (A) Status of the round-1 findings

| # | Round-1 finding | Status | Notes (current Rust location) |
|---|---|---|---|
| 1 | `quest_all_out` handled every quest; Ruby skips the element after each deleted one | **FIXED** | db/avatar.rs:552-570 now walks an index and calls `remove(i-1)` without moving back, so the next element is skipped like Ruby's `each`+`delete`. Order is now update, then remove, then log. That matches Ruby (clear_all, then delete, then create_log). |
| 2 | `check_new_achievement` did not use Ruby's `achi_new_list#{id}` cache, which never expires | **FIXED** | db/achievement.rs:1065-1090 now reads and sets `achi_new_list{a_id}` with TTL 0, and stores whole rows. See new finding N1 for the nil `prerequisite` case. |
| 3 | `get_rank` read the current DB point; Ruby uses the point loaded at login | **FIXED** | services/data.rs:52-60, 105, 253, 351: `rank_points` is read when `@avatar` is set (do_login / cs_create_avatar_success) and reused. Nothing on the Data server refreshes `@avatar` before `get_rank` (get_profound from the Data server runs with owner=false, so no achievement_check). |
| 4 | A friend player with no avatar: Ruby continues, Rust raised | **FIXED** (a harmless remnant is left) | db/profound.rs:796-811 pushes `None` (Ruby pushes `nil`) and raises only when the Player row is missing (Ruby: `nil.id`). The `get_profound` membership check uses `contains(&Some(id))`. Remnant: `send_profound_friends` (live_avatar_profound.rs:352-366) still skips that friend. Ruby's truthy `Avatar.new` writes cache key `"get_friend_prf:"`. Nothing ever reads that key, so there is no visible effect (N3). |
| 5 | `send_quest` Christmas swap: Rust used the old quest's rarity | **FIXED** | live_avatar_quest.rs:1386-1408: after the swap, `rarity` is reloaded from the new quest, and a missing quest raises like `nil.rarity`. |
| 6 | `get_real_money_item` had no transaction, lock or END re-check | **FIXED** | live_avatar_money.rs:421-484: BEGIN/COMMIT/ROLLBACK through `transaction_begin` (servers use a pool of 1 connection, and the global REACTOR lock keeps other connections' statements out). There is a per-log re-read and `return` on END, which commits, and the caller then raises on `nil.each` like lobby_controller.rb:227-228. `num` nil raises. `p_log.real_money_item` is loaded once. |
| 7 | `land_clear` allocation edge cases (missing `~`, regex miss, refresh of floor_count, no match) | **FIXED** (the no-match case is equivalent) | live_avatar_quest.rs:986-1065: the regex matches `scan(...)[0]`, `nil[0]` raises, `range[1]` nil raises only when `lo <= cost` (matching `&&` short-circuit), and the refresh was removed. The case where no condition matches still `bail!`s before `get_treasures`. Ruby gets an array `trs`, `get_treasures(array,...)` is a no-op, and then `get_quest_treasure_event(*trs)` raises (wrong arity, or the handler's pack of arrays). So both raise with no DB difference. |
| 8 | `draw_lot` test RNG override through `UNLIGHT_HALLS_MUTATION_PLAYER` | **STILL OPEN** | live_avatar_items.rs:906-915 (`halls_fixture_random`), used by `draw_lot` at :920-939. It only matters when the env var is set. |
| 9 | `use_item` with a missing `avatar_item` row wrote before failing | **FIXED** | live_avatar_items.rs:358-393: `AvatarItem[...]` is looked up through the model cache before any write; nil `duration` raises. An unknown `item_no` now reverts the state and returns `USE_ITEM_FALSE`, and every caller raises `false > 0` (lobby.rs:971, quest.rs:795, game.rs:1216, raid.rs:1019, raid_data.rs:151). That is Ruby's sequence. |
| 10 | Quest clear log: deck lookup and card count differ | **FIXED** (one edge remains, N5) | avatar.rs:580-597: a nil `deck_index` raises, a negative index wraps (`ruby_index`), and a missing deck raises like `nil.cards`. live_avatar_quest.rs:1229-1246: `num` now counts only inventories whose chara_card exists. Remaining edge: see N5. |
| 11 | `is_daily_record_clear` mutates a Ruby constant | **STILL OPEN, UNREACHABLE effect** | live_avatar_quest.rs:1089-1096 is unchanged. As in round 1, `all_week_record_check` runs only in the Lobby process, and the concat happens in Game and Quest processes. |
| 12 | `set_find_time` with a negative timer | **FIXED** (was unreachable) | live_avatar_quest.rs:761-763 uses `ruby_index(len, timer)` with a fallback to `QFT_SET[10]`, the same as `QFT_SET[time] \|\| QFT_SET[10]`. |
| 13 | Lobby chara scenario: stable sort vs Ruby's unstable `sort!` with equal priority | **STILL OPEN** | db/scenario.rs:330-334 `ret.sort_by(...)` (stable). The mixed nil/non-nil priority case now raises like Ruby, which is new and correct. |
| 14a | quest_start / next_land: NULL deck status | **FIXED** | live_avatar_quest.rs:688-690: NULL maps to `i64::MIN`, which never equals `CDS_NONE`. |
| 14b | get_avatar_info_set: nil `quest_flag` / `quest_clear_num` | **FIXED** | avatar.rs:1098-1100, 1212: `Option` plus `pk(...)?` raises at encode. Both callers (data.rs:118-126, lobby.rs:810-817) run the trailing `achievement_check` before `encode`, so the order matches Ruby (raise at `sc_avatar_info` pack, after the check). |
| 14c | profound_duel_start: nil `btl_count` | **FIXED** | live_avatar_profound.rs:465-466 |
| 14d | copy_card: nil rarity | **FIXED** | live_avatar_items.rs:341-350 (raises only when owned, as the `&&` chain does) |
| 14e | nil `quest_find_pow` | **FIXED** | live_avatar_quest.rs:840 and :1487 |
| 14f | update_quest_state: nil `inv.status` | **FIXED** | live_avatar_quest.rs:882 |
| 15 | `get_own_vanguard_card_id`: NULL card position | **STILL OPEN** | achievement.rs:1868-1873 still uses `ORDER BY i.position, i.id`. Ruby `CharaCardDeck#cards` (chara_card_deck.rb:70-83) calls the typo `a.positon = 2` and raises NoMethodError whenever two or more inventories are sorted and one has a NULL position. Rust never raises. Equal positions: Ruby's unstable sort vs Rust's id tiebreak. |
| 16 | Stale association caches in Ruby vs fresh reads in Rust (send_prf_info deck, resend_quest_inventory) | **STILL OPEN** (LIKELY, low) | live_avatar_quest.rs:716-721 still queries the DB each time. `deck_at` is unchanged. |
| 17 | `achievement_check` edges (notice format with nil items; START inventory whose Achievement row is missing) | **FIXED** | achievement.rs:958-965 now raises for a missing achievement when `now_exclusion` is non-empty or when (START and `no==false`). Ruby's `check_time_over?` returns false without an achievement, so it reaches `ai.achievement.cond_check` too. achievement.rs:1003-1006 renders nil as "". |
| 18 | `get_apology_items` malformed body | **FIXED** | achievement.rs:2254-2310: NULL body raises, an entry without `_` raises, `Time.new` normalisation goes through `apology_time`, and `all_clear_body` saves only on change. |
| 19 | `decks_num` refreshes in Rust only | **STILL OPEN** (LIKELY, low) | live_avatar.rs:414-417 `decks_num` still calls `self.refresh()`. Ruby avatar.rb:613 uses the cached `chara_card_decks.size`. New sub-point N4 also affects `get_all_deck_num_include_payment_log`. |

Summary of section A: 13 FIXED (#1-7, #9, #10, #12, #14, #17, #18, with #14 counting as one), 5 STILL OPEN (#8, #13, #15, #16, #19), 1 STILL OPEN but unreachable (#11). No round-1 fix over-corrects into a new difference in normal play. The leftovers are listed as new findings below.

## (B) New findings

### N1. `check_new_achievement`: a NULL `prerequisite` is treated as 0 — low, CONFIRMED (no NULLs in the shipped data)
Ruby achievement.rb:83:
```ruby
if a.check_expiration&&(a.prerequisite == 0||clear_id == a.prerequisite)
```
With `prerequisite = nil`, both `nil == 0` and `clear_id == nil` are false, so the record is never added.
Rust achievement.rs:1080:
```rust
if a.check_expiration(now) && (a.prerequisite.unwrap_or(0) == 0 || a.prerequisite == Some(a_id)) {
```
Here NULL behaves like 0, so the record is added on every `check_new_achievement(0)` pass (and on every other clear_id pass).
Scenario: an `achievements` row with NULL `prerequisite`. The schema default is 0 and every shipped Achievements.csv (ja checked) fills the column. Ruby never hands that record out; Rust hands it to every avatar at the next achievement_check. The difference is now also frozen into the cached `achi_new_list*` entry.

### N2. `get_own_card` for a reborn card with NULL `charactor_id` — low, CONFIRMED (needs NULL data)
Ruby avatar.rb:2302 calls `van_card.base_charactor_id`, which calls `unlight_charactor_id` (chara_card.rb:205), and `nil > CHARACTOR_ID_OFFSET_REBORN` raises NoMethodError.
Rust achievement.rs:1908-1912:
```rust
Some(crate::db::avatar::CC_KIND_REBORN_CHARA) => { let c = charactor_id.unwrap_or(0); ... Some(if c > off { c - off } else { c }) }
```
Rust uses 0 and goes on to search `chara_cards ... charactor_id IS 0`. It never raises. The raising helper `CharaCardRow::unlight_charactor_id` exists at avatar.rs:217 but is not used here.

### N3. `send_profound_friends`: a friend with no avatar — low, CONFIRMED but no visible effect
Ruby avatar.rb:2075-2080: `other_player.current_avatar` returns an unsaved `Avatar.new` (truthy), and Ruby writes `CACHE.set("get_friend_prf:", [..prf ids..], 86400)`.
Rust live_avatar_profound.rs:361 `if let Some(av) = AvatarBrief::current_of(...)` skips the friend.
Only the cache key `get_friend_prf:` differs, and no avatar id reads it, so nothing observable changes. A related variant: when the friend's Player row is missing but avatars with that `player_id` still exist, Ruby skips (`other_avatar` is nil) and Rust writes the key for the orphan avatar. Again nothing observable.

### N4. `get_all_deck_num_include_payment_log`: NULL `payment_logs.num` — low, CONFIRMED (edge)
Ruby avatar.rb:2561 `p_logs.each { |plog| add_num += plog.num }` raises TypeError on a nil `num`.
Rust live_avatar.rs:423-429 uses `SELECT SUM(num)`, which skips NULLs, so there is no raise. The result is `cs_deck_max_check` answering normally instead of raising.

### N5. `quest_all_out` clear log when the Quest row is gone, or `floor_count` is nil — low, CONFIRMED (edge)
Ruby quest_clear_log.rb:99: with `r = RESULT_PO_DELETE`, `qp` is 0, so `aqi.quest.quest_map_id` is always evaluated. A deleted Quest raises NoMethodError, which escapes `quest_all_out`, leaves `do_login` part-done, and skips the later inventories and the deck status reset. For the infinite tower, `qp = floor_count` with nil `floor_count` inserts NULL.
Rust avatar.rs:593-597:
```rust
let map = model_cache::cols(.., QUEST, q.quest_id.unwrap_or(0), &["quest_map_id"]).await?;
let qp = if map.and_then(|m| m.0) == Some(QM_EV_INFINITE_TOWER) { self.row.floor_count.unwrap_or(0) } else { 0 };
```
A missing quest gives qp 0, the log row is inserted, and the loop continues. A nil floor_count gives 0, not NULL.
Scenario: a player logs in to the Data server while holding an in-progress inventory whose quest was deleted from the master data.

### N6. Event quest `inc_quest_clear_num` / `update_quest_clear_num` with NULL `quest_clear_num` — low, CONFIRMED (edge)
Ruby event_quest_flag_inventory.rb `inc_quest_clear_num`: `self.quest_clear_num + i` raises on nil.
Rust live_avatar_quest.rs:658-666 uses SQL `quest_clear_num = quest_clear_num + ?`, which stores NULL and does not raise. The pushed `EventClearNumUpdate` value differs too. The column defaults to 0, so this needs hand-edited data.

### N7 (note, not a difference). `allocated_treasure` cost caching
live_avatar_quest.rs:1028-1042 caches the deck cost in `quest_treasure_cost` until the next refresh or sync (live_avatar.rs:265, 285). Ruby re-reads it through `self.player.current_avatar`, a separate Avatar object whose associations are memoised until the Quest `@avatar` refresh drops its `player` association. A deck cannot change while it is in a quest, so I found no reachable difference.

## (C) Changed code covered

Rust diffs (`git diff c2403c8 rb`) read against Ruby, for the parts belonging to avatar.rb 1800-5406:
- db/avatar.rs: `quest_all_out`, `quest_clear_log`, `info_set` / `AvatarInfo` encode (join_opt nil handling, `pk` raise), and the model-cache `chara_card` / `CharaCardRow::parent` / `same_person`, as callers use them. `deck_clean_up_all`/`slot_check`/`parts_work_end`/`detach_effect` belong to avatar.rb before line 1800 (area 03) and were only skimmed.
- db/live_avatar_quest.rs: the full diff. Covered `get_quest`, `insert_quest_inv` / `insert_pending_quest_inv` (two-step save), `check_find_quest` (no-op save), `update_quest_state_opt`, `quest_start` (nil deck index), `land_clear` / `allocated_treasure`, `quest_delete` save_changes column set, `create_clear_log` count, `quest_clear_capacity`, `quest_map_clear` (save_changes guard), `send_quest`, `get_ex_quest`, `get_boss_quest`, `quest_item_effect` nil map, `deck_state_event`, `resend_quest_inventory` nil name, `get_quest_id` empty-list RNG draw.
- db/live_avatar_items.rs: `use_item` / `inventory_use`, `copy_card`, `buy` / `buy_article` nil handling, `sale_list` cache, `draw_lot` / `draw_one_lot` / `create_lot_log`, `create_deck` level loop. The ranking row save was checked only for call semantics; the rest is area 08.
- db/live_avatar_money.rs: `get_real_money_item` transaction, `real_money_item` via the model cache, EventSerial / infection serial changes, which were only skimmed.
- db/live_avatar_profound.rs (whole diff), db/profound.rs `get_friend_avatar_ids` / `current_of`.
- db/live_avatar.rs: energy and recovery nil raises, `notice_row` / `notice_reload` / `clear_body` / `profound_notice_clear`, `set_favorite_chara_id_nil`, `decks_num`, `get_all_deck_num_include_payment_log`.
- db/live_avatar_duel.rs (whole diff, small).
- db/scenario.rs (`get_lobby_chara_scenario`).
- db/achievement.rs: `achievement_check`, `clear`, `check_new_achievement`, `check_exclusion_achievement`, `check_set_loop_achievement`, `get_own_vanguard_card_id`, `get_own_card`, `get_treasures`, `get_item`, `get_slot_card`, `get_chara_card`, `get_apology_items`, `check_time_over`.
- services/data.rs: rank point snapshot, and do_login ordering of info_set / achievement_check / encode.
- New files: db/model_cache.rs (read in full; the key format `Unlight::Model:pk`, TTLs, ignore_exceptions and the set-not-guarded behaviour look consistent with Sequel 4.49's caching plugin as used), db/card_cache.rs (read in full), db/cache.rs (the memcached backend was only skimmed; it belongs to infrastructure).

Not re-read: unchanged Rust code covered in round 1 whose callers did not change.

Note: I opened one Rust file region that contained an inline `#[cfg(test)]` module (bottom of live_avatar_quest.rs, shown in the git diff). I did not use it as evidence.
