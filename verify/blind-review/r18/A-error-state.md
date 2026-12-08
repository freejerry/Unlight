# Round 18 A: error paths and partial state

Tree: `rb` (rust-backend 52236e9). Ruby: app/server/src. Read only. I followed the blindness rules and ignored parity claims in Rust comments.

The question for every handler: when a statement raises mid-handler, what state is left?
- **Ruby:** rows already saved, in-memory model attributes, instance variables, packets already `send_data`'d, listeners, MultiDuel registration.
- **Rust:** the same, or are the side effects deferred, batched, or held in a copy?

r7 F1–F8 are not repeated here.

## (A) Sites traced

### A1. Rust failure mechanics checked first

| Mechanism | Rust | Equal to Ruby on error? |
|---|---|---|
| Packets queued by a handler before the error | net.rs keeps `pending` and flushes it. Lobby (lobby.rs:762-769), Quest (quest.rs:1139-1166), Raid and RaidData flush avatar events on `Err`. Match `Out` is delivered after `r` whatever it is (matching.rs:1653 `deliver` before `r`; leave 1806). Watch `out` is sent before `r?` (watch.rs:1454-1462, 1747-1752). RaidData `update_boss_hp` streams through `emit`. | yes |
| Data: achievement events | `send_achievement_events` runs only after `get_apology_items` / `achievement_check` return Ok (data.rs:112-125). Events queued before a raise inside them are dropped. | no, DB-error only (see C) |
| Avatar row: two copies (LiveAvatar.row and the achievement engine's `pending_row` / `mem_row`), merged only by `sync()` | live_avatar.rs:279-307, achievement.rs:890-898 | **no → finding E1** |
| Sequel dirty columns after a failed `save_changes` (validation failure keeps `changed_columns`; a DB error clears them first, base.rb:2246) | Rust writes only the columns passed to `save`. | Checked the avatar setters (set_favorite_chara_id, update_current_deck_index, pay, update_deck_name). Memory is set before the save, as in Ruby. A residual dirty column needs a validation failure, and then every save of that avatar fails in both versions. No difference. |

### A2. Handlers traced (raise sites against prior side effects)

- **Lobby** (lobby.rs:496-1170 against lobby_controller.rb, all 50 handlers):
  - update_card_inventory_info / update_slot_card_inventory_info: the cache flag is set before the raise and the finish packet is skipped in both. Same.
  - create_avatar: same, including `events_off`.
  - delete_deck, update_current_deck_index, favorite_chara_id (nil save then raise), draw_lot (lot log before the nil-pack raise), buy_* / buy_part / pay ordering, use_item, part_drop, copy_card: same.
  - clamps_click (flag set per item before the next item's raise): same.
  - infection serial (presents, packet, then the `s` NameError): same.
  - get_notice_selectable_item (notice cleared and earlier treasures given before the `item[0]` raise): same DB state, but see E1.
- **Data:** do_login (data.rs:93-135): see E3. Also other_avatar_info, get_profound, create_avatar_success and leave/unbind.
- **Match:** command wrapper, cs_add_quickmatch_list, cs_create_room, normal_join / cpu_join / cpu_quickmatch_join. The room joins, broadcasts, `@match_log` and the achievement checks happen in the same order. Also room_friend_check and leave (st.conns removal after a do_logout error; see C).
- **Game:**
  - match_start (game.rs:821-1040): `@duel` / `@opponent_player.duel` are set before do_determine_session, as in Ruby. `start_match` comes before `three_to_three_duel`. The watch record comes after the engine start.
  - duel_finish_handler / finish_reward (game.rs:640-818): AP use, set_reward, exp, gems and the record checks run in Ruby order.
- **Quest:**
  - cs_quest_next_land / start_quest_duel (quest.rs:264-330, 375-500): see E2.
  - duel_finish_handler (quest.rs:563-676): `@duel = nil` first, world restore on the bonus-check error, reward_event before land_clear. Same.
  - quest_start, quest_abort, quest_delete, use_item.
- **Raid:**
  - boss_duel_start (raid.rs:748-865): `@prf_inv` / `@boss_name` / `@get_log_id` are set before MultiDuel. The world is set before `three_to_three_duel`. `profound_duel_start` (AP) is skipped when the start step fails, as in Ruby.
  - duel_finish_handler.
- **RaidData:** update_boss_hp (packets streamed; a raise mid-loop leaves the earlier `sc_send_boss_damage` sent, as in Ruby), give_up, check_profound_reward.
- **Watch:**
  - cs_watch_start (watch.rs:1467-1640): see E4.
  - duel_update / all_duel_update (packets kept on error).
  - cs_watch_cancel.
- **Auth:** begin_auth (auth_on before the verifier raise, @salt/@rnd/@c_pub kept, @pub not set), cert (auth_cert sent, login, push-out, regist_connection skipped on error), push_out. Same.
- **Chat:** channel_in (channel_all_out before the insert; ids are unsigned, so `channel_list[-n]` cannot occur), message loops. Same.

## (B) Findings (client-reachable first)

### E1. A raise inside a Lobby/Quest/Raid avatar command after the achievement engine changed the avatar leaves Rust's `LiveAvatar.row` stale, and a later purchase writes a gem total that drops the granted gems
Severity: MEDIUM. Confidence: CONFIRMED in code; LIKELY as a play trigger.

**Ruby.** Every path works on the single `@avatar` object. For example, `get_treasures(TG_GEM, ...)` → `set_gems`:
```ruby
refresh; self.gems += i; save_changes
```
The in-memory `@avatar.gems` is current even when the command raises a line later.

**Rust.** The achievement engine keeps its own copy:
- `set_gems` (achievement.rs:2320-2340) refreshes into `self.pending_row`, writes the DB and updates `pending_row.gems`.
- `LiveAvatar.row` gets that copy only in `sync()` (live_avatar.rs:289-307), which callers run at the **end** of the method. For example, live_avatar_money.rs:610 `self.sync().await` at the end of `get_notice_selectable_item`.
- When a raise comes between the two, nobody syncs:
  - `LiveAvatar.row` keeps the old values.
  - `ach.refreshed = true` and the old `pending_row` stay behind. `apply_refresh` clears them only on the next `LiveAvatar::refresh`.

**Client-reachable trigger** (lobby.rs:1160 → live_avatar_money.rs:566-611 against avatar.rb:4713-4735). The client sends `cs_get_notice_selectable_item` with args `"<a1>,0,<a2>,-100"` while it holds two selectable-item notices. The first notice's achievement offers gems (TG_GEM).
- Iteration 1 grants the gems. In Rust they are written to the DB and to `pending_row`.
- Iteration 2: `item_set[-100]` is nil, and `item[0]` raises in both versions. Rust's error is at live_avatar_money.rs:595.
- Then the client sends `cs_avatar_buy_chara_card` (or `buy_slot_card`).

**What the purchase does.** Ruby avatar.rb:2515-2530 and Rust live_avatar_items.rs:235-284 both read the in-memory gems first, before `coins` refreshes, and later save `gems = left`.
- Ruby: `left = (old + granted) - price`.
- Rust (live_avatar_items.rs:255 `let gems = self.row.gems`): `left = old - price`. `pay` (live_avatar_items.rs:224-229) then writes that value.

**Consequences:**
- (a) The DB loses the granted gems.
- (b) A purchase that only the granted gems would cover gets `sc_error_no(ERROR_GEM_DEFICIT)` in Rust. Ruby completes it.
- (c) The next `cs_avatar_update_check` (live_avatar.rs:568-582) compares the stale row with the DB and sends an extra `sc_update_gems`. Ruby sends none, because its object is already current.

**Second effect of the leftover `pending_row`.** A later command that calls `ach_live()` and `sync()` without a LiveAvatar refresh (for example `cs_achievement_clear_check`):
- evaluates the records against that old row (achievement.rs:923 prefers `pending_row` while `refreshed`);
- then copies it over `LiveAvatar.row`, which reverts in-memory columns set in between, such as `favorite_chara_id` or `current_deck`.

  After that, `set_favorite_chara_id(old)` or `update_current_deck_index(old)` compares against the reverted value and skips the save (live_avatar.rs:388, 663). The DB keeps the newer value, while Ruby writes the requested one.

**Other triggers of the same mechanism:** any raise after a treasure or record grant within one command. For example:
- `get_notice_selectable_item` naming a deleted achievement (live_avatar_money.rs:589);
- a later item of `clamps_click` whose name lookup fails (live_avatar_money.rs:548);
- `rookie_present` failures.

**Suggested fix:** call `sync()` on the error path too, or apply `pending_row` before reading `row` in `buy`.

### E2. Quest: a raise after `MultiDuel.new` in `cs_quest_next_land` leaves Ruby's `@duel` set; Rust keeps no duel
Severity: MEDIUM-LOW (data or engine trigger). Confidence: CONFIRMED in code.

**Ruby** quest_controller.rb:159-205:
```ruby
@duel = MultiDuel.new(...)          # also @@current_list << self (multi_duel.rb:99)
do_determine_session(...)           # CharaCard[..].parent_id, DialogueWeight::quest_start_dialogue, sc_determine_session
set_duel_handler(0, RULE_3VS3)
sc_three_to_three_duel_start(...)
@duel.three_to_three_duel
```

**Rust** quest.rs:457-499. The `World` is built into a local `w`. Then `sc_determine_session`, `set_duel_handler`, `sc_three_to_three_duel_start` and `w.ev(three_to_three_duel)` run, and only then:
```rust
let old = conn.world.replace(w);
...
conn.duel_on = true;
```
These raise in both versions before the duel starts:
- `chara_card_parent_id` (quest.rs:461-462);
- `quest_start_dialogue` → `content` "undefined method `content' for nil" (dialogue.rs:29) when a `dialogue_weights` row names a missing Dialogue;
- the nil-content `force_encoding` bail (quest.rs:465);
- an engine panic in `three_to_three_duel` (quest.rs:489).

On such a raise, Rust drops `w` and leaves `duel_on` false.

**Client-visible consequences:**
- **Ruby** keeps `@duel`. Every later `cs_quest_next_land` logs `FAIL!! @duel is not null!!` and returns (quest_controller.rb:117-120), so the player is stuck on that land until relogin. `do_logout` then runs the `@duel` destruct and sends `sc_error_no(ERROR_GAME_QUIT)` (quest_controller.rb:567-574).
- **Rust** (quest.rs:265-268 sees `duel_on == false`):
  - lets the player send `cs_quest_next_land` again, which re-runs `next_land`: AP, progress and the related events;
  - sends no `ERROR_GAME_QUIT` at logout.
- `@current_no`, `@current_inv_id` and `@current_deck_index` were set in both versions before the raise (quest.rs:288-290).

Game (game.rs:925-934, 983-994) and Raid (raid.rs:839) store the duel before the determine-session and engine-start steps, as Ruby does, so only Quest differs.

### E3. Data: a raise in `do_login` between `@avatar =` and `regist_avatar_event` is treated as "events registered" in Rust
Severity: LOW. Confidence: CONFIRMED in code. Trigger: DB error only.

- **Ruby** data_controller.rb:226-232:
  1. `@avatar = @player.avatars[0]`
  2. `deck_clean_up_all`, `quest_all_out`, `set_one_day_sale_start_check`
  3. `regist_avatar_event`, which calls `@avatar.init`

  A raise in step 2 leaves `@avatar` without `@event`. The next `logout` / unbind then raises in `remove_all_event_listener` after `delete_connection`, skipping `@player = nil` and `close_connection` on the `Logout` command path.
- **Rust** data.rs:104-105 sets `conn.avatar = Some(avatar)` and `conn.avatar_without_events = false` **before** `deck_clean_up_all` / `quest_all_out` (data.rs:107-108). A raise there leaves the flag false, so `leave` (data.rs:455-474) takes the normal path: `[LogOut]` log, player cleared, connection closed.
- Rust already models this exact state for `cs_create_avatar_success` (data.rs:258). The fix is to set the flag to `true` before step 2 and to `false` after it.

### E4. Watch: a raise in `do_determine_session` leaves Ruby's `@duel` set; Rust's viewer has no duel, so `cs_watch_cancel` answers differently
Severity: LOW. Confidence: CONFIRMED in code.

- **Ruby** watch_controller.rb:57-176: `@duel = MultiDuel.new(...)` comes before `do_determine_session`. That method calls `CharaCard::duel_start_dialogue`, which raises on `nil.rarity` for an empty id string, on a nil card level, and in `sc_determine_session` on nil content.
- **Rust** watch.rs:1571-1600 sets `v.duel = Some(LocalDuel{..})` only after `sc_determine_session` and `sc_three_to_three_duel_start`.
- **Trigger: a CPU 1vs1 match being watched.**
  - Ruby uses `AI.player.current_avatar.duel_deck_mask_cards_id_str`. With a CPU player that has no avatar (or a nil `current_deck`), `duel_deck` raises.
  - Rust's equivalent is watch.rs:1566-1572 → `duel_deck` bail (watch.rs:1387) or `""` → dialogue.rs:185 bail.
  - Both raise after the duel object exists.
  - Also a duelist whose current deck is empty at watch start.
- **Consequence.** A following `cs_watch_cancel`:
  - **Ruby:** `@duel != nil`, so it sends nothing (watch_controller.rb:186-192).
  - **Rust** (watch.rs:1754-1759): `v.duel.is_none()`, so it sends `sc_watch_cancel`.
- Nothing else differs: no packets of that start go out in either version, and the viewer is not registered as an audience in either.

## (C) Residual gaps and lower-confidence notes

- **Data `send_achievement_events` batching** (data.rs:112-125). Events from `get_apology_items` or the login `achievement_check` that were queued before a raise inside them are dropped. Ruby sent each one from its listener. This needs a DB error mid-check: LOW, not listed as a finding.
- **Match `leave`.** After an error in do_logout, Rust still removes `st.conns[pid]` for this connection (matching.rs:1807-1809), while the session player stays set, as in Ruby. Ruby keeps `@match` / `@opponent_player` / `@match_log` on the still-open connection object. Reachable only through a DB or room-data error inside `room_exit`; I did not trace what later commands see.
- **Engine-internal partial state** (feat/passive bodies raising mid-effect) is out of scope. r7 F1–F5 cover the routing; I did not walk individual engine statements.
- **Sequel residual `changed_columns` after a validation failure.** Equal in practice: when an avatar's uniqueness or UTF-8 validation fails, every save fails in both versions. I did not check non-avatar models with validations.
- **Not traced statement by statement:** GlobalChat help / profound timers (r7 F8 covers the loop), RaidChat, RaidRank.

## Counts

| Severity | Findings |
|---|---|
| Medium | 1 (E1) |
| Medium-low | 1 (E2) |
| Low | 2 (E3, E4) |

Handlers traced:
- every Lobby, Data, Match, Quest, Raid, RaidData, Watch and Auth command handler;
- the Game match_start and finish paths;
- the Chat channel paths;
- the shared LiveAvatar / achievement-engine state mechanics.

All findings are new relative to r1–r17.
