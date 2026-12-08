# Round 9 / Area C: duel_load, combine, live_avatar*, (rb c0c9197 vs Ruby)

Scope: `git diff 1990ea3 rb` hunks in db/{combine, duel_load, live_avatar, live_avatar_duel, live_avatar_items, live_avatar_parts, live_avatar_profound, live_avatar_quest}.rs (62 hunks), plus the open items listed in the task. I read db/ev_chain.rs and `Achievements::fire` only to judge the new `push`/`push_vals`/`qpush_raising` call sites; I did not review the chain model itself (rule/context.rb, rule/event/event.rb were read to confirm it).
Blindness rules followed (no tests/, fixtures, tools/compare, tools/legacy, READMEs, commit messages; parity comments ignored). One incidental glance at the `#[cfg(test)]` block at the end of achievement.rs while reading `get_apology_items`; nothing from it is used.
Ruby paths are relative to app/server/src, Rust paths to server-rs/crates/unlight-server/src.

## (A) Earlier findings

| Finding | Status | Notes |
|---|---|---|
| r6 N5: `cpu_deck_id` raises "Record not found" on a stale `@@CPU_DECK` entry | **FIXED** | duel_load.rs:445-464 now keeps a `CpuDeckEntry {deck, invs}`. A kept deck stores the inventories that `check_CPU_deck` loaded at init; a created deck loads them at its first lookup (chara_card_deck.rb:243-279: `ret` from `create` never loaded the association). An entry is used while its cached inventories are non-empty, even when the row has been deleted. The raise moved to `load_deck` (duel_load.rs:259-263), where Ruby's `deck.cards` → `refresh` raises (`MultiDuel#initialize` rule/multi_duel.rb:45/62). `cpu_deck_card_inventories` (duel_load.rs:690-698) gives the kept object's cached rows to quest.rs:310 and to the raid `boss_name` (live_avatar_profound.rs:425), as `ai_chara_card_deck.card_inventories` / `boss_deck.card_inventories` do. (a)-(e) of N5 all re-traced: AI.init no longer raises, quest enemy 0 runs `land_clear`, raid returns the error codes first, a deck created in this process and then deleted elsewhere falls back to the name lookup. |
| r6 N6: negative level, `LEVEL_EXP_TABLE[-1]` | **CHANGED** | live_avatar_duel.rs:46/52 now use `ruby_index` for both tables. Residual: see F2 (INVITE_SUCC_LEVEL = 0 is now reachable from level -1). |
| r4 B3 residual: TG_OWN_CARD with a missing id passed as 0 (`level = 0` vs `level IS NULL`) | **FIXED for the apology path** / **STILL OPEN in quest `land_clear`** | achievement.rs:2675 passes missing apology fields as `Lit::Nil`, so `get_own_card(nil, ...)` filters `level IS NULL`. The quest-treasure analogue still converts a NULL `TreasureData.value` to 0 (F5). |
| r4 B5: quest `buy_item(shop, nil)` skips the `get_item(nil)` log | STILL OPEN | live_avatar_items.rs:289-300 (`buy_item_nil`) still writes no `[avatar.get_item] item_id:` line (avatar.rb:1764). Log only. |
| 03-F16/04-#19 `decks_num` refresh | STILL OPEN | `create_deck` unchanged. |
| 05-N3 nil `article_id` as 0 | STILL OPEN (unreachable) | unchanged. |
| Test hooks | STILL OPEN | combine.rs:1209-1236 (`UNLIGHT_WEAPON_*`), :1379 (`UNLIGHT_COMBINE_SRAND`), live_avatar_items.rs:949 (`UNLIGHT_HALLS_MUTATION_PLAYER`). |
| r8 panic census, rows in these files | nothing open | The only row in scope (live_avatar_quest.rs:784) is SAME. |

## (B) Changed hunks reviewed

Same as Ruby unless a finding below says otherwise:
- `push` → `Achievements::fire` (chain-aware), `push_vals` and `qpush_raising` (raise inside the chain). Every `self.push(...)?` / `qpush(...)?` site in the 8 files was checked against the Ruby order of `@event.xxx_event` vs `save_changes`/other side effects, because the push can now raise (`:return` chain, listened handler, nil `ret`). Checked and same: inc_ap_max / inc_friend_max / inc_part_max / reset_result / reset_bp (event before save_changes, avatar.rb:3500-3548), set_gems (save then event), set_exp / check_level_up, set_deck_exp events, use_coin, use_ticket / use_copy_tickets (per inventory, use then event), use_item (event then achievement check), start_sale (save, log, event), set_favorite_chara_id (event before `@lobby_chara_script_list = nil`), NOTICE_TYPE_INVITE_SUCC, part effects, vanish_part, combine / combine_weapon_passive_cnt_update, quest_map_clear / inc_quest_map_clear_num / inc_quest_clear_num (events before save), land_clear, quest_all_clear, send_quest, floor_count_up, resend_profound_inventory finish.
- live_avatar_items.rs: `NIL_CARD` binder rows; `coins` raises at a NULL card id (`COIN_CARD_ID <= nil`, avatar.rb:347); `use_coin` keeps NULL rows under a key no coin id uses (`nums[nil]`). `state != Some(ITEM_STATE_NOT_USE)` at both sites matches `it.state == ITEM_STATE_NOT_USE` (avatar.rb:1858, item_inventory.rb:60) for a nil state.
- live_avatar_profound.rs: `friend_pl_ids` keep nil from `other_id` (friend_link.rb:256-262, `nil == nil` true picks the related id) and join it as "" (avatar.rb:2692); boss inventories through the CPU deck cache.
- duel_load.rs: `initialize_cpu_decks` always stores `@@CPU_DECK[ccd.id] = ret` (no longer drops empty decks), inventories loaded for kept decks only; `load_deck` deleted-deck raise.
- live_avatar_duel.rs: ruby_index for LEVEL tables (F2 residual).
- combine.rs, live_avatar_parts.rs: `?` on push only.

## (C) Findings

### F1 (low-medium, CONFIRMED by code) Errors that Ruby raises inside an avatar event are raised before the event in Rust, so the context chain is not left stuck
Ruby's generated event method (rule/event/event.rb:453-470, 639-647; rule/context.rb:30-85) runs `event_start`, the function, then the finish handlers, and only then `event_finish`. A raise in the function or in a handler leaves the event in the avatar's context chain for the rest of the connection. After that, a later firing of the same event (once another event has turned the chain to `:return`) does not run the function and calls the handler with `ret = nil`, which raises again (`sc_xxx(*nil)` / `nil[0]`). Rust now models this (`ev_chain`) for `push_vals` and `qpush_raising`, but two Rust bail sites in this area raise before `fire`, so the chain stays idle:

- (a) **Quest `land_clear`, cost-allocated treasure with no matching cost condition.**
  - Ruby treasure_data.rb:91-108: `cost_conditions.each { ... return [...] }` falls through and returns `cost_conditions` itself. avatar.rb:3254-3255 then calls `get_treasures(trs[0], trs[2], trs[1])` (Array genre: no branch, a no-op) and `get_quest_treasure_event(*trs)`. That event raises inside itself: `get_quest_treasure(type,no,num)` gets the wrong argument count (ArgumentError), or with exactly 3 conditions the handler `sc_get_quest_treasure(*ret)` packs Arrays (TypeError). An empty `allocation_id` gives `trs = []` and `get_quest_treasure_event()` (ArgumentError) as well.
  - Rust live_avatar_quest.rs:1047-1049:
    ```rust
    let Some((tt, slot, value)) = trs else {
        anyhow::bail!("land_clear: no treasure allocation matched the deck cost")
    };
    ```
  - Trigger: a land with a TREASURE_ALLOC_TYPE_COST treasure while the avatar's **current** deck (not the quest deck; `avatar.chara_card_decks[avatar.current_deck].current_cost`) has a cost that no condition covers. With the shipped `1~55:x,…,76~:z` forms, that is cost 0, for example an empty current deck. Both sides raise on this land. Afterwards, on that Quest connection, every later `get_quest_treasure_event` raises in Ruby: the item is granted by `get_treasures` first, then the raise aborts `land_clear` and the rest of `cs_quest_next_land` (check_end_position, quest_all_clear, sc_quest_finish), and no `sc_get_quest_treasure` is sent. Rust sends the treasure packet and continues normally.
- (b) **`send_prf_info` with a NULL deck status.** live_avatar_profound.rs:152-155 bails before `push`. Ruby raises in the Raid/RaidData handler `sc_resend_profound_inventory(*ret)` (raid_controller.rb:260-262), so `send_profound_info_event` stays stuck, and later profound info sends on that connection raise in Ruby. Related, pre-existing: the other fields of that event (`data_id`, `state`, `map_id`, `pos_idx`, `copy_type`, `profound_id`, `deck_idx`, `chara_card_dmg_*`, `damage_count`, `inv_state`) are `n()`-ed to 0 and never raise, where Ruby's pack raises on nil.
- Fix direction: route these through the chain the way `qpush_raising` does, with `raises = true` (for (a), only when the Quest handler is registered).

### F2 (low, UNREACHABLE without negative levels) Level -1: Ruby calls `invite_succeed` at level 0, Rust does not
- Ruby avatar.rb:1509-1515:
  ```ruby
  self.level+=1
  self.save_changes
  @event.level_up_event if @event
  if INVITE_SUCC_LEVEL == self.level
    Player[self.player_id].invite_succeed(self.name)
  end
  ```
  INVITE_SUCC_LEVEL is 0 (constants/locale_constants.rb_sb:34).
- Rust live_avatar_duel.rs:68-70: `// INVITE_SUCC_LEVEL is 0 in the shipped locale: never reached here.` and no call.
- With the N6 fix, level -1 now levels up via `LEVEL_EXP_TABLE[-1]`. The new level is 0, so Ruby runs `invite_succeed` (items and notices to the inviters, InviteLog updates). Rust skips it. This needs `avatars.level = -1`.

### F3 (low, CONFIRMED, operator data) `exchange`: a NULL `require_chara_card_id` matches NULL binder cards in Ruby, but not in Rust since `NIL_CARD`
- Ruby avatar.rb:452-454 keys binder cards by `c.chara_card_id`, nil included. chara_card_requirement.rb:104-111: `down_req[r.require_chara_card_id] = r.require_num`, so a NULL requirement is keyed `nil` and counts `list[nil]`. avatar.rb:460-462 then pops and deletes those NULL-card inventories.
- Rust live_avatar_items.rs:1094-1096 keys NULL cards as `NIL_CARD` (i64::MIN), while `exchange_requirements` (:1076-1078) keys the requirement as `n(k)` = 0. So `nums[0]` (normally empty) is checked instead, and the exchange fails where Ruby succeeds (or consumes a real id-0 card). Before this round both sides were 0, so this mismatch is new with the `NIL_CARD` change. The log `CCID:#{k}` also prints "" in Ruby and 0 in Rust.
- Needs a `chara_card_requirements` row with NULL `require_chara_card_id` and binder inventories with NULL `chara_card_id`.

### F4 (low, CONFIRMED, NULL columns) Lobby items `reset_result` / `reset_bp`: a nil point/win/lose/draw does not raise in Rust
- Ruby avatar.rb:3531-3548: `@event.update_result_event` runs before `save_changes`. The function returns `[point, win, lose, draw]` (avatar.rb:5161-5163). The Lobby handler `sc_update_result(ret[0..3])` packs 4 ints (lobbycommand.rb:665-671), so a nil raises and the reset is not saved.
- Rust live_avatar_items.rs:565-567 / :578-580 use the plain `push` with `n(...)`, so nothing raises and the save runs. `update_check` already uses `push_vals(Ev::Result, ...)` for the same event (live_avatar.rs:592). These two sites should do the same.
- Needs NULL `avatars.point` (for reset_result) or a NULL win/lose/draw (for reset_bp). The columns have defaults.

### F5 (low, CONFIRMED, operator data; the quest form of the TG_OWN_CARD id=0 item) NULL `TreasureData` fields become 0 in `land_clear`
- Rust live_avatar_quest.rs:381: `Treasure { treasure_type: n(t), slot_type: n(s), value: n(v) }`. allocated_treasure (:1094) is the same.
- Ruby avatar.rb:3254 passes the nils through:
  - TG_OWN_CARD → `get_own_card(nil, 1)` → `[:level, nil]` → `level IS NULL`. Rust gives `level = 0`.
  - TG_GEM → `set_gems(nil)` → `gems += nil` raises. Rust adds 0.
  - TG_CHARA_CARD / TG_AVATAR_ITEM with a nil id → `CharaCard[nil]` / `AvatarItem[nil]`. Rust uses id 0.
  - In every case `get_quest_treasure_event` with a nil field makes `sc_get_quest_treasure` pack nil and raise, with the chain stuck as in F1. Rust sends `(tt, slot, 0)`.
  - A NULL `treasure_type` is nil in Ruby (no genre, then the event raises). In Rust it is 0 (TG_NONE?) and sends the packet.

### F6 (low, init-time edge, pre-existing) `initialize_cpu_decks` skips `deck.cards_id` when the CPU data's chara_card_id is ""
- Ruby chara_card_deck.rb:282-287: `deck.cards_id == cpudata.chara_cards_id && ...` evaluates `deck.cards_id` first. That is `refresh`, the inventories sort, and the `a.positon = 2` NoMethodError for two or more nil positions.
- Rust duel_load.rs:597-606: `None => false` when the field is empty (Ruby's 1001 Integer) and never reads the deck, so that raise cannot happen. A nil field raises "split" in Rust before the deck is read, where Ruby would raise the deck's own error first (message only).
- Needs an existing `Monster: <id>` deck with nil positions and an empty `chara_card_id`.

## Not counted
- Ruby 2.7 FrozenError behaviour: nothing new in these hunks.
- The chain model itself (ev_chain.rs: the listener tables, `:return` handling, the generic "undefined method `[]'" message where Ruby gets ArgumentError/TypeError) belongs to the achievement/event area. The messages differ, but the raise points match.

## Coverage
- Changed hunks in scope: combine 2, duel_load 4, live_avatar 4, live_avatar_duel 6, live_avatar_items 16, live_avatar_parts 4, live_avatar_profound 5, live_avatar_quest 21. Total 62, all reviewed (100%).
- Earlier items rechecked: 8 (N5 FIXED; N6 CHANGED → F2; TG_OWN_CARD apology FIXED, quest form open → F5; B5, decks_num, 05-N3 and the test hooks STILL OPEN; r8 census nothing open).
- New findings: 6. Low-medium: 1 (F1). Low: 5 (F2 unreachable, F3, F4, F5, F6).
