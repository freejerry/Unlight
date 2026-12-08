# Round 2 — 11 Raid server + profound models (rb 38c8a2a vs Ruby)

Ruby paths are relative to `app/server/src/`. Rust paths are relative to `server-rs/crates/unlight-server/src/`, with line numbers at rb.

## (A) Round-1 finding status

| R1 | Topic | Status | Notes |
|---|---|---|---|
| F1 | `do_logout` raises (NameError from `profound_duel_finish` for a boss someone else defeated), but Rust kept cleaning up | **FIXED** (new side issue R2-1) | `leave` (raid.rs:1114-1142) now runs `online.delete` first, then `do_logout(conn).await?`. The error skips the take of `player`, `world.take()`, `ERROR_GAME_QUIT`, the state clear and `ctx.close()`, as Ruby's `logout`/`unbind` do. unbind path: the error is logged, and `lingers` + `after` (raid.rs:1151-1163, net.rs:700) keep the duel in the shared `MultiDuel.update` list until `duel_finish_handler` takes the world, which matches Ruby's orphaned duel. Logout command: the error goes to the command rescue and the socket stays open. pushout: `Control::PushOut(ack)` makes the old connection's error abort the new login before `online.regist`/`login_cert`/`do_login` (raid.rs:1218-1224, 1307-1311). ErrorMAX: `reactor_crash`, the same as Ruby's exception leaving `EM.run` (raid.rs:1358-1363). |
| F2 | A raid listener exception inside `MultiDuel.update` | **CHANGED (partly fixed)** | The new `ticks.rs` keeps one server-wide list. `DuelTick`/`AiTick` acks `raised` when the engine **or** a raid listener (`st.err` through `run`) fails, and `ticks::spawn` then stops the walk for that tick (ticks.rs:112-120). That matches Ruby's `@@current_list.each` abort. Still different: `step()` (raid.rs:215-229) still mutes the remaining raid listeners and lets the duel engine finish the phase. Ruby's exception leaves the phase function at the raising listener (context entry stays `:active`), so later listeners and engine work in that phase do not run. LIKELY, reachable only with NULL or corrupt data or DB errors. |
| F3 | `get_friend_avatar_ids` for a friend player with no avatar | **FIXED** | profound.rs:796-811 returns `Vec<Option<i64>>`: a missing Player raises, and a player with no avatars gives `None` (`Avatar.new.id`). `get_profound_avatar_num` renders `NOT IN (.., NULL)` (1086-1094), so no rows match, as in Sequel. The `get_profound` include check uses `contains(&Some(id))`. Friend-link `CACHE.get` is now made too (no effect). |
| F4 | Treasure list and master-data caching | **FIXED** | `get_level_treasure_list` is cached 24h under `prf_level_#{lv}_treasure_list` (nil lv gives `prf_level__treasure_list`, as in Ruby). `ProfoundData::get`, `get_boss_data` (CpuCardData) and `get_boss_max_hp` (CharaCard) and the boss names in `profound_start_set_up` now go through `model_cache` (Sequel caching-plugin keys, 3600s). NULL `rank_min`/`rank_max` now raises; see Note N-a for one Ruby-version edge. |
| F5 | `get_start_boss_damage` with NULL `chara_no`/`damage` | **FIXED** | profound.rs:1856-1866 raises "no implicit conversion from nil to integer" / "nil can't be coerced". `get_now_damage` also raises for a nil damage. |
| F6 | Boss buff with no `:limit` | **STILL OPEN (UNREACHABLE)** | raid.rs:251 still runs `b.limit.ok_or_else(..)?` before `check_non_limit_buff`. Only the dead `update_boss_buff` can produce such an entry. |
| F7 | NULL integer columns | **MOSTLY FIXED** | Now raising as in Ruby: `score` (`nil_num` in update_score, check_get_reward, set_damage_log, duel_finish_handler, `send_score` through `pk`), `btl_count` (update_battle_count, profound_duel_start), `damage_count`, NULL `hp` in get_boss_max_hp, and NULL deck status in send_prf_info. Still `n()`→0 in the `send_prf_info` packet fields (`data_id`, `state`, `map_id`, `pos_idx`, `copy_type`, `profound_id`, `deck_idx`, `chara_card_dmg_*`, `damage_count`, `inv.state`; live_avatar_profound.rs:157-176). Ruby passes nil to the packet writer there, where it raises on the integer pack. LOW, edge (needs NULLs written outside the game). |
| F8 | `refresh` of a deleted row | **FIXED** | `Profound::refresh` / `ProfoundInventory::refresh` return `RowNotFound` (profound.rs:416-421, 997-1004). |
| F9 | `make_profound_hash` time zone | **FIXED** | Local time with `%z`. The hash comes from one clock read and `close_at` from a fresh read, in Ruby's order (profound.rs:451-467). |
| F10 | RNG source | **FIXED** | One `Kernel` stream (`rule::rng::kernel_below`) for `get_realty`, `q[rand(n)]`, `rand(1024)`, map/pos, `AI.chara_card_deck(0)`'s `rand(4)` and the fallback in `profound_duel_start`. Calls are in Ruby's order. The empty-list `rand(0)` float draw is replicated (profound.rs:511-514). Duels use `duel_rng(None)` (shared Kernel stream) instead of a fresh seed. |
| F11 | `get_finish_ranking_notice_str` built unconditionally | **FIXED** | The string is now formatted only under `count < FIN_VIEW_RANKING_NUM` or for the own avatar (profound.rs:1374-1380). A nil score prints as "". |

## (B) New findings

### R2-1 — After a `do_logout` that raised, Ruby has already removed the avatar's event listeners; Rust keeps sending avatar events (MEDIUM-LOW, CONFIRMED)

Ruby `controller/raid_controller.rb:672-676`, the first lines of `do_logout`, run before the code that can raise:
```ruby
if @avatar
  @avatar.remove_all_event_listener
  @avatar.remove_all_hook
end
```
`@avatar` itself stays set because the exception skips `@avatar = nil`.

Rust `services/raid.rs:1083-1106` (`do_logout`) has no counterpart. `leave` only notes it in a comment (1121: "The avatar's listeners are removed first: nothing is sent.") and does nothing. Nothing stops `Self::flush` (654-660) or `flush_av` (205-211) from turning `av.ach.events` into packets later.

Trigger: the F1 situation (player B killed the boss, player A still holds `@prf_inv`), followed by a path where A's socket stays open:
- A sends **Logout**: the command rescue swallows the NameError and the connection stays up with `@avatar` and `@duel` set.
- A logs in again elsewhere and is **pushed out**: the new login aborts and the old socket stays open.

Every later avatar event on that connection is then silent in Ruby and sent by Rust. These include `send_profound_info` (cs_give_up_profound, cs_check_vanish_profound, `profound_duel_finish` follow-ups, `send_prf_info` in duel_finish_handler), `resend_profound_inventory[_finish]` (cs_request_update_inventory), `item_use_event`, `achievement_clear` / `add_new` / `delete` / `update_achievement_info` (from `achievement_check` in duel_finish_handler and do_logout), and `update_combine_weapon_data`. DB effects are the same. Only the packets differ. The unbind path is unaffected because its socket is already closed.

### R2-2 — `MultiDuel.update` / `AI.update` timers start at the first boss duel, not at process start (LOW, CONFIRMED, timing only)

Ruby `raid.rb:39-55` creates both `EM::PeriodicTimer`s inside `EM.run` at start-up. Rust `services/raid.rs:798-804` starts `ticks::spawn_conn` through `self.ticker.call_once` on the first `cs_boss_duel_start`. This changes the phase of the 0.3s and 1s grids relative to wall-clock and to the first duel's start (Ruby's first tick for a new duel lands anywhere in 0-0.3s, and Rust's first-ever duel gets exactly 0.3s). The relative order is kept: the duel walk goes first when both are due. Not observable except in timing-sensitive comparisons. Later duels share the grid in both.

### Notes (not counted)
- **N-a** `get_level_treasure_list` with `rank_min` set and `rank_max` NULL: Rust bails "bad value for range" (profound.rs:315-316). On Ruby < 2.6 `1..nil` raises the same ArgumentError. On Ruby ≥ 2.6 it is an endless range, and `for rank in 1..nil` never ends (the process hangs while memory grows). The Ruby version is not pinned in the repo (Gemfile only), so this is unresolved. NULL `rank_min` raises on both sides.
- **N-b** `send_prf_info`'s `deck_status == i64::MIN` bail (live_avatar_profound.rs:153-156) represents a NULL deck status reaching `sc_*`'s pack. Ruby raises only when a listener is registered (`@event.send_profound_info_event` with no handler packs nothing). In the Raid server the listener is always registered, so this matches here. The DataServer caller (`data_controller.rb:142`) has no listener, but it only reaches this with a freshly created inventory (`deck_idx` 0, so no deck lookup), so the bail is unreachable there.
- **N-c** The new `get_now_damage_nil` has no `view_start_dmg` parameter. Ruby compares `damage > view_start_dmg` in the loop, but its only caller passes `param_view_start_damage` or 0, which is never nil, so there is no difference.
- **N-d** `get_profound_rank` now calls `self.sync()` first (live_avatar_profound.rs:663), which drops the cached `prf_invs` after a pending refresh. The only caller is RaidData (another area).

## (C) Changed code covered

- `services/raid.rs` full diff c2403c8..rb: Control enum (PushOut ack, DuelTick/AiTick serials), removal of the per-connection ticker in favour of `ticks::spawn_conn`, `send_score` nil handling, `chara_no.idx()/raw()` changes (index type only; same values), `boss_duel_start` `use_ap: Option` (nil → `check_energy(nil)` false → ERROR_AP_LACK, as Ruby), `duel_command` nil args, `avatar_command` (`check_use_item_false`, `text()` for the id list, nil deck index → "comparison of Integer with nil"), `leave`/`logout`/`unbind`/pushout rework, `lingers`/`after`/`exit_logouts`, DuelTick/AiTick handlers, `debug_code_arg`.
- `db/profound.rs` full diff: Treasure/TreasureList JSON cache, `ProfoundData::get` via model_cache, `get_boss_data`/`get_boss_max_hp`, `level_treasure_list_db` range, `find_by_hash` `sql_literal_check`, `refresh` (both), `make_profound_hash`/`hash_and_deadline`, `get_new_profound` RNG order and save stamps, `change_copy_type`/`member_limit` Option forms, AvatarBrief RawText name, `get_friend_avatar_ids`/`friend_links`, `get_profound_avatar_num` NULL literal, `SelfRank.score` Option, `nil_num`, update_battle_count/update_score/update_damage_count, `get_finish_ranking_notice_str`, `check_get_reward`, `set_btl_result_notice`, `get_self_rank`, ProfoundLog `set_damage`/`get_start_boss_damage`/`get_now_damage(_nil)`, `set_comment`/`get_comment` nil forms. All were checked against `profound*.rb` and `avatar.rb`.
- `db/live_avatar_profound.rs` full diff: send_prf_info deck-status bail, friend include check, playing_prf_hash CACHE.get, `profound_start_set_up` (Option use_ap, kernel `rand(4)`, boss names through the CharaCard cache with `nil.name` raise), `profound_duel_start` nil btl_count, `get_profound_tresure` border `sub_float_secs`/RawText, `get_profound_rank` sync and Option prf_id.
- New support code read as it affects this area: `ticks.rs` (all), `net.rs` `lingers`/`after`/`run_control`/`exit_logouts`/`reactor_crash`/unbind loop, `db/model_cache.rs` (lookup semantics and keys), `rule/rng.rs` (`kernel_below`, `kernel_float`, `duel_rng`), `db/live_avatar_quest.rs::get_realty`, `services/raid_chat.rs` caller of `get_now_damage_nil` (to rule out N-c).
- Not re-read: unchanged raid listener bodies and profound methods already covered in Round 1.

Counts: Round-1 findings 11, of which FIXED 8 (F1, F3, F4, F5, F8, F9, F10, F11), mostly fixed 1 (F7), changed/partly fixed 1 (F2), still open 1 (F6, unreachable). New: 2 (medium-low 1, low 1), plus 4 notes.
