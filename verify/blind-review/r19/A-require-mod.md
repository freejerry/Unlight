# r19-A: "raise when a save/destroy misses its row" (diff 52236e9..rb) vs Sequel 4.49

## 1. Sequel semantics (verified on the real gem + sqlite3)

- `Sequel::Model#set_dataset`: `@require_modification = Sequel::Model.require_modification.nil? ? ds.provides_accurate_rows_matched? : ...` (model/base.rb:886). `Dataset#provides_accurate_rows_matched?` is `true` (dataset/features.rb:19); the SQLite adapter does not override it. Same in 4.0.0. So it is **on** for every Unlight model.
- `grep -rn require_modification app/server`: no hits. Unlight never changes it (and `instance_filters` is not used).
- Experiment (`r19/exp.rb`, GEM_HOME=scratchpad/gemhome, Sequel 4.49.0, sqlite3 1.3.13). Output:
  - `Item.require_modification` => true
  - `DB[:items].where(id).update(a: <same value>)` => 1 (SQLite `changes()` counts matched rows; also checked with the sqlite3 CLI: 1 for an unchanged UPDATE, 0 for a missing id)
  - assigning an equal value leaves `changed_columns` empty; `save_changes` then runs no UPDATE and returns nil (no raise)
  - `save` of a vanished row raises NoExistingObject (all columns are written)
  - `save_changes` / `update(hash)` with a real change on a vanished row raise
  - `update(same values)` on a vanished row: no raise (no UPDATE)
  - `destroy` / `delete` of a vanished row raise "Attempt to delete object ... (Rows Deleted: 0, SQL: ...)"
  - `refresh` of a vanished row raises "Record not found"
  - `Model.where(...).update` / `.delete` return 0 and do not raise
  - a raise inside `DB.transaction` rolls back the earlier writes in that block
  - `modified!` with no changed columns: `save_changes` runs no UPDATE
- Unlight-specific point: nearly every model has `before_save { self.updated_at = Time.now.utc }`. Once `save_changes` gets past `modified?`, `updated_at` becomes a changed column, so the UPDATE always runs. That matters for `modified!`-only paths, such as CharaCardSlotInventory, whose Rust `Slot::save` always includes `updated_at`, which is correct.
- The caching plugin's `before_update` runs `cache_delete` **before** the UPDATE (so before the raise). Rust sites that call `model_cache::delete` before the UPDATE match this.
- Sequel clears `changed_columns` **before** the `_update` that raises (base.rb:2246).

## 2. Per-site verdicts (63 call sites + 3 helpers in db/mod.rs)

All "Ruby" references are to app/server/src/model unless noted. C = CORRECT.

| # | Rust site | Ruby statement mirrored | Verdict / notes |
|---|---|---|---|
| 1 | achievement.rs:817 unsaved_avatar_achievement_check | achievement_inventory.rb:120 `progress_inheriting` save_changes | C. Row just inserted. Guarded by `cur != p`. |
| 2 | achievement.rs:963 `save_inv` (callers 976,1004,1051,1068,1074,1097,1144,1840) | achievement_inventory.rb restart:63 / finish:72 / failed:77 / finish_delete:86 / check_time_over?:109 / progress_inheriting:120, plus avatar.rb `inv.progress=..; save_changes` | C. Every caller pushes only changed columns, and an empty set does nothing. |
| 3 | achievement.rs:1205 clear_code | clear_code.rb:70 `cc.state=USED; cc.save_changes` | C. Cache delete happens before the UPDATE, as in Ruby. |
| 4 | achievement.rs:2085 notice save | avatar_notice.rb:~79 `an.save_changes` | C (guarded by old != new) |
| 5 | achievement.rs:2332 set_gems | avatar.rb set_gems `gems += i; save_changes` | C (guarded) |
| 6 | achievement.rs:2882 apology clear | avatar_apology.rb:65 `all_clear_body` (refresh; body=""; save_changes) | C. The refresh raise is now modelled ("Record not found"), and the write is guarded by body != "". |
| 7 | avatar.rs:393 `touch` helper: callers 460/463 deck_reset, 585 quest_all_out deck, 1016 quest_find? | chara_card_deck.rb:490 deck_reset (ccs/ci save_changes); avatar.rb:3466 `c.status=CDS_NONE; save_changes`; avatar_quest_inventory.rb:120 quest_find? | C. deck_reset always changes chara_card_deck_id; the others are guarded by status. |
| 8 | avatar.rs:571 quest_all_out clear_all | avatar_quest_inventory.rb:57 clear_all (avatar_id → 0 always changes) | C. **Timing note (low):** Ruby logs `QUEST_INV: [clear_all]` *before* save_changes; Rust logs after the UPDATE. On a raise, Ruby has the log line and Rust does not. |
| 9 | avatar.rs:668 part_work_end vanish | part_inventory.rb:111 vanish_part save_changes | C |
| 10 | avatar.rs:702 detach_effect | avatar_part.rb:176-225 `@avatar.<col> += ..; @avatar.save_changes` | C (guarded). Edge: Ruby skips everything when `@avatar` (PartInventory#avatar) is nil, while Rust updates `self.id()`. This is only reachable if the avatar row disappears; it would raise in both. |
| 11 | avatar.rs:814 all_equiped_parts_check | avatar.rb:888 setters + save_changes | C. Rust writes all 5 columns when any changed. That affects the SQL columns, not the raise. |
| 12 | avatar.rs:852 next_recovery_time | avatar.rb:1705 `last_recovery_at = t; save_changes` | C |
| 13 | combine.rs:512 `Slot::save` | chara_card_slot_inventory.rb save_changes with `modified!` + before_save | C. With `modified!` only, Ruby still UPDATEs (before_save sets updated_at); Rust does too. |
| 14 | duel_load.rs:594 complete_destroy card DELETE | chara_card_deck.rb:137 `c.destroy` | C |
| 15 | duel_load.rs:611 complete_destroy deck DELETE (+ refresh before it and inside the transaction) | chara_card_deck.rb:140-141 `refresh; self.destroy` (before_destroy has refresh) | C. Rust ignores before_destroy's card moves, which are empty unless a card is added concurrently. |
| 16 | live_avatar.rs:325 `LiveAvatar::save` (≈35 callers) | Avatar instance save_changes; Ruby has no `Avatar.filter(..).update` anywhere | C in general. See finding F3 for unguarded callers (heal_ap_force, get_gems, ap/friend/part_max_up, set_sale_limit) where Ruby writes nothing when v == 0. |
| 17 | live_avatar.rs:402 update_deck_name | avatar.rb:1138 `decks[index].name=..; save_changes` | C (guarded) |
| 18 | live_avatar.rs:705 notice_save | AvatarNotice save_changes | C (guarded) |
| 19 | live_avatar.rs:838 destroy_deck card UPDATE (exec_one) | chara_card_deck.rb:55 before_destroy `c.chara_card_deck_id = binder; c.save_changes` | C. The transaction scope matches `destroy`. |
| 20 | live_avatar.rs:845 destroy_deck DELETE (refresh before) | avatar.rb:1320 `chara_card_decks[index].destroy` | C |
| 21 | live_avatar.rs:1003 update_chara_card_deck | avatar.rb:1352-1355 `a.chara_card_deck=..; a.position=..; save_changes` | C (guarded by "either changed") |
| 22 | live_avatar.rs:1094 update_slot_card_deck ok path | avatar.rb:1384-1387 | C (changed columns only) |
| 23 | live_avatar.rs:1097 update_slot_card_deck fail path | avatar.rb:1389-1390 | C (guarded) |
| 24 | live_avatar_duel.rs:124 set_duel_deck_exp | chara_card_deck.rb:516 set_deck_exp / :526 check_deck_level_up | C (guarded) |
| 25 | live_avatar_items.rs:210 use_coin | card_inventory.rb:53 delete_from_deck | C (deck id → 0 always changes) |
| 26 | live_avatar_items.rs:413 item use | item_inventory.rb:60-68 | C (NOT_USE → USING/USED) |
| 27 | live_avatar_items.rs:485 item revert | item_inventory.rb:70-72 | C |
| 28 | live_avatar_items.rs:679 rental deck inventories | avatar.rb:1288-1307 `h[:inv].save_changes` | C (moved into a new deck: always changed) |
| 29 | live_avatar_items.rs:763 `TotalRow::save` | total_ranking.rb:121/126 `r.save` (full save) | C (always UPDATE; cache delete before) |
| 30 | live_avatar_items.rs:1113 exchange | avatar.rb:462 delete_from_deck | C |
| 31 | live_avatar_money.rs:234 EventSerial::check | event_serial.rb:87-88 | C |
| 32 | live_avatar_money.rs:491 payment item_got | payment_log.rb:60 item_got (inside `PaymentLog.db.transaction`) | C. Rust runs it inside transaction_begin as well. |
| 33 | live_avatar_parts.rs:157 parts save_changes | part_inventory.rb:71/81/114 | C (see F6 on dirty reset) |
| 34 | live_avatar_quest.rs:176 `QuestInv::save` (callers 936 quest_find?, 964 update_quest_state, 1059 land_clear, 1471 xmas `ai.save`, 1496 send_avatar, 1707 restart_quest) | avatar_quest_inventory.rb / avatar.rb:3020, :3216, :4816 | C, except the land_clear edge (F2) |
| 35 | live_avatar_quest.rs:692 event quest_map_clear | event_quest_flag_inventory.rb:76 | C (only changed columns; last matching row = Ruby's `ret = eqfi` loop) |
| 36 | live_avatar_quest.rs:721 inc_quest_clear_num (event) | event_quest_flag_inventory.rb:55 | C (i == 0 → no UPDATE, as in Ruby) |
| 37 | live_avatar_quest.rs:753 set_deck_status (callers 993 quest start, 1036 next_land, 1165 quest finish, profound 145) | avatar.rb:3130, 3170, 3289, 1876 | C. next_land's `status = CDS_QUEST` on a QUEST deck now correctly writes nothing. |
| 38 | live_avatar_quest.rs:858 pending quest `i.save` after set_find_time's insert | avatar.rb:2851-2856, :2891-2896 | C |
| 39 | live_avatar_quest.rs:1662 quest_time_go | avatar_quest_inventory.rb:130 shorten_find_time | C, except min == 0 (F2) |
| 40 | match_log.rs:201 `MatchLog::save` (callers warn_same_ip 210, start_match 247, set_finish 302, abort_match 312) | match_log.rb:157-239 save_changes | C in the normal case. See F4 (compares with the DB, not the object) and F1 (refresh does not raise). |
| 41 | player.rs:234 save_ints (auth_on/off, pass_failed, same_ip_check, lock, ...) | player.rb:275-327 | C (set_rb_and_save is guarded) |
| 42 | player.rs:322 prf_owner `ret.save` | player.rb:148 | C |
| 43 | player.rs:372 reregist | player.rb:108-113 | C (changed columns only) |
| 44 | player.rs:563 login comeback | player.rb:325 comeback save_changes | C (constants off: unreachable) |
| 45 | player.rs:620 login auth_off | player.rb login + auth_off | C |
| 46 | player.rs:692 logout | player.rb:225-242 | C for the save. The preceding `refresh` does not raise (F1). |
| 47 | profound.rs:429 `Profound::set` (battle, finish, vanish_profound, set_losstime, set_defeat_avatar_id, change_copy_type, change_set_defeat_reward) | profound.rb:169-343 | C (all guarded or always-changing) |
| 48 | profound.rs:1029 ProfoundInventory save_changes | profound_inventory.rb save_changes sites | C (see F6) |
| 49 | ranking_update.rs:81 `WeeklyRow::save` | weekly_duel_ranking.rb:149/167/191 `w.save` | C (full save) |
| 50 | ranking_update.rs:381 estimation | estimation_ranking.rb:231 `e.save_changes` | C (only changed columns, float user_num) |
| 51 | regist.rs:158 invite (unsaved avatar path) | Player invite_succeed: invite log save_changes | C |
| 52 | regist.rs:183 invite | same | C |
| 53 | social.rs:482 confirm_friend_link | friend_link.rb:200 change_type | C (guarded) |
| 54 | social.rs:499 delete_friend_link | friend_link.rb:189 `li.destroy` | C |
| 55 | scripts.rs:53 extend (sale/parts) | script/extend_*.rb `pi.save_changes` | C (guarded) |
| 56 | scripts.rs:145 CPU player `ret.save` | player.rb:131 | C |
| 57 | scripts.rs:182 delete_all_cpu_data card move | chara_card_deck.rb:55 before_destroy | C |
| 58 | scripts.rs:191 delete_all_cpu_data DELETE | script/delete_all_cpu_data.rb `d.destroy` | C. Ruby's before_destroy `refresh` is not modelled; the same condition raises at the DELETE, only the message differs. |
| 59 | scripts.rs:519 bp reset avatars | script/bp_ranking_reward.rb:102-104 | C (`point != 1500` filter → always changes) |
| 60 | scripts.rs:532 bp reset total ranking | bp_ranking_reward.rb:112-114 | C |
| 61 | services/lobby.rs:334 login_bonus_set | player.rb:250-266 refresh + update_login_at | C. lobby.rs:435/444 (set_result_image) are `ItemInventory.filter(..).update` dataset ops and correctly have no check. |
| 62 | services/matching.rs:484 server_channel boot | channel.rb:101 boot | C (only changed columns, none → no write) |
| 63 | services/matching.rs:527 save_channel (check_boot boot(false)/shut_down, update_count, exit shut_down) | channel.rb:101-110, :224 | C (compares the in-memory "was", as Ruby's object does) |

Helpers `require_one`, `require_one_sqlx` and `exec_one` (db/mod.rs): `n != 1` matches Sequel. The message omits Sequel's trailing `, SQL: ...` part (and the update message in Sequel has no "Rows Updated" count; Rust adds `(Rows Updated: n)`). This difference is in log text only.

Totals: **63 sites: 63 CORRECT in normal operation. 0 WRONG-ADDED of the "dataset op got a check" kind** (every Rust UPDATE/DELETE-by-id statement mirrors an instance save/destroy, and the only dataset UPDATEs, lobby.rs:435/444, correctly have no check). **3 edge-case WRONG-ADDED**, where Rust writes although Ruby's save_changes would write nothing (F2, F3). **MISSING:** 4 refresh sites that don't raise (F1), plus 2 small sweep items (F5).

Sweep for missed sites: every `UPDATE`/`DELETE FROM` in server-rs/crates/unlight-server/src (71 statements incl. cache and tests) was checked. Every one keyed by `id` now goes through require_one/exec_one. No unchecked instance-save counterpart remains. Ruby full `save` sites on existing rows (weekly duel ranking, total ranking, xmas `ai.save`, prf/CPU player `ret.save`, pending quest `i.save`) are ported as unconditional UPDATEs, which is correct. Weekly quest ranking and total chara vote ranking updates are not ported to Rust at all (only read in db/ranking.rs). That falls outside this check.

## 3. Findings

F1 (low, CONFIRMED code difference, reachable only if a row is deleted underneath): refresh helpers that do not raise. Sequel `refresh` raises NoExistingObject.
- db/player.rs:175 `Player::refresh`: `if let Some(p) = find {..}` keeps the stale object. It is used by `logout` (player.rb:227 `refresh`) and services/data.rs:254. Ruby raises. Rust continues with stale state: it either returns false, or raises later at the UPDATE with a different message.
- db/match_log.rs:78 `MatchLog::refresh`: same pattern. It is used by `set_finish` (match_log.rb:182 `self.refresh`). When state != MATCH_START and get_bp is nil, Rust has no columns and finishes silently where Ruby raises.
- db/achievement.rs:1025 `reload_inv` (`ai.refresh`, avatar.rb:4043/4259): ignores a vanished row.
- db/live_avatar.rs:691 `notice_reload`: raises, but with "undefined method `split'" instead of "Record not found". The message differs only.
- db/player.rs:388/402 `auth_off_all` / `logout_all`: Ruby loads all rows (`.all{}` runs the block after loading), then saves each. A row deleted in between raises in Ruby and aborts the loop. Rust re-finds each by id and skips it silently (`if let Some`).

F2 (low, WRONG-ADDED edge, data-dependent): Rust writes an unchanged value, where Ruby's save_changes runs no UPDATE (updated_at stays, and there is no raise on a vanished row).
- live_avatar_quest.rs:1052-1059 land_clear: `1i64.checked_shl(land_no as u32).unwrap_or(0)`. A negative land_no gives bit 0, so Rust saves unchanged progress. Ruby `1<<-n` = 0 → `progress |= 0` unchanged → no UPDATE. next_no comes from the client but is road-checked first, so this is likely unreachable.
- live_avatar_quest.rs:1661 quest_time_go with min == 0: Ruby's `find_at - 0` is an equal Time → no change → no UPDATE. Rust always UPDATEs.

F3 (low, WRONG-ADDED edge, item-data dependent): LiveAvatar::save callers in live_avatar_items.rs:524-591 (heal_ap_force, ap_max_up, friend_max_up, part_max_up, get_gems) save unconditionally. Ruby (avatar.rb:3501-3528, set_gems, recovery_energy_force) runs `x += v; save_changes`, which writes nothing when v == 0 and the column is non-nil. Only an item effect value of 0 triggers this: Rust then bumps updated_at, and would raise on a vanished avatar.

F4 (low, LIKELY): match_log.rs:174 `MatchLog::save` decides "changed" by comparing with the current DB row (`SELECT CAST(col AS TEXT)`), not with the Ruby object's in-memory values. The Ruby object can come from memcache via `get_cache`. With a vanished row, `cur` is None, so every non-nil value counts as changed and raises. Ruby compares with its object and may write nothing. The written column set can also differ when the DB and the cached object diverge.

F5 (low, sweep):
- duel_load.rs:~695 initialize_cpu_decks: Ruby does `CharaCardDeck.create(..)` then `ret.save` (chara_card_deck.rb:271-272), which is a full UPDATE with its own require_modification check (plus `_save_refresh` after the insert, which raises if the row is gone). Rust only INSERTs and has no UPDATE. updated_at is written once instead of twice, and the raise path is race-only.
- scripts.rs:191: the before_destroy `refresh` is missing. The same condition raises at the DELETE, with a different message.

F6 (low, LIKELY unreachable): Sequel clears `changed_columns` **before** the UPDATE that raises. Rust helpers reset their dirty baseline only after a successful UPDATE: live_avatar_parts.rs:158 `self.orig = cur`, combine.rs:513-515 `orig/modified/card_id_changed`, profound.rs:1030 `self.saved = now`. If a cached object survives the raise and is saved again, Rust retries the old columns while Ruby writes nothing (or only newer changes).

F7 (low, log/timing): avatar.rs:571-577 logs after the UPDATE, Ruby before the save (see row 8). Elsewhere, events and cache deletes are ordered relative to the raise as in Ruby: cache_delete before the UPDATE; `@event` pushes before the save where Ruby pushes before, e.g. inc_ap_max, quest_skip; after it where Ruby pushes after, e.g. event quest flag.

## 4. Coverage
63/63 new call sites reviewed against the Ruby statement, plus the 3 helpers and every caller of the 9 save helpers (save_inv, touch, LiveAvatar::save, QuestInv::save, MatchLog::save, Player::save_ints, Profound::set, ProfoundInventory::save_changes, parts save_changes). Every Rust UPDATE/DELETE statement was swept (71).
