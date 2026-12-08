# Round 2 / Area 03: Lobby controller, LobbyServer, Player, Avatar (lines 1-1800)

Ruby: `app/server/src/controller/lobby_controller.rb`, `src/protocol/lobbyserver.rb`, `src/model/player.rb`, `src/model/avatar.rb:1-1800`. Supporting Ruby that I reread: `chara_card_deck.rb`, `friend_link.rb`, `part_inventory.rb`, `avatar_part.rb`, `chara_card.rb`, `chara_card_requirement.rb`, `protocol/ulserver.rb`, `protocol/command/command.rb`, `lobbycommand.rb`.
Rust at `rb` (38c8a2a): `services/lobby.rs` (+ `lobby_login_bonus.in`), `db/player.rs`, `db/regist.rs`, `db/social.rs`, `db/avatar.rs`, `db/live_avatar.rs`, `db/live_avatar_parts.rs`, `db/live_avatar_items.rs` (create_deck), `db/combine.rs` (combine entry), `db/duel_load.rs` (cpu player), `db/achievement.rs` (other_duel_cnt_check), `db/cache.rs`, `db/mod.rs` (`sql_literal_check`, `raw`), `unlight-protocol/src/rawstr.rs`, `time.rs` (`local_to_utc`), `rule/rng.rs` (`kernel_below`).

I followed the blindness rules: I did not read tests, fixtures, tools/compare, tools/legacy, READMEs or commit messages, and I ignored Rust comments that claim parity.

---

## (A) Status of the round-1 findings

| # | Round-1 finding | Status | Notes |
|---|---|---|---|
| F1 | Login bonus table had a 149th entry; thread_rng | **FIXED** | The table is now `[[i64;4];148]` and the extra `[3,0,2,1]` line is gone. Draws use `rule::rng::kernel_below(148)`, the same `limited_rand` path as `Array#sample` on the default generator. The `UNLIGHT_LOGIN_BONUS_INDEX` override is still there (see F14). |
| F2 | `deck_clean_up` skipped the slot check | **FIXED**, with a residual | `avatar.rs:440` now runs `slot_check` on every slot with no break. The weapon, event and equip branches, ruby-negative indexing, the mixed-nil card_position sort raise and the equip raise all match `chara_card_deck.rb:324-390`. The residual is new finding N3 (the chara-dup check skips missing CharaCards). |
| F3 | `invite_succeed` skipped an inviter with no avatar | **FIXED** (main path) / **residual** | For `counter < INVITE_MAX`, Rust now inserts the orphan `item_inventories` rows and raises "Record not found", like Ruby. The `counter >= INVITE_MAX` branch still differs (new finding N4). |
| F4 | Friend list dropped when a listed player has no avatar | **FIXED** | `social.rs`: `av.map_or(0, ...)`. |
| F5 | `combine` re-queried the binder slot list | **FIXED** | `combine.rs:1293-1312` uses the cached `decks[0].slots` and updates the cache after `refresh_inventory` and `delete_from_deck`. |
| F6 | `delete_deck` used fresh cards instead of the cached `card_inventories` | **FIXED** | `live_avatar.rs:398-410` passes `deck_cards(index)` (cached) to `destroy_deck`. `update_chara_card_deck` now pushes the moved card into the target deck's cached list (Sequel reciprocal). |
| F7 | `combine` used an empty restriction for an event or equip base | **FIXED** | `Slot::restriction` reads `card.restriction` for every kind (`combine.rs:246`). |
| F8 | `equip_part` image parsing and nil duration | **FIXED** | `ruby_split` keeps leading and middle empty segments, a nil image raises, and a nil duration raises in `equip` and in `regist.rs:62`. |
| F9 | `get_cpu_player` took the first CPU player and never created one | **FIXED** | `duel_load.rs:372-395`: memcached `cpu_player`, `kernel_below(ai.len())`, and on an empty list a `Player` insert followed by the `charactor_id` raise. (Ruby's `Player.create` validation and Rust's unique-index failure give the same result.) |
| F10 | `chara_card_check` / `same_person?` handled missing data differently | **FIXED** in `live_avatar.rs:911-928` | The inline copy in `deck_clean_up_all` still differs (N3). |
| F11 | Player saves always bumped `updated_at` | **FIXED** | `set_rb_and_save`, `update_played_tutorial`, `reregist`, `login` and `logout` now write only changed columns and skip a no-op save. `update_slot_card_deck` also writes only changed columns. |
| F12 | `logout` with nil `login_at` / `created_at` | **FIXED** | It now raises before saving, and also raises on a nil `total_time`. |
| F13 | Missing or different log lines | **PARTLY FIXED** | Fixed: the slot-inventory entry log, `use_item_id`, `cs_profound_notice_clear` and `*** deck max check`. Still open: the final `do_login` log lacks `ap:`/next-recovery, and that call has a side effect (N2). Also, entry logs written before `if @avatar` are missing without an avatar, and the `[cs_draw_card] TYPE:` log is missing (N8). |
| F14 | Test-fixture behaviour compiled into product code | **STILL OPEN (expanded)** | `UNLIGHT_LOGIN_BONUS_INDEX`, `combine_fixture_random` (now with process-global `DEDICATED_CRAFT_ROLLS` / `SYNTHESIS_SEED_LEFT` state) and `halls_fixture_random` remain. A new `UNLIGHT_COMBINE_SRAND` re-seeds the Kernel RNG at every combine (`combine.rs:1360`). |
| F15 | `Avatar.regist` didn't apply starting-part effects | **FIXED** | `live_avatar_parts::attach_registered_part` runs before the part insert. |
| F16 | `create_deck` level loop and `decks_num` refresh | **PARTLY FIXED** | Running past the table now raises before the insert. Still open: `decks_num()` refreshes the avatar (it drops the notice, deck and achievement caches) where Ruby uses the cached `chara_card_decks.size`. |
| F17 | `do_login` cut-off time zone | **FIXED** | `time::local_to_utc(2012,12,20,15,0)`. `event_start_item_send` is now also ported, with `local_to_utc(2006,9,14,13,15)`. |
| F18 | Records 822-825 (`other_duel_cnt_check`) not ported | **FIXED** | `achievement.rs:1631`: same query, distinct other ids, progress saved. |

---

## (B) New findings

### N1 (medium, CONFIRMED). The Lobby nil-last-field allow-list misses commands whose Ruby handler runs on a nil field
- Ruby (`protocol/command/command.rb:65-90`): `x = data[pos,4].unpack('N')[0]` is nil when the body ends at, or a few bytes into, the last int/char field. The handler then runs with `nil`, and exceptions are only logged (`ulserver.rb:91-95`).
- Rust `services/lobby.rs:470-495`:
  ```rust
  if last_nil && !matches!(req, Request::Negotiation{..} | Request::CsUpdateCardInventoryInfo{..} | ... | Request::CsBlockApply{..}) {
      return Err(unlight_protocol::DecodeError::Truncated("nil field").into());
  }
  ```
  Every command not listed is rejected before its handler, entry log or side effects. I checked each excluded command that has a nil-able last field against Ruby. These do something observable in Ruby:
  1. **`cs_real_money_item_result_check(nil)`** (`lobby_controller.rb:225`): `id` is unused, so Ruby runs `@avatar.get_real_money_item()` in full: it converts the PAYED PaymentLogs into items and sends the item events. Rust does nothing.
  2. **`cs_friend_confirm(nil)`** (`:263`): `confirm_friend_link(nil)` → `change_link_type(me, nil)` → `check_already_exist?` with `IS NULL`. Usually there is no link, and Ruby sends `sc_error_no(ERROR_FRIEND_CONFIRM)`. Rust sends nothing.
  3. **`cs_update_slot_card_inventory_info(kind,inv,index,dpos,nil)`** (`:57`; `card_position` is a `:char`): Ruby logs, sets the memcached flag, and calls `update_slot_card_deck(..., nil)`. On success it writes `card_position = NULL` (the column is nullable) and sends `sc_update_slot_card_inventory_info_finish`. Rust: nothing (the signature `card_position: i64` cannot even express nil).
  4. **`cs_change_result_image(id, nil)`** (`:432`): Ruby `set_result_image(id, nil)` runs `ItemInventory...update(:state=>ITEM_STATE_NOT_USE)` (resetting the result image in use) and then raises on `nil > 0`. Rust leaves the DB unchanged.
  5. Log-only: `cs_draw_lot(nil)` logs `[cs_draw_card] TYPE:` before raising.
  The others (`cs_delete_deck`, `cs_update_current_deck_index`, `cs_request_exchangeable_info`, `cs_avatar_use_item`, `cs_request_shop_info`, `cs_part_drop`, `cs_lobby_chara_select_panel`) have the same observable result, apart from logs and an avatar refresh.
- Trigger: a client sends a command body truncated in its last field. Only a modified client does this.

### N2 (low, CONFIRMED). `do_login` drops the final `get_next_recovery_time(false)`, which can save
- Ruby `lobby_controller.rb:916`: `SERVER_LOG.info("... ap:#{@avatar.energy}, #{@avatar.get_next_recovery_time(false)}")`. `get_next_recovery_time` (`avatar.rb:1699-1711`) resets `last_recovery_at = now` and calls `save_changes` when `last_recovery_at > now` and energy is not at max.
- Rust `lobby.rs:385-387`: `av.update_check(false)` and then a log line with only the name. There is no call to `get_next_recovery_time`.
- Scenario: a stored `last_recovery_at` in the future (clock step-back, a hand-edited row). `energy_recovery_check` in `update_check` does not repair it (a negative `divmod` quotient), so Ruby repairs and saves it at every Lobby login and Rust never does. The later remaining-time values then differ.

### N3 (low, CONFIRMED, data-dependent). `deck_clean_up_all` skips missing CharaCards in the dup check, where Ruby raises
- Ruby `avatar.rb:1426-1432` → `chara_card_deck.rb:309-320`: for every `cci`, `c = CharaCard[cci.chara_card_id]`, then for each other `ci`, `cic.same_person?(c)`. A nil `cic` raises (`same_person?` on nil), and a nil `c` raises (`nil.charactor_id`). The exception aborts the Data-server `do_login` after `@avatar` is set.
- Rust `db/avatar.rs:421-433`:
  ```rust
  let Some(c) = chara_card_opt(pool, cci.chara_card_id).await? else { continue };
  ...
  if let Some(cic) = chara_card_opt(pool, ci.chara_card_id).await? { if cic.same_person(..)? { ok = false; } }
  ```
- Scenario: a non-binder deck with two or more cards, one of which points at a deleted or absent `chara_cards` id. Ruby's Data login raises, so no `sc_avatar_info` or achievement info is sent. Rust carries on and may reset the deck. (`live_avatar::chara_card_check` was fixed. This inline copy was not.)

### N4 (low, LIKELY). `invite_succeed`: an inviter with no avatar when `counter >= INVITE_MAX`
- Ruby `player.rb:526-548`: `pl.current_avatar` is an unsaved `Avatar.new`, which is truthy. Past the present branch, Ruby always runs `item_counter += 1; i.invited = true; i.save_changes; pl.current_avatar.achievement_check(INVITE_RECORD_IDS)`. On the unsaved avatar, `check_new_achievement` creates `AchievementInventory` rows with `avatar_id = NULL` and then `refresh` raises (no existing object), which aborts `Avatar.regist`.
- Rust `regist.rs:129-155`: in that case it does `continue`. The log is not marked invited, there is no raise, and the counter is not incremented.
- Scenario: a new player name invited by four or more players (`INVITE_MAX = 3`), where an inviter beyond the third has a player row but no avatar.

### N5 (low, CONFIRMED). `cs_check_avatar_name` compares the rawstr-encoded name, not the raw bytes
- Ruby `Avatar.name_check` (`avatar.rb:325`) runs the uniqueness validation with the socket's byte string, so it matches the stored bytes.
- Rust `lobby.rs:394-398`: `sqlx::query_as("SELECT COUNT(*) FROM avatars WHERE name = ?").bind(name)`, where `name = text(&bytes)` is `rawstr::encode`. Invalid UTF-8 bytes, and valid characters in U+10FF00..U+10FFFF, are mapped to U+10FFxx and never equal the stored bytes. `regist.rs` correctly uses `CAST(? AS TEXT)` with `db::raw(name)`.
- Scenario: an existing avatar whose name holds such bytes. Checking the same name returns `NAME_INPUT_SUCCESS` in Rust and `NAME_ALREADY_USED` in Ruby. Creating the avatar is still refused.

### N6 (low, LIKELY). The friend-apply capacity snapshot is wrong in a session where the avatar was created
- Ruby: `create_friend_link` reads `self.current_avatar.friend_max`, which is memoized on `@player`. In a normal login, `login_bonus_set`'s `refresh` clears `@player`'s associations, so `current_avatar` is a separate object loaded at the first apply. Rust's `friend_apply_capacity` models that snapshot. After `cs_create_avatar`, however, `@player.refresh; @avatar = @player.avatars[0]` loads the association, and a later `current_avatar` returns that same object, the live `@avatar`. A `friend_max_up` item then changes the value used by the next apply.
- Rust `lobby.rs:563-572`: it caches `friend_capacity` (read from the DB) at the first apply for the whole connection.
- Scenario: in the session where the avatar was created: apply (capacity 10 cached) → use a friend-max item (11) → with 10 links, apply again. Ruby allows it and Rust returns `ERROR_FRIEND_OWN_MAX`.

### N7 (low, UNREACHABLE). `Player` nil `state`/`penalty` modelled as a kept boolean
- Rust `player.rs:65-133` (`Rb`) keeps `true`/`false` in memory after `nil | x` / `nil & x`. In Ruby, the app's `TrueClass#to_i`/`FalseClass#to_i` (`command.rb:186-200`) make Sequel's `Integer(true)` typecast succeed, so the object holds `1`/`0`, not a boolean. Later `auth?`/`login?` on the same object would then differ (`1 & 2 == 0` versus `Bool(true)` → set).
- This is unreachable: the columns default to 0, and with a NULL column `auth?`/`penalty?` are true, so the auth server rejects the player before any `auth_on`/`pass_failed`.

### N8 (low, CONFIRMED). More log-only differences
- Without `@avatar`, Ruby still writes the entry logs of `cs_copy_card`, `cs_request_combine`, `cs_change_favorite_chara_id`, `cs_change_result_image`, `cs_get_notice_selectable_item`, `cs_request_achievement_info`, `cs_lobby_chara_*` and `cs_draw_lot`. Rust's no-avatar branch (`lobby.rs:~700`) logs only `cs_infection_collabo_serial_code`.
- `[cs_draw_card] TYPE:#{kind}` (`lobby_controller.rb:292`) is never logged by Rust.

### N9 (low, LIKELY). `get_prf_owner_player` caches the id instead of the marshalled Player
- Ruby `player.rb:138-152` stores the Player object (TTL 0) and returns that stale snapshot. Rust `player.rs:259-293` stores the id and re-reads the row, so it returns fresh values, and falls back to the name lookup if the row is gone. The only callers read `id` / `current_avatar`, so the effect is limited to stale-versus-fresh column values.

---

## (C) Changed code covered

- `services/lobby.rs`: the full diff (898 lines). Covered: the memcached update flags and serial-error counters (`cache.rs`: same keys, TTLs, nil→false, the "an exception leaves the flag set" behaviour), `PushOut` with ack (matches Ruby's synchronous `pushout`), `unbind` without a player (no `delete_connection`, as in Ruby), `do_login` (event flags, `event_start_item_send`, the bonus RNG, the two clock reads in `update_login_at`), `name_check`, the nil-field handling of each allow-listed command (friend apply, block and delete with a nil id → `IS NULL` links then a pack raise; favorite chara nil; profound notice nil; buy amount nil; achievement special check nil; card inventory position nil, where Ruby's `:null=>false` typecast raises before any write, so the result is the same), `create_avatar` (events_off on a `rookie_present` raise, `encode_lobby()?`), `use_item` log, `draw_lot` nil ids, and `card_exists` via model_cache.
- `db/player.rs`: the full diff (Rb model, set_rb_and_save, regist salt bytes, reregist changed columns and validation, prf_owner cache, login and logout changed-column saves, the comeback branch's model_cache lookups, which are dead because COMEBACK_EVENT is false).
- `db/regist.rs`: the full diff (insert_equipped_part with attach, invite raw text, invite_succeed, regist via model_cache, nullable server_type).
- `db/social.rs`: the full diff (`IS ?` server_type, nil other id, friend_capacity, get_link cache read without set (matches the Ruby `unless`-newline bug), delete_link_cache rules for create, delete, block and change_type, friend_list limit/offset raises, OtherAvatar nullables).
- `db/avatar.rs`: `deck_clean_up_all` + `slot_check`, `deck_cards`, CharaCardRow `parent`/`same_person`/`unlight_charactor_id` order, `part_work_end`/`detach_effect`/`parts_work_end_each` (checked against `check_time_over_part`, `get_equiped_parts_list` and `all_equiped_parts_check`; the reciprocal `pi.avatar` is `@avatar`, so in-place mutation and refresh are right), and `next_recovery_time` (`energy == energy_max`). `quest_clear_log` and the AvatarInfo nil fields were only skimmed; they belong to other areas.
- `db/live_avatar.rs`: the full diff (refresh/sync, push_vals listeners, current_deck_row, recovery_interval nil, energy events, update_check with events_off, delete_deck/destroy_deck, chara_card_check, update_chara_card_deck reciprocal push, update_slot_card_deck changed-column saves and reciprocal push, slot_cards, slot_check, profound_notice_clear nil, set_favorite_chara_id_nil).
- `db/live_avatar_parts.rs` (load_part, positions, equip/unequip, part_effect index, attach_registered_part), `live_avatar_items::create_deck`, `combine.rs` combine entry and cache handling, `duel_load::cpu_player_id`, and `achievement.rs` `other_duel_cnt_check`.
- Not re-read (unchanged since round 1 or outside this area): the list_str helpers in `avatar.rs` beyond the `join_opt` changes, and the combine internals (area 06).

Counts: round-1 findings 18. 12 are FIXED (F1, F4-F9, F11, F12, F15, F17, F18). 5 are fixed with a residual or only partly fixed (F2 and F10 leave N3, F3 leaves N4, F13, F16). 1 is STILL OPEN (F14). New findings: 1 medium (N1) and 8 low (N2-N9; N7 unreachable).
