# Round 38 / A: duel side, side effects before a raise

Tree: branch `rb` = bbea24e (read only). Ruby: app/server/src. Rust: server-rs/crates/unlight-server/src.
Blindness rules followed. I read earlier reports only to skip known items: r36 R1 (battle result and trap gsub), r7 F1-F6, r10, M13, and r7 N1 (FrozenError, excluded).

Ruby model used throughout:
- `sc_*` methods pack each argument and then call `send_data`. So `[nil].pack('c')` and `[nil].pack('N')` raise TypeError **inside the handler**, before the frame goes out (command.rb:166-182).
- Frames already sent stay sent.
- The raise stops the remaining finish listeners of that event and leaves the event's context entry `:active` (`event_finish` is skipped, event.rb:390-412).

Rust model:
- duel_ctrl handlers queue `(name, Vec<Value>)`.
- `val()` panics at handler time only for non-finite floats and for arrays/cards/objects (duel_ctrl.rs:121-135).
- A `Value::Nil`, String or Boolean that reaches an int/char field panics only later, in `encode_named` (unlight-protocol wire.rs:256-274). That runs inside each server's `pump`, after the whole engine step has finished.

## (A) Raising sites checked

| # | Ruby site (file:line) | Reachable input | Rust site | Verdict |
|---|---|---|---|---|
| 1 | duel_controller.rb:506 determine-move gsub (after both sends, before `set_cache_act_command`) | avatar name containing `\k<..>` | duel_ctrl.rs:1066-1087, `watch_name` after the sends, before `rec` | same |
| 2 | :639 battle-result gsub (first statement) | same | :1128-1141 | known r36 R1, unchanged |
| 3 | :1187-1213 trap gsub (between message and `sc_entrant_trap_action_event`) | same | :1375-1386 | known r36 R1, unchanged |
| 4 | :1313/:1323 buff-on gsub (after `sc_buff_on_event` and the state message) | same | :1441-1457 | same |
| 5 | `force_encoding` on the AI's frozen name (:506/:639/:1313) | AI duels | – | excluded (FrozenError) |
| 6 | :1544 `ret[0][0].join` in candidate list | nil first candidate | :965-975 `j(0)` gives "" | unreachable: `get_candidate` never returns nil (`HIGH_LOW_EVENT_REWARD_ENABLE` off; a nil `w[:item]` needs operator data) |
| 7 | :1576 `r[1][0]` in the `reward_finish_handler` log line, after `sc_reward_final_result`, before `@reward = nil` | win_num past the candidate list | :1006-1041 logs an error and keeps `reward` (no `MSG_REWARD_DONE`) | same observable state (packets, `@reward` kept, later `cs_result_*` see `finished`). Only the log line differs: Ruby's error comes from do_command's rescue. Not counted. |
| 8 | :1571 `target.final_result` nil → `r[1]` | – | :1009 `expect` (first statement, before any send) | same |
| 9 | `sc_*` pack of nil in an int/char field from engine values (every entrant/action handler) | truncated client packets (index/table/dir missing) → nil passes through `move_card_add`/`move_card_remove`/`card_rotate`/`set_direction` | encode-time panic in `pump` | **DIFF: F1** |
| 10 | :1584 `set_cache_act_command` → CACHE.set raising | memcached down | duel_ctrl.rs:248-272 writes inside the handler when `watch_slot` is set; offline marker in game.rs:505-543 | r7 F4, now modelled. Same |
| 11 | :529-531 `current_chara_card.id`, `current_weapon_bonus.join` | – | :895-918 | no raise is reachable |
| 12 | :1028 `ret.force_encoding` (special/attribute message) | message key missing from SPECIAL_MESSAGE_SET | :1331-1335 `val(Nil)` into a String field panics at encode | unreachable: every key used in chara_card.rb exists in locale_constants.rb_sb (checked all `RED_PEMEGRANTE_*`, `DREAM_STICK_*`, `WANDERING_FEATHER_*`, `EX_THIRTEEN_EYES`, `THIRD_STEP`). Same mechanism as F1. |
| 13 | `cs_avatar_use_item` (:122-133): `e > 0` on `false`, after `@reward.update` | item_no with no ITEM_EFFECTS entry (M10) | game.rs:1355 and quest.rs:858 `check_use_item_false` after `reward_update`, **before `pump`** | Rust does not send the update's frames before raising. In reachable reward states `update` alone produces no frames (every suspended phase waits for a goal the update cannot meet), so not counted |
| 14 | `ItemInventory[inv_id].avatar_item_id` log after a successful use | row deleted between use and log | game.rs:1364, quest.rs:864 | same |
| 15 | entrant.rb:583 `move(nil)`: STAY heal / CHARA_CHANGE flags, then `i.abs` raises | truncated `cs_move_done` | entrant.rs:909-927, the same order | same |
| 16 | entrant.rb:624 `chara_change(nil)` and `@chara_cards[nil]` | truncated `cs_chara_change` | entrant.rs:951-973 | same |
| 17 | entrant.rb:424/462 `ActionCard[cards[0]].event_no` on an unknown id | bad card id | entrant.rs:793/827 (before any state change) | same |
| 18 | game_controller.rb:150-268 `duel_finish_handler`: `set_reward(..., @match_log.channel_set_rule)`, `set_duel_deck_exp(…, nil)`, `opponent.level <=` nil | nil match log, nil bp, nil level | game.rs:769-866 (each bail after the same preceding writes and sends) | same |
| 19 | game_controller.rb `duel_finish_handler` raise → the other side's finish handler skipped (registration order side 0, side 1, after MultiDuel#finish_game) | – | game.rs:574-582 (apply_results, then s=0, then s=1, `?`) | same |
| 20 | quest_controller.rb:551-686: `current_inv.quest` nil after `sc_one_to_one_duel_finish`; `set_damage_set` nil; `quest.kind` log after `sc_quest_finish`; `chara_card_decks[nil]`, `cards.first.charactor_id` | data corruption | quest.rs:584-688, bails at the same points | same (r37 noted the message-text difference) |
| 21 | quest bonus path: `reward_event` raising before `exit_game`, land_clear and so on | RewardData missing | quest.rs:611-623 (catch_unwind, world restored, resume) | same |
| 22 | raid_controller.rb:331-353 `boss_duel_finish_check` (p_data name nil, notice save) | data | raid.rs:433-473 inside `step` (ListenerRaised unwinds the engine) | same (r7 F5 is fixed: `step` now panics) |
| 23 | raid send_damage / set_boss_buff / bonus / log listeners | DB, nil names | raid.rs:224-246 `step` | same |
| 24 | reward.rb:188-258 `cancel`: `cc[2]-100` / `cc[2].times` nil before any avatar write; `@candidate_list.last` nil | operator data | reward.rs:410-464 | same. The effects are deferred, but nothing between the effects and the flush can raise in Rust |
| 25 | multi_duel.rb `finish_game` / `set_result` nil point | NULL point | game.rs:611-650 | same |
| 26 | `FinishTurn` nil direction pack | `@direction` nil | duel_ctrl.rs:1145-1150 panics at handler time | same |

## (B) Findings

### F1 (low; CONFIRMED by reading; modified client): a nil reaching a char/int send field raises in Ruby inside the handler, but in Rust only at encode time, after the whole engine step

**Ruby:**
- duel_controller.rb:739-743 `pl_entrant_move_card_add_action_handler` → `sc_entrant_move_card_add_action(true, ret[0], ret[1])`. Field `index` is `char`, so `[nil].pack('c')` raises TypeError before `send_data` and before `set_cache_act_command`.
- The same holds for `foe_entrant_move_card_add_action_handler` (:746), the move-remove handlers (:752-761) and the card-rotate handlers (:764-775, where `ret[1]` is the index and `ret[0]` the table).
- `entrant.rb:424-445` `move_card_add`:
  - the order is card_replace, `move_card_rotate` (point_check → `point_update_event`, sent at once), then `move_card_add_succes_event(index, …)`;
  - after the success event come `droped_event` and `point_check`. The raise inside the success event's listener skips both.

**Rust:**
- entrant.rs:784-806 passes the nil index on (`index.clone()`). duel_ctrl.rs:1158-1172 queues `vec![b(pl), val(at(&ret,0)) /* Value::Nil */, …]` and then calls `rec(...)`, which writes the Watch record.
- Every other listener runs, then drop_table_cards and point_check.
- The panic comes only in game.rs:546-571 (`for s in 0..2`, `encode_named`), quest.rs:566 or the raid pump.

**Trigger:** a client sends `cs_move_card_add(card, <index and dir omitted>)`. The same happens with `cs_move_card_remove(card)` and `cs_card_rotate(card, table)` (or shorter). game.rs:1427 turns the missing fields into `V::Nil`. The missing Boolean `dir` decodes to true in both versions.

**Ruby trace, PvP Game, where the sender B is side 1 (registration order: A = side 0 registers first, so entrant 1's success listeners are [A.foe, B.pl]):**
1. The card moves to the table and is rotated.
2. point_check fires `point_update_event`. B receives `sc_entrant_point_update_event`.
3. In the success event, A.foe raises on `pack('c')`. B.pl never runs.
4. `droped_event` and the final `point_check` are skipped.
5. No Watch record is written (A.foe raised before `set_cache_act_command`).
6. Frames: B gets 1 (point update), A gets 0.

**Rust trace, same input:**
1. Queues: A = [move_add(false, Nil, 0)]; B = [point_update, move_add(true, Nil, card)].
2. `droped_event` and point_check run.
3. Watch record `foe_entrant_move_card_add_action_handler [null,0]` is written for A, which holds the watch.
4. `pump` encodes side 0 first and panics on A's first frame.
5. Frames: **B gets 0** (its point update is lost), A gets 0.

**When the sender is side 0:**
- Both versions send A its point update.
- Rust still writes the Watch record `pl_entrant_move_card_add_action_handler [null,0]`, which Ruby does not.

**Knock-on effects:**
- **Watch replay:** the extra record makes watch.rs `enc` raise ("no implicit conversion of nil into Integer"). Viewers of that match lose the rest of that 10-command batch, and the other audiences skip that tick (watch.rs:1464-1480). Ruby has no such record.
- **Ruby engine state:**
  - Ruby leaves `[:active, [entrant, :move_card_add_action], [entrant, :move_card_add_succes_event]]` in the context. Rust leaves nothing.
  - (LIKELY, from context.rb:28-58 and event.rb:453-466) In Ruby, the next command event of that entrant other than a successful move-card add attaches to this stale entry, which then becomes `:return`.
  - From then on, events whose `@…_context` points at that list skip their func (`if first == :active`). For example, a later `init_done_action` of that player is silently ignored.
  - This lasts until a successful `move_card_add_action` finishes the stale chain.
  - In Rust the duel continues normally.
- Engine state also differs because Rust ran `droped_event` (and any hook on it) and the trailing point_check (`@before_point`/`@before_on_cards`).

**Same mechanism, other sites:**
- `cs_set_direction(<omitted>)`: Ruby raises in the `pl_entrant_set_direction_action_handler` pack. Rust also writes the Watch record `[null]`.
- `cs_card_rotate` with a nil index or table.
- In Quest and Raid (one controller) the frames are the same as Ruby's. Only the engine state, Watch and context differences remain.

**Fix direction:** check `Value::Nil`, String and Boolean against the field type at queue time (in `val`, for int/char fields), and panic there like `pack`.

### F2 (medium; CONFIRMED by reading; normal play): using a reward-dice item sends `sc_use_item` before the reward-game frames; Ruby sends it after them

**Ruby (avatar.rb:1852-1865, avatar_item.rb:558-636):**
- `ret = it.use(self, …)` → `reward_dice_reroll` / `reward_dice_amend` → `@owner.get_reward.reroll_event` / `amend_event(v)`.
- `reroll`/`amend` call `update`, which resumes the reward chain. The reward listeners fire synchronously and send their frames immediately: `candidate_cards_list_phase_handler`, `bottom_dice_num_phase_handler`, `high_low_phase_handler` (for amend, through `skip`), plus `reward_result_dice_event_handler` where it applies.
- Only after `it.use` returns does `@event.item_use_event(it.id)` send `sc_use_item`. The `EVENT_USE_ITEM_RECORD_ID` achievement check follows, with its achievement frames.

**Rust:**
- live_avatar_items.rs:441-517 `use_item_with`:
  - The reward event (through `WorldReward`, :1167-1177) queues the reward frames in the DuelCtrl `out`.
  - `self.push(AchEvent::ItemUse(inv_id))` (:505) and the achievement events go into the avatar's event queue.
- Game, game.rs:1339-1374: after the use it pumps. `pump` → `send_to` (game.rs:259-266) flushes `event_msgs` (sc_use_item, achievement frames) **before** each queued reward frame.
- Quest, quest.rs:832-850: `pump` calls `Self::flush(ctx, av)` (quest.rs:563-566) before each frame, with the same effect.

**Trigger:** in the Game or Quest reward game, after a lost high-low (`lose` is true), use a Lucky Clover (item 3), White Heath 1/3/5, Skip Star (4-7) or a cookie (139-143).
- Ruby order: [reward frames, then `sc_use_item`, then achievement frames].
- Rust order: [`sc_use_item`, achievement frames, then reward frames].

The packet order on the wire differs in normal play. How the client reacts was not checked.

## (C) Residual gaps
- Feat and passive bodies in chara_card.rb: I checked only the raise sites that feed duel_controller handlers (special messages and the Red Pomegranate tables). I did not re-audit every feat raise.
- The consequences of Ruby's stale context in F1 (which later commands are swallowed) come from reading context.rb and event.rb, not from running them. They are marked LIKELY.
- Hooks on `droped_event` (cards or feats that listen to it) were not enumerated, so the exact extra engine work in Rust for F1 is not listed.
- watch_controller.rb replay handlers were spot-checked only for the gsub sites (r36 covered them) and the records F1 adds.

## Coverage
- **In scope:** duel_controller.rb 174 defs, watch_controller.rb 161, game_controller.rb 17, quest_controller.rb 50 (the duel parts: 6 defs), raid_controller.rb 51 (the duel parts: 22 defs), multi_duel.rb 45, reward.rb 52, entrant.rb 192, deck.rb 19, event_deck.rb 13.
- **What I reviewed for this round's theme:**
  - every duel_controller.rb handler (174/174) against duel_ctrl.rs `on_side_event`;
  - game.rs `duel_command`, `reward_command`, `pump`, `duel_finish_handler`, `finish_reward`, `cs_avatar_use_item`;
  - quest.rs `pump`, `duel_finish_handler`, `duel_result_to_avatar`, `duel_command`, `avatar_use_item`, `reward_command_in`;
  - raid.rs `step`, `pre_phase`, `boss_duel_finish_check`, `raid_event`, `run_held`;
  - reward.rb/reward.rs `cancel`, `candidate_cards`, `get_candidate`, `challenge`, `final_result`;
  - the entrant command actions (`set_direction`, `move_card_add`/`remove`, `battle_card_add`/`remove`, `card_rotate`, `move`, `chara_change`);
  - Watch replay: the encoding and the batch error path.
- **About 26 raising sites** are listed in (A).
- **Not found:** no Ruby handler in scope lacks a Rust counterpart.
- **New findings:** 2 (1 medium, 1 low). Known items not re-reported: r36 R1 (both sites still open at bbea24e), r7 N1 (FrozenError). r7 F4 and F5 are now modelled.
