# Round 31 / A: every refresh, sync and reload site (rust-backend 86d4fb4)

Scope: every `refresh()` / `sync()` / reload call in `server-rs/crates/unlight-server/src`, plus every Ruby `refresh` / `reload` in `app/server/src`, checked in both directions. For each site I asked three questions. Does the other side refresh at the same point? Does it refresh the same thing (the row only, or the association caches too)? Does a long-lived object read a stale or a fresh snapshot afterwards?

Method:
- Rust: 62 `.refresh()` calls, 39 `.sync()` calls, and 24 other reload calls (`refresh(pool)` on Profound/ProfoundInventory/MatchLog/Player, `refreshed_row`, `apply_refresh`, `reload_inv`, `notice_reload`).
- Ruby: 91 sites in avatar.rb and 44 row-level sites elsewhere (models and controllers).
- The `*::refresh_data_version` / `refresh_case_version` / `refresh_cache` family (about 45 master-data version caches) is a cache-version mechanism, not a Sequel row refresh. It is out of scope here; r17 C covered it.

Ground rules for Sequel 4.49: `Model#refresh` reloads the row (`_refresh(this)`) and clears `@associations` (associations.rb `_refresh_set_values`). It does not clear the plain instance-variable memos such as `@item_inventories`, `@unused_item_inventories`, `@full_item_inventories`, or Player's `@current_avatar`.

Rust model:
- `LiveAvatar::refresh` reloads the row and drops `decks` (with their `cards`/`slots`), `notice`, `prf_invs` and `quest_treasure_cost`, plus the engine's `invs`/`notice_seen`.
- `Achievements::refresh` reads the row into `pending_row`. The holder applies it on its next `sync()`, which happens before any cached association is read (`decks()`, `notice_row()`, `get_profound_rank`). This matches one shared Ruby object.

## (A) Sites checked

### A.1 Ruby avatar.rb (91 sites) to Rust

lAI = live_avatar_items.rs, lA = live_avatar.rs, lAQ = live_avatar_quest.rs, lAD = live_avatar_duel.rs, lAP = live_avatar_profound.rs, lAPa = live_avatar_parts.rs, ach = achievement.rs.

| Ruby avatar.rb line: method | Rust | Verdict |
|---|---|---|
| 345 `coins` | lAI:175 | same (refresh, then binder cards read fresh) |
| 358 `tickets`, 368 `copy_tickets` | lAI:328 `unused_items` | same |
| 378 `item_count(r)` | ach:2056 (r=true), ach:2061 `item_count_no_refresh` (false: `item_calc_check` reloads `item_inventories` first, so fresh) | same |
| 388 `item_count_later`, 400 `set_item_count_later` | ach:2087 | same |
| 412 `full_item_count` | ach:2075 | same |
| 422 `get_some_weapon_list` | ach:1854 | same |
| 434 `duel_deck` | lA:391; game.rs:283; ach:2223 (`get_own_vanguard_card_id`) | same |
| 443 `exchangeable?` (`binder.refresh`) | — | dead (no caller) |
| 450 `exchange` | lAI:1117 (+ sync 1147) | same |
| 545 `binder.refresh_inventory` (CharaCardSlotInventory#refresh also clears the combine memo ivars) | combine.rs:1405-1418 (replaces the cached binder slot row and the material object that is the same row) | same (the binder slot cache is always loaded at :489 `get_slot_card_inventory`) |
| 632/642/652 `item_*_list(r)` | — | r=true is dead (only `get_avatar_info_set` calls them, with `false`) |
| 675/685/715/730/749/759/774/790/814 part and quest list strings (r) | — | r=true is dead (info set only, with `false`) |
| 695 `part_from_inventories` (r=true from `equip_part`) | lAPa:314 | same |
| 801 `check_time_over_part` (r=true from lobby_controller:336; false in the info set) | lAPa:301 | same |
| 935 `cards_list` (r=true from `copy_card`) | lAI:366 | same (refresh before the nil check, as in Ruby's `&&` order) |
| 952 `inventories_list` (from `update_chara_card_deck`) | lA:949 | same |
| 964-1070 slot list strings (r) | — | r=true is dead, except 1005 below |
| 1005 `slot_inventories_list` (from `update_slot_card_deck`) | lA:1068 | same, except B30-3 (known) |
| 1084 `max_cc_level_get` | — | dead (`CharaRecord` is never used) |
| 1113-1209 deck list strings (r) | — | r=true is dead |
| 1229 `current_cards_ids` (match.rb:234, room info) | matching.rs:715-720 (room `Player[...]` snapshot refreshed, not the connection's avatar, as Ruby's room holds separate Player objects) | same |
| 1325 `delete_deck` | lA:438 | same |
| 1374 `update_slot_card_deck` | lA:1056 | same |
| 1477 `update_check` → `energy_recovery_check(r)` | lA:579 | same (B30-1 is the cause of the stale-snapshot difference, known) |
| 1497 `set_exp(i,r)` | lAD:28 | same for game/quest/reward; **DIFF for raid r=false (R31A-2)** |
| 1534 `set_gems(i,r)` | lAD:88, ach:2410/2737, lAI:601 | same; **DIFF for raid r=false (R31A-2)** |
| 1543 `set_quest_point` | lAQ:1368 | same |
| 1559 `set_result` | lAD:166 | same |
| 1612 `energy_recovery_check(r)` (also avatar_part.rb:184 with true) | lA:548, lAPa:271 | same |
| 1646 `energy_use` | lAQ:566 | same |
| 1660 `recovery_energy(x,r)` | lA:528 | same (r=false from :1624 passes false) |
| 1674 `recovery_energy_force` | lAI:530 | same |
| 1694 `get_quest_find_pow` | lAQ:900, lAQ:1572 | same |
| 1700 `get_next_recovery_time(r)` | lA:490 | same (false in the info set and the do_login log) |
| 1716 `get_energy` | — | dead |
| 1724 `check_energy` | lAQ:560 | same |
| 1856 `use_item` | lAI:444; lobby.rs:1041 (nil id) | same |
| 1869 `send_prf_info(inv,r)` | lAP:127; callers raid.rs:984/1102/1117, raid_data.rs:184/200/218, data.rs:170, lAP:399/402/487/587 | same r at every caller |
| 2362 `parts_dupe_check` | ach:2398, 2694, 2703 | same |
| 2477 `buy_item` | lAI:244, lAI:290 | same (gems read before `coins` refreshes again) |
| 2502/2520 `buy_slot_card` / `buy_chara_card` (refresh after success) | lAI:269 | same |
| 2542 `buy_part` | lAI:316 | same |
| 2579 `p_log.refresh` | live_avatar_money.rs:480ff | same |
| 2967 `quest_pending?` (from item `quest_time_go`) | lAQ:1657 | same |
| 3092 `quest_delete` (final refresh drops the unsaved flag) | lAQ:1241 (+ sync 1196/1225) | same |
| 3690 `quest_inventory_capacity?` | lAQ:1560, lAQ:882 | same |
| 3801 `duel_energy_use` | lAD:222 | same |
| 3818 `duel_check_energy` | matching.rs:955 (`refresh_avatar`, applied to the socket's avatar by `take_avatar_refresh`) | same |
| 3971 `get_achievement_info_set(r)` | ach:1626 | same |
| 3999-4032 `achievement_inventories_*_list_str` | — | dead (no callers) |
| 4043 `ai.refresh` in `cleared_achievement_progress_update` | ach:1640 | same |
| 4259 `ai.refresh` in `achievement_check` | ach:1336 `reload_inv` | same |
| 4401 / 4434 / 4489 `check_new` / `check_exclusion` / `check_set_loop` | ach:1449 / 1478 / 1506 | same (the outer loops keep iterating the array they started with; Rust snapshots `inventories()` the same way) |
| 4738 `write_notice(type,body,r)` | ach:2155, lAP:118 | same |
| 4862 `get_sale_limit_rest_time(r)` | lA:626 | same |
| 4917 `set_result_image` | lobby.rs:430 | same |
| 5107 / 5113 / 5120 AvatarEvent `use_energy` / `use_free_duel_count` / `update_remain_time` | lA:509 / 519; RemainTime push (all Ruby callers pass false) | same |

### A.2 Ruby other models and controllers (44 sites)

| Ruby | Rust | Verdict |
|---|---|---|
| player.rb:227 `logout` | player.rs:629 | same |
| player.rb:252 `login_bonus_set` (clears `avatars`, keeps `@current_avatar`) | lobby.rs:320 (fresh read; the memo emulation is `friend_capacity_live`) | same (r30 C) |
| avatar_notice.rb:58 `clear_body`, :96 `get_type_message`, :120 `get_other_type_message` | lA:703 `notice_reload` (via 737/754) | same |
| avatar_apology.rb:51 `clear_body` | — | dead |
| avatar_apology.rb:66 `all_clear_body`, :73 `get_body` | ach:2915-2970 (fresh reads; the association is re-fetched after `write_notice`'s refresh in Ruby too) | same |
| event_quest_flag.rb:43 `now_event`, :52 `before_destroy` | — | dead |
| friend_link.rb:232 `status` | social.rs (no refresh) | known F14 (race only) |
| match_log.rb:182 `set_finish` | match_log.rs:271 | same |
| avatar_quest_inventory.rb:105 `damaged?` | lAQ:1683-1690 (fresh query after `use_item`'s refresh) | same |
| rare_card_lot.rb:209 `rc.refresh` (in `initialize_percent`) | fresh table read | same |
| action_card.rb:274 `refresh_values` | rule/deck.rs:472 | same |
| chara_card_slot_inventory.rb:321 `refresh` override | combine.rs:1405 | same |
| profound_inventory.rb:262 `set_deck_idx` | — | dead |
| profound_inventory.rb:269 / 277 / 293 / 303 (`update_battle_count`, `update_score`, `update_damage_count`, `update_defeat`; inner calls pass r=false) | profound.rs:1254 / 1272 / 1296 / 1314 | same |
| profound_inventory.rb:312 `update_chara_damage` | profound.rs:1323 | dead on both sides (no caller) |
| profound_inventory.rb:368 `check_get_reward(r)` / :381 `set_btl_result_notice(r)` / :397 `get_reward(r)` | profound.rs:1412 / 1433, lAP `prf_get_reward` | same (r threaded from `check_profound_reward`) |
| profound_inventory.rb:646 `get_self_rank` (drops the `profound` association) | profound.rs:1672 | same |
| profound.rb:905 `is_finished?(r)` / :939 `is_defeat?(r)` | profound.rs:556 / 602 | same |
| chara_card_deck.rb:60 `before_destroy` | lA `destroy_deck` | same (r30 B) |
| chara_card_deck.rb:66/68 `cards(r)` (also refreshes each inventory) | fresh SQL in duel_load / deck helpers | same |
| chara_card_deck.rb:113 `refresh_inventory` | combine.rs:1405 | same |
| chara_card_deck.rb:140 `complete_destroy` (`initialize_CPU_deck`) | main.rs:141/173 setup | same (setup only) |
| chara_card_deck.rb:147 `cards_id(r)` / :157 `mask_cards_id` | game.rs:282-310 | same |
| chara_card_deck.rb:301 `position_list_card` / :325 `slot_check(r)` | lA:978 / 1048 | same (r30 B) |
| game_controller.rb:156 | game.rs:788 | same |
| data_controller.rb:18 `@player.refresh` | data.rs `CsCreateAvatarSuccess` | same |
| quest_controller.rb:573 / 608 | quest.rs:703 | same |
| match_controller.rb:38 `server_channel.refresh` | matching.rs:582 | same |
| raid_controller.rb:576 | raid.rs:928 | same (but see R31A-2 for the two calls that follow) |
| lobby_controller.rb:90 | lobby.rs:850 | same |

### A.3 Rust-only reads, the other direction (sites with no Ruby `refresh` at that point)

| Rust site | Ruby | Verdict |
|---|---|---|
| lA:444 `decks_num` (refresh) | avatar.rb:613 counts the cache | known **B30-1** |
| lAD:28 / lAD:88 called from raid.rs:949/951 | `set_exp(x,false)` / `set_gems(x,false)` | **R31A-2** |
| data.rs:426 `LiveAvatar::load` for every `cs_get_profound` | the Data `@avatar` from `do_login` (row and associations as of login) | **R31A-1** |
| ach:1120 / lAQ:1114 `allocated_treasure` (`refreshed_row`) | `avatar.player.current_avatar` (a separate object, loaded fresh on first use after a refresh) | same (r30 A) |
| matching.rs:934 `refresh_avatar` | `@player.current_avatar.refresh` | same |
| global_chat.rs:201 `LiveAvatar::load` | `Player.get_prf_owner_player` is a cache-deserialised Player, so its `current_avatar` is loaded fresh too | same |
| raid.rs:976 / 1151 `LiveAvatar::load` (finder / defeat avatar) | `Avatar[id]` (fresh) | same |
| All 39 `sync()` sites (lobby 179/376/385/394/396/883/887/932/948/965, matching 1846, regist 319, lAI 281/297/306/309/321/388/513/1023/1147, lAQ 1104/1196/1225/1315/1496, lAD 296, lAP 113/665/675, money 468/473/553/562/611, lA 302/314/365/687/802) | Ruby has a single avatar object | same: each applies only a refresh the engine already did, using the row read at that refresh (`pending_row`) |

## (B) Findings

### R31A-1 [medium (edge case, needs the EVENT_PRF event data); CONFIRMED code difference] The Data server's `cs_get_profound` uses a freshly loaded avatar in Rust; Ruby uses the login-time `@avatar` and its cached `achievement_inventories`

- Ruby, data_controller.rb:225-238 (`do_login`): `@avatar = @player.avatars[0]`, ..., `sc_achievement_info(*@avatar.get_achievement_info_set)`. `get_achievement_info_set` (avatar.rb:3970) does `refresh`, then reads `self.achievement_inventories`, which caches the association on the connection's `@avatar`. The Data controller never refreshes `@avatar` after that.
- Ruby, data_controller.rb:135-142: `ret = @avatar.get_profound_from_hash(hash)` → avatar.rb:1994 `get_profound` → :2025 `get_prf_inv_num` → :1944 `is_vanished_profound(pi)` → :1932-1933:
  ```ruby
  if pi.is_defeat? && EVENT_PRF_SET_01[0].include?(pi.profound.p_data.id) && pi.score > 0
    achievement_check(EVENT_PRF_SET_01[1])
  ```
  `achievement_check` (avatar.rb:4251-4252) runs `check_new_achievement` and then `self.achievement_inventories.each` over the array cached at login, with the row (`level` and so on) as of login.
- Rust, data.rs:422-428:
  ```rust
  // `@avatar` with the four events this controller listens to.
  let Some(mut av) = LiveAvatar::load(&self.pool, a.id).await? else { return Ok(()) };
  ```
  A new `LiveAvatar` has `ach.invs == None`. `is_vanished_profound` (live_avatar_profound.rs:186-192) → `check` → `achievement_check` therefore reads the current table.
- Triggering sequence (normal client commands; needs EVENT_PRF_IDS_01 vortexes, profound data 2034-2037/3023/3024/3026/3027, and records 550-552, which are in the shipped data as a dated event):
  1. Log in. The Data server caches the list L0, in which record 550 is START and 551 does not exist yet.
  2. In the Raid server, the 10th defeat clears 550 (raid.rs:330, EVENT_PRF_SET_01 check), which creates 551 START.
  3. The avatar holds another unfinished EVENT_PRF inventory with score > 0, and another player defeats that boss.
  4. The client opens a vortex link, so Data receives `cs_get_profound(hash)` for a vortex the avatar does not own yet.
  - Ruby: it iterates the stale L0. 550 is START in memory, so `check_time_over?` runs, then `ai.refresh` sees FINISHED, so there is no clear, but 550 is pushed. 551 is not in L0 and is never checked. Result: `sc_update_achievement_info("550","1",...)`.
  - Rust: 550 is FINISHED and skipped, and 551 is START. `raid_boss_defeat_check` saves its progress and, once 20 defeats are reached, clears it. Result: rewards, `sc_achievement_clear`, 552 created, and `sc_update_achievement_info("551",...)`.
- A second effect of the same mechanism: `check_new_achievement(0)` with a stale list can create a duplicate inventory in Ruby (with `sc_add_new_achievement`) for a prerequisite-0 record that Lobby created after the Data login. Rust sees the existing row and creates nothing.
- The same mechanism applies to a timed-out record. Ruby's stale START object gets `check_time_over?` → FAILED save and an update entry. Rust no longer lists the record once another server has detached it (`avatar_id = 0`).
- Fix direction: keep one `LiveAvatar` per Data connection, created at `do_login` (after `info_set`, with `invs` loaded there), and refresh it only where Ruby does.

### R31A-2 [low; race-only, UNREACHABLE in practice] The Raid duel finish refreshes before `set_exp` and `set_gems`; Ruby passes `r = false`

- Ruby raid_controller.rb:576 refreshes, then :590 and :592:
  ```ruby
  @avatar.refresh
  ...
  @avatar.set_exp(tmp_exp, false)
  @avatar.set_duel_deck_exp(tmp_exp)
  @avatar.set_gems(tmp_gems, false)
  ```
  So `exp` and `gems` are added to the values held in memory since the refresh at :576, and to the row reloaded by `set_duel_deck_exp`'s `duel_deck` refresh.
- Rust raid.rs:928, then 949-951:
  ```rust
  av.refresh().await?;
  ...
  av.set_exp(tmp_exp).await?;          // live_avatar_duel.rs:28 refreshes
  av.set_duel_deck_exp(tmp_exp, 0).await?;
  av.set_gems_f(tmp_gems).await?;      // live_avatar_duel.rs:88 refreshes
  ```
  Rust has no non-refreshing variant.
- Effect: Rust re-reads the row twice more. In Ruby, only a send happens between the refresh and `set_exp`, and the deck-exp events between `set_duel_deck_exp` and `set_gems` refresh again too. The caches the extra Rust refreshes drop were already empty. The snapshots therefore differ only if another process writes `avatars.exp`/`gems` (or level/energy) in the few milliseconds between two SQL statements of one EventMachine callback. That can only happen as a race.
- Fix direction: give `set_exp` / `set_gems_f` an `r` flag and pass `false` from raid.rs.

### Re-confirmed known items in this scope (status unchanged)

- B30-1 (`decks_num` refresh). It also affects `create_deck` from `cs_deck_max_check` and real-money decks.
- B30-3 (refresh and slot snapshot before raising on an unknown inventory id).
- F14 (`FriendLink#status` refresh race).
- 04 #16 (the quest-deck association cache across `cs_quest_next_land` with no monster and no treasure).

## (C) Residual gaps

- I did not re-derive the AvatarEvent context chain (`ev_chain`), which decides whether an event body such as `get_deck_exp` (it calls `duel_deck`, which refreshes) runs at all when no listener is registered. Rust's `set_duel_deck_exp` always calls `duel_deck()` (live_avatar_duel.rs:101/148/151). For the two `events_off` cases (Raid logout, where Ruby keeps `@event` without listeners; the Lobby `rookie_present` failure) I found no path that reaches `set_duel_deck_exp`.
- For the list-string methods with `r = true` I checked reachability by grep (all r=true call sites are listed above). I relied on r9/r30 for the content of the r=false info set at Data login (which association is cached by `deck_clean_up_all` / `quest_all_out`).
- The `refresh_data_version` master-data caches are out of scope (r17 C).

## Coverage stats

- Ruby: 135 row-level refresh/reload sites (91 in avatar.rb, 44 elsewhere) are all classified.
  - 112 have a Rust counterpart with the same timing.
  - 19 are dead code, or their `r = true` path is dead.
  - 2 differ (the two raid calls of R31A-2).
  - 1 is the known F14.
  - 1 is the deferred `ev_chain` question.
- Rust: 125 sites (62 `refresh()`, 39 `sync()`, 24 other reloads), all reviewed.
  - Rust-only refreshes: B30-1 (known) and R31A-2 (new).
  - Rust-only fresh reload of a long-lived object: R31A-1 (new).
- New findings: 2 (1 medium edge case, 1 low race-only). 100% of the sites in scope were reviewed.
