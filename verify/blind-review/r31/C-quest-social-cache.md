# Round 31 C: when cached data is read — quest, achievement, social and profound state (everything except decks/cards/items)

Tree: rust-backend 86d4fb4 (read only). Ruby: app/server/src. Rust: server-rs/crates/unlight-server/src.
Sequel 4.49 behaviour was checked in the scratchpad gemhome (`model/associations.rb`):
- `_refresh_set_values` clears `@associations` (line 2345).
- `add_associated_object` pushes to a loaded array only.
- `change_column_value` clears only autoreloading associations.
- A plain `Model.new.save` / `create` never touches another object's cached array.
- `Array#delete` on a cached association uses `Model#==` (`eql?`: same class and values). It never issues SQL.

Memory: nothing was read from or used out of the user's memory.

## (A) Sites checked, with verdicts

"Same" means Rust reads the same snapshot Ruby would at that moment, whether stale or fresh.

| # | Ruby site (long-lived object → cached read) | Rust | Verdict |
|---|---|---|---|
| 1 | avatar.rb:619 `quests_num` (`avatar_quest_inventories.size`), called from `quest_inventory_capacity?` (3689, refresh first) | lAQ:584/1559 (COUNT after `refresh`) | same |
| 2 | avatar.rb:4784 `a.quests_num` in `send_quest` (`a` = fresh `Avatar[a_id]`) | lAQ:1426-1444 | same |
| 3 | avatar.rb:2653 `resend_quest_inventory`: Quest `do_login` (fresh `@avatar`); `get_quest` after the capacity refresh | lAQ:774, quest.rs login | same |
| 4 | avatar.rb:2965-2990 `quest_pending?` (refresh) + `quest_time_go` (same array); 3475-3500, 3594-3625, 3695 heal / inprogress / damaged / progress_and_start / restart. All are reached only from `AvatarItem` effects under `use_item` (refresh at 1856) | lAQ:1630-1700 (`quest_invs` fresh after `refresh`) | same |
| 5 | avatar.rb:3089 `quest_delete`: `avatar_quest_inventories.delete(inv)` then `refresh` | lAQ:1188-1241 (refresh at end) | same |
| 6 | avatar.rb:4849 `send_quest`: `.delete(ai)` after `send_avatar` changed `ai`'s values, so it removes nothing from the cache, and there is no refresh. No later Quest read of that array happens before a refresh (every reader in #1-#5 refreshes first) | lAQ:1411 | same (no observable effect) |
| 7 | avatar.rb:3456 `quest_all_out` (Data login): deletes while iterating `each`, which skips the next entry | avatar.rs:561 (skip emulated) | same |
| 8 | achievement.rb:1552 `halloween_check` reads cached `avatar.avatar_quest_inventories` | achievement.rs:1738 (fresh SQL) | code difference, UNREACHABLE (note D1) |
| 9 | Quest `quest_flag`/`quest_clear_num`/`floor_count` read in memory (`get_quest_flag`, `floor_count_check`, `update_quest_clear_num`, `inc_quest_map_clear_num`) | lAQ:604 `quest_progress` (row), 704, 1536 | same (row refreshed at the same points) |
| 10 | `get_event_quest_flag_inventory` (avatar.rb:5052): always a fresh `filter.all`, the last matching row wins, create if missing | lAQ:648/659/704, avatar.rs:870 (`rev().find`) | same |
| 11 | `set_quest_point` (refresh, `+=`, ranking update) | lAQ:1367 | same |
| 12 | `achievement_inventories` association across `achievement_check` / `check_new_achievement` / `check_exclusion_achievement` / `check_set_loop_achievement`: nested `refresh` reloads the array and the outer loop keeps the old one; `ai.refresh` per candidate | achievement.rs `inventories()` (cached `invs`, cleared by `refresh`/`reset`), `Inv` objects shared | same (engine re-read for refresh points only) |
| 13 | Engine avatar columns (`level`, `win`, `quest_flag`, `quest_point`, `server_type`) read off the avatar object | achievement.rs:1007 `avatar()`: `pending_row` after an engine refresh, else `mem_row` (set by `ach_live`), else SQL for fresh objects (`Avatar[...]` in Match, Quest present, Data login) | same |
| 14 | Engine refresh followed by host-row reads without `sync` (Game `finish_reward` reads `prev_level`, `set_exp`, `set_gems`) | game.rs:818-861 | same: `duel_deck`/`duel_energy_use` refreshed just before, the engine changes only `gems`, and `set_gems`/`set_exp` refresh again |
| 15 | Opponent `current_avatar.level` in Game (in-memory, possibly after the opponent's `set_exp`) | game.rs:694 (`opp_level` from the opponent side's live row) | same |
| 16 | `avatar_notice` one_to_one: `get_notice` (cached body), `write_notice(r=true)` (refresh, then the association is loaded; a created row stays invisible, nil cached), `get_profound_notice`, `clear_notice`, `profound_notice_clear`, `AvatarNotice#get_type_message`/`clear_body` refresh the notice object | live_avatar.rs:686-830, achievement.rs `notice_seen` | same |
| 17 | `avatar_apology` one_to_one in `get_apology_items` (Data login): `get_body` refreshes; `write_notice` refreshes the avatar, so `all_clear_body` reloads the association | achievement.rs `get_apology_items`; data.rs:118 reloads AvatarState after | same |
| 18 | `profound_inventories` association: `get_profound_rank` (RaidData, RaidRank), `get_profound_inventory_from_prf_id` | live_avatar_profound.rs:676 (cleared on refresh); raid_rank.rs:198 (loaded once, never cleared, as Ruby's RaidRank `@avatar` is never refreshed) | same |
| 19 | `ProfoundInventory#get_self_rank` (`refresh` of the inventory; `init_ranking` key memo) | profound.rs:1383/1671 | same |
| 20 | Raid `@prf_inv.profound` cached many_to_one; `is_defeat?` refreshes; `state == PRF_ST_UNKNOWN`/`battle` read after it | raid.rs:321/440/906/919/1145 (`need_profound` + `is_defeat(pool, true)`) | same |
| 21 | Raid `@avatar.refresh` before `exp_pow`/`gem_pow` | raid.rs:928 | same |
| 22 | Data `get_rank` uses `@avatar.point`/`quest_point`, never refreshed after login | data.rs:53/104/264 `rank_points` | same |
| 23 | Data `get_profound_from_hash`/`get_profound(owner=false)`: no avatar refresh | live_avatar_profound / data.rs | same |
| 24 | Match `Player[id]` held by a room plus the `current_avatar` memo (level/point/win/lose/draw snapshot); `current_cards_ids` → `duel_deck` refresh updates it | matching.rs:110/657-720 (`PlayerRef.avatar` memo, refreshed at `current_cards_ids`) | same |
| 25 | Match `add_quickmatch_list` `avatar.point` after `duel_deck`/`duel_check_energy` refresh | matching.rs:1022 (fresh SQL) | same |
| 26 | Game `@player.same_ip_check` on a stale `@player` (`penalty \| PN_SAME_IP`) | player.rs:243 (stale object kept) | same |
| 27 | `Player#logout` (refresh first), `login_bonus_set` (refresh), `auth_on`/`auth_off`, `login` (in-memory state) | player.rs | same (r30 D) |
| 28 | Lobby `@player.login_at` reads in `do_login` before `login_bonus_set` | lobby.rs:365 and `do_login` | same |
| 29 | `Player#current_avatar` memo (Lobby friend capacity, Quest `cs_get_quest`, RaidData, RaidChat, RaidRank, Game) | known modelling (r3, r30 C) | same |
| 30 | `@avatar.player` association (reciprocal = `@player` until the first avatar refresh) → `TreasureData#get_treasure(player)` → `player.current_avatar` deck cost | lAQ:1114 `quest_treasure_cost` (cleared on refresh) | same |
| 31 | `send_quest`: `self.player.friend?` / `self.player.last_ip` / `self.player.role` on the cached `player` association | lAQ:1432-1457 (fresh `players` row) | code difference, no realistic trigger: `last_ip` and `role` would have to change during one Quest session (`server_type` never changes) |
| 32 | `send_quest`: `self.setted_parts_id_list` on the cached `part_inventories` | lAQ:1467 (fresh SQL) | **C31-1** |
| 33 | FriendLink `get_link` (the `unless` newline quirk means no cache), `get_*_offset`, `*_num`, `is_blocked`, `friend?`, `confirmed_friend_num`, `get_friend_avatar_ids` | social.rs | same |
| 34 | `FriendLink#status` refreshes each link inside `get_friend_list(_offset)_str` (deleted → 0 plus a fatal log) | social.rs:42 (loaded values) | **C31-3** (race only) |
| 35 | Friend list `ava_cache` (last avatar per player), `pl.login?` from a fresh `Player.filter` | social.rs:126-150 | same |
| 36 | `EstimationRanking::get_ranking` (`EstimationRanking[er.id-1]` through the caching plugin) | ranking.rs:309 (`model_cache`) | same |
| 37 | Match `server_channel` row: refreshed only by `check_boot` | known (r17, r18) | same |
| 38 | GlobalChat `Player.get_prf_owner_player` / `Player[key]`: fresh each tick | global_chat.rs | same |
| 39 | `scenario_inventories` association + `ScenarioInventory#scenario` memo in `get_lobby_chara_scenario` | scenario.rs:516 (fresh SQL + `model_cache` per call) | **C31-2** (operator data) |
| 40 | `get_lobby_chara_scenario_flags` / `flag_*_lobby_chara` | lobby.rs:208-213 (raise as Ruby's arity errors do) | same |
| 41 | Parts association readers: `check_time_over_part(r)`, `equip_part` → `part_from_inventories` (refresh), `parts_dupe_check` (refresh), `get_other_avatar_info_set` (fresh `Avatar[id]`), Data `get_avatar_info_set` (after `get_apology_items`' last refresh) | live_avatar_parts.rs:300/313, achievement.rs:2397, data.rs | same |
| 42 | Quest duel finish `@avatar.refresh` before `exp_pow`/`gem_pow`; Game duel finish ditto | quest.rs:703, game.rs:788 | same |
| 43 | `set_result_image` (refresh first) | lobby.rs:430 | same |
| 44 | `is_daily_record_clear`: `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat(...)` grows the constant on every call; only `include?` is used, so the answer is the same | lAQ:1177 | same (no observable effect) |

## (B) Findings

None of these is client-reachable in normal play. In order of how close each comes to being reachable:

### C31-1 [low; code difference CONFIRMED; reachability UNLIKELY] `send_quest` reads the Xmas-part equip state fresh in Rust, from the cached part list in Ruby

- **Ruby, avatar.rb:4814 and 893:**
  ```ruby
  if self.setted_parts_id_list.include?(QEV_XMAS_PART_ID) && ai.quest.rarity >= QEV_RARITY
    ai.quest_id = QuestMap[QM_EV_XMAS2014_LAND].get_quest_id
  ...
  def setted_parts_id_list
    part_inventories.each { |p| ret << p.avatar_part_id if p.equiped? }
  ```
  `send_quest` does not refresh before this point. `part_inventories` is the Quest `@avatar`'s cached association, with cached `used`/`avatar_id` values.
  - It gets loaded without a later refresh by `parts_dupe_check` (refresh, then load). That happens in every `get_treasures(TG_AVATAR_PART, ...)`, i.e. land treasures in `land_clear`, achievement rewards and selectable-item checks. A previous `send_quest` that returned `ERROR_SEND_QUEST_EVENT_QUEST` after line 4814 also loads it.
  - A `get_part` insert is never added to the cache.
- **Rust, live_avatar_quest.rs:1467:**
  ```rust
  "SELECT id FROM part_inventories WHERE avatar_id = ? AND avatar_part_id = ? AND (used & 1) = 1 LIMIT 1"
  ```
  This is always fresh.
- **Sequence:**
  1. In one Quest session, a land treasure gives an avatar part. That loads the cache, and the rest of that `cs_quest_next_land` (or the duel-finish land clear) has no refresh.
  2. The equipped part 200 (`QEV_XMAS_PART_ID`) then stops being equipped in the DB (expiry processed by another server, or an operator edit), or the reverse.
  3. With no AP-using or refreshing command in between, the player sends a rarity ≥ 6 quest to a friend.
  4. Ruby keeps or replaces `quest_id` by the stale equip state; Rust uses the live state.
- **Observable:** a different quest reaches the friend, along with the notice body `name,quest_id` and the 201412/201701 rarity records.
- **Why unlikely:**
  - The client opens a new Quest connection per quest scene (QuestView.as:517 `exit()`), so a fresh `@avatar` is created each session.
  - Equipping happens only in the Lobby avatar screen.
  - In practice only part expiry during a quest session, or operator data, can change the state.

### C31-2 [low; operator data only; CONFIRMED code difference] Lobby character script: Ruby uses the cached `scenario_inventories` and `ScenarioInventory#scenario`, Rust re-reads them

- **Ruby, avatar.rb:4943:**
  ```ruby
  self.scenario_inventories.each do |s|
    if self.favorite_chara_id == s.scenario.chara_id
  ```
  The `@avatar` association and each inventory's `scenario` object are kept until the next Lobby `refresh`.
- **Rust, scenario.rs:519-535:** a fresh `SELECT ... FROM scenario_inventories` and a `model_cache::lookup` of `Scenario` on every `start_lobby_chara_script` reload.
- **Trigger:** no server code creates or deletes `scenario_inventories` rows (grep shows only the model file). The difference appears only if an operator edits `scenario_inventories`, or a `scenarios` row (its chara_id/priority/script), while a Lobby connection has the association loaded and has not refreshed since. Then a second dialogue start picks a different scenario.
- **Confidence:** CONFIRMED by code; operator-only.

### C31-3 [low; race only, effectively UNREACHABLE] Friend list: Ruby re-reads each link in `status`, Rust uses the row it listed

- **Ruby, friend_link.rb:230-236:**
  ```ruby
  def status(me_id)
    begin
      refresh
    rescue =>e
      SERVER_LOG.fatal("FriendLink: errot link is deleted.")
      return 0
    end
  ```
  It is called per link in `get_friend_list_str`/`get_friend_list_offset_str` (player.rb:391/440).
- **Rust, social.rs:42:** `status` maps the `friend_type` loaded by the list query.
- **Scenario:** between the list query and the per-link refresh, which is a few queries inside one Data `cs_request_friend_list`, another connection deletes the link or changes its type (confirm/block). Ruby then sends `0` (or the new type) and logs a fatal line; Rust sends the old type.
- **Confidence:** CONFIRMED by code; the window is a few milliseconds.

### D1 (data-only note, not counted) `halloween_check` reads cached quest inventories in Ruby and fresh rows in Rust

- **Ruby:** achievement.rb:1552 iterates `avatar.avatar_quest_inventories`. On the Lobby `@avatar` that array can be the one loaded at login or by an earlier check, so it does not show quests gained or deleted on the Quest server since.
- **Rust:** achievement.rs:1738 queries the table.
- **Why unreachable:** the only conditions using it are achievements 49-51, whose event ended 2011-11-02 (Achievements.csv). `achievement_check` runs `ai.check_time_over?` before `cond_check`, and that fails expired records (`check_expiration == false`), so `cond_check` never runs. New records are not created either (`get_new_list` filters by period). UNREACHABLE with shipped data.

## (C) Residual gaps

- The achievement engine's refresh/sync model (`pending_row`/`mem_row`/`sync`) was re-checked only where my scope reads avatar columns (#12-#15, #31). There are about 40 `ach_live()` call sites without an immediate `sync`. In those I verified the Game finish path and the Quest `send_quest`/`quest_delete` paths. For the rest, the only column the engine changes is `gems`, through `set_gems`, which refreshes. The remaining sites are not proven unreachable, only plausibly benign: a host-row read of `gems` between an engine reward and the next `sync`/`refresh`. The item and shop paths (live_avatar_items.rs) belong to the other reviewer.
- I did not re-derive `get_avatar_info_set` list builders (quest/part/deck lists with `r=false`) beyond the quest part (#7). Decks and cards are the other reviewer's scope.
- `Player#current_avatar` memo divergences for Game (`State F3`) remain the known open item.
- Client behaviour (whether the quest scene sends a refreshing command before `cs_send_quest`) was judged from QuestView/QuestCtrl only, without running the client.

## Coverage stats

- Sites in scope enumerated: 44 (table A), covering these Ruby defs:
  - avatar.rb: 31 (quest-inventory helpers, notice/apology/profound/parts helpers, `achievement_check` family, `send_quest`, `get_lobby_chara_scenario` family)
  - player.rb: 9
  - friend_link.rb: 14
  - avatar_notice.rb: 5
  - avatar_apology.rb: 3
  - profound.rb: 9
  - profound_inventory.rb: 4
  - estimation_ranking.rb: 1
  - achievement.rb: 1
  - event_quest_flag_inventory.rb: 4
  - controller sites in quest/lobby/data/raid/raid_data/raid_rank/match/game/global_chat
- Reviewed: 44/44. Not found in Rust: 0. The Ruby-only dead method is `FriendLink::cache_update`/`@@link_cache`: it is written but never read, so there is nothing to port.
- Findings: high 0, medium 0, low 3 (all non-normal-play), plus 1 data-only note.
