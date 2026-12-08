# Round 30 B: deck editing and card inventory, end to end

Scope: the deck and card lists sent at login, creating, deleting and renaming decks, changing the current deck, moving chara/event/weapon cards between the binder and decks, equipping weapons (synthesized ones included), deck experience and level, getting cards into the binder, and every packet, cache write and DB write on these paths.

Left out as the task says: achievements, raid rewards, shop/lottery, weapon synthesis pricing, and card copy/exchange (round 27). The `exchange`/`delete_from_deck` card removal is the only "discard" there is. The Ruby code has no sell or discard command for cards.

Method:
- I followed each client command through controller → Avatar → CharaCardDeck / CardInventory / CharaCardSlotInventory → Sequel (4.49.0 source in `scratchpad/gems/src`).
- On the Rust side I followed services/{lobby,data,raid,raid_data}.rs → db/{live_avatar,avatar,live_avatar_items,live_avatar_duel,live_avatar_money,achievement,card_cache}.rs.
- I paid special attention to Sequel association caches, i.e. which `refresh` drops what, and to the reciprocal add/remove done by `_set_associated_object`.
- I checked library behaviour with Ruby 2.7.8 where it mattered: `String#==` across encodings, and the `DECK_LEVEL_EXP_TABLE` equality.

## (A) Sites traced

| # | Ruby site | Rust site | status |
|---|---|---|---|
| 1 | lobby_controller `cs_update_card_inventory_info` :38 (CACHE set/delete, `sc_error_no`, finish packet, raise leaves the key) | lobby.rs:669 + `set_updating` :116 | same |
| 2 | `cs_update_slot_card_inventory_info` :57 (failure packet positional order, deck index of binder) | lobby.rs:685 | same |
| 3 | `cs_inventory_update_check` :73 | lobby.rs:731 | same |
| 4 | `cs_update_deck_name` :111 → avatar.rb `update_deck_name` :1136 | lobby.rs:917, live_avatar.rs:405 | **DIFF B30-2** (same non-ASCII name) |
| 5 | `cs_create_deck` :116 (empty) | lobby.rs:601 | same |
| 6 | `cs_delete_deck` :120 → `delete_deck` :1317 → CharaCardDeck `before_destroy` (cached card_inventories moved to the binder, slot inventories left on the deleted deck id, `refresh`, transaction) | lobby.rs:918, live_avatar.rs:427/838 | same (stale-cache move reproduced) |
| 7 | `cs_update_current_deck_index` :126 → `update_current_deck_index` :1266 | lobby.rs:924, live_avatar.rs:396 | same |
| 8 | raid_controller :171 / raid_data_controller :89 `cs_update_current_deck_index` (echo the index sent) | raid.rs:1121, raid_data.rs:204 | same |
| 9 | `cs_deck_max_check` :619 → `get_all_deck_num_include_payment_log` :2556 → `decks_num` :613 | lobby.rs:1117, live_avatar.rs:443/449 | **DIFF B30-1** |
| 10 | `cs_update_deck_info` :15 | – | dead (not in lobbycommand.rb RECEIVE_COMMANDS) |
| 11 | `update_chara_card_deck` :1338 (cached `>3` check, `inventories_list` refresh, `chara_card_check`, reciprocal push, `save_changes`, recursive `removed_deck_remain_card_update` / `position_list_card`) | live_avatar.rs:978 | same |
| 12 | `update_slot_card_deck` :1373 (two refreshes, `slot_inventories_list` cache load, `slot_check`, success/failure saves, reciprocal push to target or binder) | live_avatar.rs:1048 | same, except **B30-3** (unknown inv id) |
| 13 | CharaCardDeck `slot_check` (weapon/event/equip, `*3` and `*2` limits, exact-max exemption, colour check never fails, equip always raises, negative pos) | live_avatar.rs:1136, avatar.rs:489 | same |
| 14 | `weapon_cards` / `event_cards` / `equip_cards` (sort by card_position, nil card_position raise, combined weapon pushes the slot, `nil > 0` raise) | live_avatar.rs:892 `slot_cards` | same |
| 15 | `cards(r)` / `chara_card_check` / `same_person?` / `parent_id` | live_avatar.rs:959, avatar.rs:224-236, 274 | same |
| 16 | WeaponCard `check_using_chara` / `restriction_charas` (memcache key `weapon_card:restricrt:id`) | card_cache.rs:32 | same (split edge, known #9) |
| 17 | data_controller `do_login` → `deck_clean_up_all` / `deck_clean_up` / `deck_reset` (5 checks, all slots checked, raise exits login, reciprocal removal, binder lazy load) | data.rs:114, avatar.rs:409 | same (H5 is fixed) |
| 18 | `get_avatar_info_set` deck/card/slot fields (decks_num, 7 deck lists, cards_num, 4 card lists, slots_num, 8 slot lists incl. combine data) | avatar.rs:984 `info_set` | same |
| 19 | CharaCardDeck `current_cost` / `current_chara_cost` (rem cap 2, integer division, empty costs) | avatar.rs:897/943 | same (NULL `deck_cost`/`card_cost` edges known from r16) |
| 20 | slot inventory `combined?`, `combine_param1_upper/lower`, `deck_cost` | avatar.rs:123-133, 923 | same |
| 21 | `update_check` :1463 (stale `tmp_*`, deck level/exp read, unconditional get_deck_exp / deck_level_up events, each `duel_deck` refreshing) | live_avatar.rs:579 | same |
| 22 | `set_duel_deck_exp` / `set_deck_exp` :1520 / CharaCardDeck `set_deck_exp` / `check_deck_level_up` (Float truncation on assignment, save only when changed, level loop on the awarded object, events read `duel_deck`) | live_avatar_duel.rs:98 | same |
| 23 | callers game_controller :189, quest_controller :586/:631, raid_controller :591, reward.rb :210 | game.rs:835, quest.rs:730, raid.rs:950, live_avatar_duel.rs:268 | same (quest's two call sites share one Rust site, same args) |
| 24 | `create_deck` :1274 (name from `decks_num`, level loop raising past the table end, insert columns, `chara_card_decks <<`, list placement, `deck_get_event` with `current_cost`) | live_avatar_items.rs:615 | DIFF through `decks_num`: **B30-1** |
| 25 | AvatarItem `get_new_deck` :929 / `use_item` :1852 | live_avatar_items.rs:603/432 | same |
| 26 | `real_money_item_to_item` RMI_TYPE_DECK / `real_money_deck_set_all_cards` (one list reused for every deck of `num`) | live_avatar_money.rs:373/420 | same except B30-1 |
| 27 | `get_slot_card` :1793 / `get_chara_card` :1830 (binder insert columns, event order, weapon record flag) | achievement.rs:2492/2528/2840 | same |
| 28 | CardInventory / CharaCardDeck / slot `before_create`/`before_save` (updated_at only, created_at absent on slots) | the insert/update SQL in the above | same |
| 29 | Avatar.regist deck/binder/event-card creation | regist.rs:237 | same |
| 30 | event → packet mapping (`sc_get_deck_exp`, `sc_deck_level_up`, `sc_create_deck_success` field order, `sc_get_slot_card`, `sc_get_chara_card`) | lobby.rs:236-300 | same |
| 31 | match_controller `add_quickmatch_list` / `get_cpu_room` deck cost (cross-check that edits are visible: the preceding `duel_deck` calls refresh) | matching.rs:1017/1490 | same |
| 32 | `DECK_LEVEL_EXP_TABLE` (151 entries) | deck_level_exp.in | identical (checked by eval) |

Sites traced: 32 rows, covering about 75 Ruby methods and hooks.

## (B) Findings

### B30-1 [medium, CONFIRMED code difference; reachable with normal client commands, LIKELY in practice] `decks_num` refreshes the avatar in Rust but not in Ruby

- Ruby avatar.rb:613:
  ```ruby
  def decks_num
    self.chara_card_decks.size
  end
  ```
  It has no `refresh`. Its callers are `get_all_deck_num_include_payment_log` (:2557, reached from `cs_deck_max_check`) and `create_deck` (:1276).
- Rust live_avatar.rs:442-446:
  ```rust
  /// `decks_num` (refreshes first).
  pub async fn decks_num(&mut self) -> anyhow::Result<i64> {
      self.refresh().await?;
      Ok(self.decks().await?.len() as i64)
  }
  ```
  `refresh` reloads `self.row` and drops the deck, notice, profound-inventory and achievement-engine caches (`apply_refresh`, live_avatar.rs:267).
- Effect: the Lobby `@avatar` row is stale whenever another server process (Game, Quest, Raid, RaidData) changed the avatar since the Lobby last refreshed it. After `cs_deck_max_check`, or a real-money deck delivery through `cs_real_money_item_result_check` → `create_deck`, Rust holds a fresh row and fresh caches, while Ruby keeps the stale ones. Later Lobby commands that compare against the cached row then differ:
  1. **Packets.** The flow is: a duel or quest in another server changes exp/gems/level/win; back in the Lobby the client sends `cs_deck_max_check`, then `cs_avatar_update_check`.
     - Ruby `update_check` (:1463) takes `tmp_exp`/`tmp_gems`/`tmp_level`/win/lose/draw/point from the stale cached row. After `energy_recovery_check` refreshes, it sends `sc_get_exp`, `sc_update_gems`, `sc_level_up` and `sc_update_result`.
     - Rust `update_check` (live_avatar.rs:580) snapshots `self.row`, which the deck-max refresh already made fresh, so none of those four packets is sent.
  2. **DB.** The Raid or RaidData server changes `current_deck` (raid_controller :171). Back in the Lobby, the client sends `cs_deck_max_check`, then `cs_update_current_deck_index(X)`, where X is the Lobby's stale cached value.
     - Ruby `self.current_deck = X` equals the cached value, so `save_changes` writes nothing and the DB keeps the Raid choice.
     - Rust compares with the refreshed row and writes X.
  3. The achievement-engine caches (achievement_inventories, notice) are dropped in Rust only, so a later `achievement_check` or `get_notice` in the same session reads fresh rows where Ruby uses cached objects.
- The deck count and deck name themselves are the same in both, because only the Lobby creates or deletes decks.
- `use_item` → `get_new_deck` is not affected: `use_item` already refreshes at its start in both versions, and nothing changes in between.

### B30-2 [low, CONFIRMED] Renaming a deck to its current non-ASCII name: Ruby writes the row, Rust skips the write

- Ruby avatar.rb:1136-1140: `chara_card_decks[index].name = name; self.chara_card_decks[index].save_changes`.
  - The packet String is a slice of the ASCII-8BIT receive buffer (command.rb:154/`type_rec_res`). The DB value is UTF-8.
  - Sequel `[]=` (base.rb:1467) marks the column changed when `v != c`. Ruby 2.7.8 `"\xE3\x83\x87".b == "デ"` is `false`, which I checked by running it.
  - So resubmitting the same Japanese name runs `UPDATE chara_card_decks SET name=..., updated_at=...`.
- Rust live_avatar.rs:409: `if d.name.as_deref() != Some(name) { ... UPDATE ... }` compares the text, so it writes nothing.
- Trigger: the client sends `cs_update_deck_name` with the unchanged name of a deck whose name contains a non-ASCII character. Only `updated_at` (and the encoding of the in-memory name) differ. An ASCII name, or a second identical rename in Ruby (the cached value is binary by then), gives no difference.

### B30-3 [low, CONFIRMED code difference, crafted packet only] `cs_update_slot_card_inventory_info` with an inventory id that does not exist

- Ruby avatar.rb:1378-1379: `a = CharaCardSlotInventory[inv_id]; if a && slot_inventories_list.include?(inv_id)`. A nil `a` short-circuits, so there is no second `refresh` and no slot-inventory load, and it raises "wrong card inventory id". The decks' `chara_card_slot_inventories` stay unloaded and load lazily at their next use.
- Rust live_avatar.rs:1069-1086 always runs the second `refresh` and stores a snapshot of every deck's slot rows in `DeckRow.slots` (`deck_slot_full_rows`) before `bail!("wrong card inventory id")`.
- Effect: the next `cs_request_combine` reads the binder's slot cache (combine.rs:1316).
  - Ruby loads it from the DB at that point.
  - Rust uses the snapshot from the failed call.
  - If another process added a weapon to the binder in between (a Quest/Raid reward, or Data's apology items), Ruby can use it as a material, while Rust returns `[false,0,0]` for it. Order and contents are otherwise the same.
- This needs a modified client and a concurrent change, so it is low.

### Data-only notes (not counted as findings)
- `deck_clean_up` kind check (avatar.rs:420): `cs[0].kind.unwrap_or(0)` treats a NULL `chara_cards.kind` as CC_KIND_CHARA (0). Ruby's `case nil` matches none of the listed kinds and resets the deck. `kind` has `:default => 0` in chara_card.rb:50, so this is UNREACHABLE with shipped data. It belongs to the r16 NULL family.
- A Ruby real-money deck with `rmi.num > 1` reuses one `list` (both versions). In Ruby, the first deck object keeps stale `card_inventories` (loaded by `current_cost`) after the second `create_deck` moves those cards. In Rust, the second `create_deck` refreshes through B30-1, so a `cs_delete_deck` of the first deck before any refresh moves those cards to the binder in Ruby only. The root cause is B30-1. It needs operator data (no `real_money_items` data in the repo).

## (C) Residual gaps
- Known open findings in this area that I did not re-report: 06 #1/M14 (negative `deck_position` in duel load), #6 (`Slot::save` writes all columns), #8 (`deck_card_ids` missing-card filter), #9 (`|` split), #10, M11 (now emulated through `DeckRow.slots`; I checked the binder cache bookkeeping in `update_slot_card_deck` against Sequel's reciprocal add/remove and found it equal apart from B30-3), R27A-1/2.
- Sort stability: `slot_cards` and the deck card sorts assume Ruby's `sort` keeps equal keys in order (the same premise as the overall SUMMARY).
- I did not re-verify in depth: the Data login steps between `deck_clean_up_all` and `info_set` (`quest_all_out`, apology items), which r9 C reviewed; how faithful the LiveAvatar cache is for the Raid server's `update_current_deck_index` (it depends on every earlier Raid command's refresh pattern); and the duel-side use of deck contents (duel_load, reviewed in 06/r9).
- Real-money flows depend on `payment_logs`/`real_money_items` operator data, which is not in the repo.

## Coverage stats
- Ruby defs and hooks on the flow: about 75 (32 site rows). Reviewed: all. Not found in Rust: `cs_update_deck_info` (dead: not in the protocol), plus the dead helpers already listed in 06 (`move_all_slot_inventory`, `deck_max_check`, `cost_max_check`, `cards_invalid?`, `invaid_slot_card_check`, `current_level`).
- Findings: high 0, medium 1 (B30-1), low 2 (B30-2, B30-3).
