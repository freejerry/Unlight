# Round 31 B: when cached deck, card, item and part data is read

Scope: the cached reads of `chara_card_decks`, `card_inventories`, `chara_cards`, `chara_card_slot_inventories`, `item_inventories` (with Ruby's `@item_inventories`, `@full_item_inventories` and `@unused_item_inventories` ivars), `part_inventories`, `binder` and `current_deck`, plus the avatar columns used with them, on long-lived objects: the `@avatar` of Lobby, Data, Quest, Raid and RaidData, `@player.current_avatar` in Match and Game, and duel avatars. Ruby is app/server/src. Rust is server-rs/crates/unlight-server/src at 86d4fb4 (read-only).

Method:
1. Grep every Rust SQL statement that reads `chara_card_decks`, `card_inventories`, `chara_card_slot_inventories`, `part_inventories`, `item_inventories` or `avatars` (about 90 sites).
2. Grep every Rust `refresh()` call in the LiveAvatar files.
3. Grep every Ruby `(…, false)` call that skips a refresh.
4. Map each site to the Ruby code and its caching state, and check how the client drives the connections (app/client/src).

Facts the verdicts rely on (Sequel 4.49):
- `refresh` clears every association cache of that object, but not plain instance variables.
- `CharaCardDeck#cards(r=true)` and `cards_id(r=true)` refresh the deck object, so a deck's `card_inventories` and slots are fresh after either call. The deck *list* (`avatar.chara_card_decks`) and each deck's columns (`status`, `level`, `exp`) stay cached until the avatar refreshes.
- `Avatar#item_inventories(r=true)`, `full_item_inventories(r=true)` and `unused_item_inventories(r=true)` are ivars. They reload whenever `r` is true, and `refresh` does not clear them.

## (A) Sites checked

| # | Ruby site | Rust site | Verdict |
|---|---|---|---|
| 1 | quest_controller `cs_quest_next_land` → avatar.rb:3148 `next_land` (`chara_card_decks[deck_index]` existence and `.status == CDS_QUEST`, no refresh) | live_avatar_quest.rs:1011 → `deck_at` :737 (fresh SELECT every call) | **DIFF R31B-1** |
| 2 | quest_controller:127 `@avatar.chara_card_decks[deck_index].cards` (list cached, cards refreshed) | live_avatar_quest.rs:1043 `deck_has_chara` → `deck_at` | **DIFF R31B-1** (list identity only) |
| 3 | quest_controller:171/190/198 deck object passed to MultiDuel / `cards_id` / `card_inventories.size` | quest.rs:408 fresh deck list | **DIFF R31B-1** (list identity only) |
| 4 | avatar.rb:3276 `clear_quest_deck` (cached status, via `quest_all_clear`) | live_avatar_quest.rs:1167 `deck_at` | DIFF R31B-1 in principle. At quest end Ruby has usually just refreshed (duel_deck in `set_duel_deck_exp`), so the snapshots mostly agree. |
| 5 | avatar.rb:3115 `quest_start` deck checks | live_avatar_quest.rs:974 | same: Ruby `check_energy` refreshes just before |
| 6 | quest_controller:660-661 `chara_card_decks[@current_deck_index].cards.first` (dialogue) | quest.rs:650 `deck_at` | same in practice: the duel-finish refreshes run just before |
| 7 | avatar.rb:1868 `send_prf_info(inv, false)`: `chara_card_decks[inv.deck_idx].status`, reset to CDS_NONE (RaidData :83/:135/resend, Raid :165, Data :142, avatar.rb:2213/2738) | live_avatar_profound.rs:124 → `deck_at` | **DIFF**, known 04 #16. This round adds a concrete client-reachable sequence and its DB effect: **R31B-2** |
| 8 | avatar.rb:1265 `update_current_deck_index` on the Raid `@avatar` (`chara_card_decks[index]` cached since `send_prf_info`) | live_avatar.rs:398 `decks()`, which Rust's `send_prf_info` never fills | **DIFF R31B-3** |
| 9 | raid_controller:590/592 `set_exp(tmp_exp, false)` / `set_gems(tmp_gems, false)` | raid.rs:949/951 → live_avatar_duel.rs:27/87 (always refresh) | **DIFF R31B-4** (only a concurrent write shows it) |
| 10 | game_controller:188/190, quest_controller:585-632, reward.rb:209/217 `set_exp`/`set_gems` with the default `r=true` | live_avatar_duel.rs:27/87 | same |
| 11 | `duel_deck` (refresh, then `chara_card_decks[current_deck]`): Game :48-100/178, Watch :51, Match :121-730, Raid `profound_start_set_up`, Quest log line | game.rs:283 `duel_deck_id`, watch.rs:1383/1393, matching.rs:359, live_avatar.rs:390, live_avatar_profound.rs:445/463, live_avatar_quest.rs:1000 | same (Ruby refreshes, Rust reads fresh) |
| 12 | Match `add_quickmatch_list` / `get_cpu_room` (`avatar.chara_card_decks[current_deck].current_cost`, `avatar.point`) after the `duel_deck` refresh | matching.rs:1020-1022, duel_load.rs:507 | same (already r30 row 31) |
| 13 | Match `current_cards_ids` (refresh, then `card_inventories`) | matching.rs:384 | same |
| 14 | match_log `duel_deck.cards_id` | match_log.rs:31 | same (refreshes) |
| 15 | `CpuCardData#get_allocation_id(player)`: `chara_card_decks[current_deck].current_cost` with **no** refresh (cached `card_inventories` and `chara_card_slot_inventories` of the current-deck object) | duel_load.rs:507 `cost_of` (fresh) | same when `deck_index == current_deck` (line 127's `cards` just refreshed that deck object). Possible DIFF otherwise: see (C). |
| 16 | Lobby `coins` / `use_coin` (binder `card_inventories` cached from `coins` into `use_coin`) | live_avatar_items.rs:158/174/190 (fresh each time) | same: every `buy_*` path either refreshes between the two (buy_slot_card, buy_chara_card, buy_part) or nothing in between writes coins (buy_item, whose only achievement path, 379 → 851-855, goes through `full_item_count`, which refreshes) |
| 17 | `tickets` / `copy_tickets` / `use_ticket` / `use_copy_tickets` (refresh, then `item_inventories` r=true) | live_avatar_items.rs:327 | same |
| 18 | `copy_card` → `cards_list` (refresh) | live_avatar_items.rs:364 | same |
| 19 | `exchange` / `exchangeable?` (refresh / `binder.refresh`) | live_avatar_items.rs:1117 | same |
| 20 | `combine`: `binder.get_slot_card_inventory` on the cached binder slots, then `refresh_inventory` | combine.rs:1298 (models the binder slot cache, the refresh of the base row and the material objects) | same |
| 21 | Achievement `item_count(i)` (refresh, then `item_inventories` r=true), `item_count(i, false)` right after `avatar.item_inventories`, `full_item_count`, `item_count_later`, `set_item_count_later` | achievement.rs:2054-2104 | same (the cached ivar is loaded fresh just before each `false` read) |
| 22 | Achievement `chara_card_deck_check` (cached `avatar.chara_card_decks` list, `cards_id` refreshes each deck) | achievement.rs:1814 (fresh list) | same unless the deck list changed under a stale list: see (C) |
| 23 | Achievement `weapon_multi_num_check` → `get_some_weapon_list` (refresh) | achievement.rs:1847 | same |
| 24 | Achievement `get_rare_card_check` (`avatar.binder.id`) | achievement.rs:2200 `binder_id` | same (the binder id never changes) |
| 25 | Achievement `level_check` / `duel_win_check` / `quest_point_check` / `created_days_check` (cached avatar columns) | achievement.rs (`av` = `mem_row`, the LiveAvatar row) | same |
| 26 | `get_own_vanguard_card_id` (`duel_deck`) | achievement.rs:2214 | same |
| 27 | `parts_dupe_check` (refresh, then `part_inventories`) | achievement.rs:2397/2689 | same |
| 28 | `get_part` (inserts with `PartInventory.new`, which does not touch the association cache) | achievement.rs get_part | same |
| 29 | `equip_part` → `part_from_inventories` (refresh), later `part_inventories.each` over the same cached array, effects that refresh inside the loop | live_avatar_parts.rs:312 | same (Ruby's loop also meets `i` itself, but `i` is unequipped there, so it is skipped) |
| 30 | `check_time_over_part(true)` (Lobby :336) | live_avatar_parts.rs:299 | same |
| 31 | `cs_part_drop` (`PartInventory[id]`, `equiped?` → `cs_set_avatar_part`) | live_avatar_parts.rs:383/392 | same |
| 32 | `get_avatar_info_set` part, item and deck fields: `check_time_over_part(false)`, `parts_num`, `part_*_list_str(false)`, `items_num` (`unused_item_inventories(false)`), item lists (false) | avatar.rs:984 `info_set` (AvatarState with its own caches) | same: the unused-item ivar is first loaded here in both Data `do_login` and Lobby `cs_create_avatar`, so it is fresh. Parts were covered in r9 and r30. |
| 33 | `get_other_avatar_info_set` `setted_parts_list_str` (fresh `Avatar[id]`) | social.rs:243/247 | same |
| 34 | `get_all_deck_num_include_payment_log`: `deck_items` (fresh ItemInventory filter) | live_avatar.rs:462 | same (`decks_num` part is B30-1) |
| 35 | `use_item` (refresh, `ItemInventory[inv_id]`), controller log `ItemInventory[inv_id].avatar_item_id` (Lobby, Quest, Game, Raid, RaidData) | live_avatar_items.rs:437, lobby.rs:1047, quest.rs:862, game.rs:1360, raid.rs:1077, raid_data.rs:156 | same |
| 36 | item effects (`heal_ap`, `heal_ap_force`, `ap_max_up`, `friend_max_up`, `part_max_up`, `reset_result`, `reset_bp`, `get_gems`, `get_new_deck`) on the avatar `use_item` just refreshed | live_avatar_items.rs:518-612 | same (`get_new_deck` is B30-1) |
| 37 | `duel_energy_use` (refresh), `free_duel_count`, energy columns | live_avatar_duel.rs:222 | same |
| 38 | `set_result` (refresh) | live_avatar_duel.rs:166 | same |
| 39 | Lobby `update_check(false)` (:915), `get_next_recovery_time(false)` | live_avatar.rs:580/486 | same (`r` honoured) |
| 40 | Lobby deck commands (`update_chara_card_deck`, `update_slot_card_deck`, `delete_deck`, `update_deck_name`, `update_current_deck_index`, `inventories_list`) | live_avatar.rs:398-1136 | already covered by r30 (B30-1..3), not re-reported |
| 41 | `quest_all_out` deck status reset at Data login | avatar.rs:561 | same (a fresh object at login) |
| 42 | Profound `profound_start_set_up` `duel_deck.card_inventories.size` | live_avatar_profound.rs:445-451 | same |
| 43 | reward.rb:240 `@avatar.binder.id` | live_avatar_duel.rs (reward card insert) | same |
| 44 | Ruby `(…, false)` call sites (full grep): data_controller:142, raid_data:83/135, raid:165/590/592, lobby:915/917, avatar_part.rb:133, avatar.rb:2213/3867/3875/3885/3947, profound_inventory.rb:306, achievement.rb:1595, part_inventory.rb:103 | – | all mapped. Only raid:590/592 (R31B-4) is not honoured. The send_prf_info ones go through R31B-2. |

## (B) Findings

### R31B-1 [medium, CONFIRMED code difference; client-reachable in normal play, LIKELY in practice] The Quest server reads the deck list and deck status fresh, while Ruby's Quest `@avatar` uses its cached `chara_card_decks`

Ruby avatar.rb:3155-3175 (`next_land`, run by quest_controller.rb:124 with no refresh before it):
```ruby
unless deck_index!=0 && chara_card_decks[deck_index]
  ret = ERROR_NOT_EXIST_DECK ...
unless chara_card_decks[deck_index].status == CDS_QUEST
  ret = ERROR_DECK_IS_ALREADY_QUESTED ...
chara_card_decks[deck_index].status = CDS_QUEST
chara_card_decks[deck_index].save_changes
```
quest_controller.rb:127 (`@avatar.chara_card_decks[deck_index].cards`), :171, :190, :198 and avatar.rb:3276-3289 (`clear_quest_deck`) all take the deck object from the same cached list.

Rust live_avatar_quest.rs:737-747. Every caller (`next_land` :1024, `deck_has_chara` :1045, `clear_quest_deck` :1169, quest.rs:650) reads the DB:
```rust
pub async fn deck_at(&self, index: i64) -> anyhow::Result<Option<(i64, i64)>> {
    let decks: Vec<(i64, Option<i64>)> =
        sqlx::query_as("SELECT id, status FROM chara_card_decks WHERE avatar_id = ? ORDER BY id")
```
quest.rs:408 (`start_quest_duel`) also reads the deck list fresh. The LiveAvatar `decks` cache is not used.

**When Ruby's list is stale.** The Quest `@avatar` (quest_controller.rb:517) reloads `chara_card_decks` only after a `refresh`. Those refreshes come from `check_energy`/`energy_use` in `quest_start`, the `duel_deck` refreshes in the `quest_use_cards` log line, and `set_duel_deck_exp` at the end of each land duel. `cs_quest_next_land` itself does not refresh before it reads the status. Between the last duel's end and the next `cs_quest_next_land`, Ruby keeps the deck rows from the end of that duel.

**Concrete sequence (normal play, no deck editing).**
1. The player joined raid P with deck 1, so its ProfoundInventory has `deck_idx = 1`. In the Quest scene they start a quest with deck 1. The Quest server sets `chara_card_decks[1].status = CDS_QUEST`, and Ruby's cached deck object holds QUEST.
2. They clear a land (duel). At the duel end, Ruby refreshes and reloads the decks (deck 1: QUEST).
3. Boss P is defeated (state FINISH). The always-connected RaidData connection gets the notice. The client calls `cs_request_update_inventory` (RaidDataCtrl.updateProfoundInventory). `resend_profound_inventory` → `check_profound_reward` gives the reward. The reward's `write_notice` refreshes the RaidData avatar, then `send_prf_info(pi, false)` sees status QUEST on the (now fresh) deck 1 and writes `status = CDS_NONE`. Ruby and Rust both do this, since the RaidData list is fresh here.
4. The player clicks the next land: `cs_quest_next_land(inv, 1, n)`.
   - Ruby: the cached deck 1 still says QUEST, so the check passes. `status = CDS_QUEST` equals the cached value, so `save_changes` writes nothing and the DB keeps NONE. The server sends `sc_next_success` and the land duel starts.
   - Rust: `deck_at(1)` reads NONE and returns `ERROR_DECK_IS_ALREADY_QUESTED`. The server sends `sc_error_no(…)` and the player cannot move on.

**Second trigger (deck list).** The Lobby connection stays open while the Quest scene is shown, and the quest UI reads `_deckEditor.selectIndex`. If the player deletes or creates a deck in the Lobby and then moves on in the quest, Ruby indexes its cached list, which can be a different deck or a deleted one. For a deleted one, `cards` → `refresh` raises "Record not found" and the command is aborted. Rust indexes the current list, so it can reach a different deck or a different error code.

Observable: a different reply packet (`sc_next_success` plus the duel start, or `sc_error_no`) and whether the duel starts at all. `clear_quest_deck` can also write in one version but not the other.

Relation to earlier rounds: 04 #16 named `send_prf_info` and `resend_quest_inventory` only. The Quest command sites (`next_land`, quest_controller :127/:171/:190/:198) are new here.

### R31B-2 [medium, CONFIRMED code difference; client-reachable, LIKELY] (known 04 #16, status changed: concrete sequence with a DB difference) The RaidData/Raid `send_prf_info(inv, false)` resets a questing deck's status in Rust but not in Ruby

Ruby avatar.rb:1874-1879 (`r = false` from `resend_profound_inventory` :2738, `profound_duel_start` :2213, raid_data_controller :83/:135, raid_controller :165, data_controller :142):
```ruby
deck_status = (inv.deck_idx != 0) ? chara_card_decks[inv.deck_idx].status : CDS_NONE
if inv.profound.state == PRF_ST_FINISH && deck_status != CDS_NONE
  chara_card_decks[inv.deck_idx].status = CDS_NONE
  chara_card_decks[inv.deck_idx].save_changes
```
Rust live_avatar_profound.rs:136-145 reads `self.deck_at(i)` (fresh), then `set_deck_status`.

The RaidData `@avatar` lives for the whole session. Its first `send_prf_info` with `deck_idx != 0` (the `do_login` resend) loads `chara_card_decks`. Nothing in `cs_request_update_inventory`, `cs_request_notice` or `cs_check_vanish_profound` refreshes the avatar, unless a reward is handed out (`write_notice`) or an achievement check refreshes. CDS_RAID is never written anywhere, so the only non-NONE status this code can meet is CDS_QUEST.

Sequence:
1. Log in. The RaidData resend loads decks; all statuses are NONE.
2. Profound P (`deck_idx = 1`) finishes while the player is in it, and its reward is handed out (that resend refreshes, and deck 1 is still NONE).
3. The player starts a quest with deck 1 (DB: QUEST).
4. Before P vanishes, any later RaidData `cs_request_update_inventory` runs (any new raid notice triggers one). The calls are `resend_profound_inventory` → `send_prf_info(P, false)`.
   - Ruby: the cached status is NONE, so nothing is written. The deck stays QUEST in the DB, and the packet says deck_status 0.
   - Rust: reads QUEST and writes `status = CDS_NONE` (plus `updated_at`). The packet also says 0.
5. Then `cs_quest_next_land` with deck 1 fails in Rust (`ERROR_DECK_IS_ALREADY_QUESTED`) and succeeds in Ruby, which with R31B-1 holds either way.

The reverse also happens. A stale cached QUEST (loaded while a quest ran, quest since finished): Ruby writes NONE onto an already-NONE row (only `updated_at` changes), and Rust writes nothing.

### R31B-3 [low, CONFIRMED code difference; reachable only with a deck added or removed through the Lobby while the Raid connection is open] Raid `cs_update_current_deck_index` checks a deck list loaded at a different time

Ruby avatar.rb:1265 `if 0 < index && chara_card_decks[index]` on the Raid `@avatar`. The client sends this command to the Raid server only (RaidServer.as:1559; RaidData has the handler, but the client never sends it there). Ruby's list was loaded by the last `send_prf_info(…, false)`: `cs_request_update_inventory` / `cs_check_profound_reward` on the Raid connection (RaidCtrl.as:202/243), with a profound whose `deck_idx != 0`. It stays until the next refresh. Rust's `send_prf_info` uses `deck_at` and never fills `LiveAvatar.decks`, so live_avatar.rs:398 `update_current_deck_index` loads the list at its own first use (or after the last refresh).

Sequence:
1. Enter the Raid scene. The resend loads Ruby's list [binder, d1].
2. Through the Lobby connection, a deck item is used (`get_new_deck`), giving [binder, d1, d2].
3. In the raid deck selector, pick d2 → `cs_update_current_deck_index(2)`.
   - Ruby: `chara_card_decks[2]` is nil, so nothing is written (the reply still echoes 2).
   - Rust: index 2 exists, so it writes `current_deck = 2`.

A later `cs_boss_duel_start` (`duel_deck` refreshes) then fights with a different deck in Rust: d2 in Rust, the old current deck in Ruby. A deck deletion gives the reverse.

### R31B-4 [low, CONFIRMED code difference; observable only through a concurrent write] Raid duel finish: Ruby passes `r = false` to `set_exp`/`set_gems`, Rust always refreshes

Ruby raid_controller.rb:576-592:
```ruby
@avatar.refresh
...
@avatar.set_exp(tmp_exp, false)
@avatar.set_duel_deck_exp(tmp_exp)
@avatar.set_gems(tmp_gems, false)
```
Rust raid.rs:928/949/951 calls `av.set_exp(tmp_exp)` and `av.set_gems_f(tmp_gems)`. Both functions (live_avatar_duel.rs:27, :87) begin with `self.refresh().await?`, and there is no `r` parameter.

The only refreshes in between are Ruby's own (`refresh` at :576, then `set_duel_deck_exp` → `duel_deck`). So the values differ only if another server wrote `exp` or `gems` (or `level` via `check_level_up`) during this one handler. Then Ruby adds to the stale value and overwrites the other write; Rust adds to the fresh one. The extra refresh also drops the Rust achievement-engine caches one step earlier, but the next Ruby refresh (`duel_deck`) drops them too before anything reads them. Real effect: lost-update behaviour in a race window only.

## (C) Residual gaps
- **`get_allocation_id` cost with `deck_index != current_deck`** (Quest, cost-allocated enemies). Ruby `current_cost` reads the current-deck object's cached `card_inventories` and `chara_card_slot_inventories` (no refresh, chara_card_deck.rb:393). If an earlier land in the same Quest session loaded them and the player then edited that deck in the Lobby, Ruby uses the old cost, while Rust `cost_of` (duel_load.rs:507) reads fresh rows. That can pick a different enemy deck. When the quest deck is the current deck, quest_controller:127's `cards` refreshes that object first, so the two agree. I did not trace how often `deck_index != current_deck` happens with the real client. LIKELY low.
- **Achievement `chara_card_deck_check` run by a non-Lobby avatar** (`achievement_check` with `no = false` on the Game, Quest or Raid `@avatar`). Ruby iterates the cached deck list, Rust the current one. They differ only after a Lobby deck create or delete during that other session. Deck contents are refreshed per deck, so they agree.
- **Raid, RaidData and Data `send_prf_info` sites other than the status reset.** The `deck_status` value in the `sc_resend_profound_inventory` packet can differ in the same way as R31B-2 (cached and fresh status). I treated this as part of R31B-2 and 04 #16.
- Not re-reported, already open: B30-1 (`decks_num` refresh) and its consequences, 04 #16 (the generic note, now made concrete by R31B-2), and r30 B30-2/B30-3.
- Out of this scope, but noticed while reading (likely covered by other rounds; I did not check):
  - environment-variable test aids in product code: `UNLIGHT_QUEST_FOE_DAMAGE` at quest.rs:413, and `UNLIGHT_WEAPON_SYNTHESIS_PLAYER`, `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER` and `UNLIGHT_COMBINE_SRAND` in combine.rs:1210-1382;
  - Match `bp: bp.unwrap_or(0)` (matching.rs:1031) where Ruby stores a nil `point`.

## Coverage stats
- Sites in scope: 44 rows, covering about 90 Ruby read sites/defs (deck, card, slot, item and part accessors in avatar.rb, chara_card_deck.rb and achievement.rb conditions, and controller reads in 7 controllers) and every Rust SQL read of the five tables plus every LiveAvatar `refresh()` (41 sites).
- Reviewed: all. Not found in Rust: none reachable. `item_list_str` and `item_state_list_str` with `r = true`, and `cs_update_current_deck_index` on RaidData, have no client caller.
- Findings: high 0, medium 2 (R31B-1; R31B-2, a known #16 with changed status), low 2 (R31B-3, R31B-4).
