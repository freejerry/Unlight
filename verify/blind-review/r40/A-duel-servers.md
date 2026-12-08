# Round 40 / A: duel servers (Game, Quest, Raid, Watch): packet send order

Tree: /home/user/Unlight at `rb` = 49999b8. Ruby: app/server/src/controller/{game,quest,raid,watch,duel}_controller.rb, protocol/{ulserver,gameserver,quest_server,raid_server,watchserver}.rb, rule/{multi_duel,reward,context}.rb, model/{avatar,avatar_item}.rb.
Rust: services/{game,quest,raid,watch}.rs, duel_ctrl.rs, net.rs (ConnCtx::send / Control channel / run_control / lock_reactor), db/live_avatar_{duel,items}.rs, rule/{duel,event,reward}.rs.

Known and not re-reported: R38-1 (a reward dice item sends `sc_use_item` and its achievement frames before the reward-game frames). It is still present: game.rs:1339-1374 and quest.rs:828-850 are unchanged.

## 0. Queues in scope and how each server drains them

| Server | Frames to the actor | Avatar events (AchEvent queue) | Duel engine frames (`DuelCtrl.out`) | Other connections |
|---|---|---|---|---|
| Game | `send_to`/`flush` -> `Control::Send` on the actor's **own control channel** (game.rs:259-275). Only Negotiation, Login and pre-login KeepAlive use `ctx.send` directly (game.rs:1568-1650). | `event_msgs` drains them into the same `Control::Send` stream, always **before** the next frame to that connection (`send_to`) or at `flush` | `pump` (game.rs:484-607): side 0's queue up to `@finish`, then side 1's, then `apply_results` (set_result + flush per avatar), then each finish handler, then `rest` (after the marker) + new frames | `Control::Send` to the other connection's channel. FIFO per channel, and `lock_reactor` waits for `settled()` before the next read, so nothing is in flight across reactor turns |
| Quest | `ctx.send` | `Self::flush` -> `ctx.send`, called before every `reply` and before every pumped duel frame (quest.rs:120-193, 566-568) | `pump` (quest.rs:538-577). The finish handler pumps the reward frames itself (quest.rs:629), and `later` goes after it | none |
| Raid | `ctx.send` | `Self::flush` outside the engine. Inside the engine, `step` -> `flush_av` -> `MSG_RAW` into `DuelCtrl.out` in place (raid.rs:206-245) | `pump` (raid.rs:730-751), with `later` after the finish handler | none |
| Watch | `ctx.send` (commands); the timer's `Control::Send(out)` batch (watch.rs:1464-1483, 1823-1827) | none (no avatar listeners) | none (replayed from the cache) | none |

## (A) Handlers and paths checked

Ruby frame order is taken from the code (every `sc_*` and every `@event.*_event` listener writes at once). For each path the Rust emission order through the queues above was traced.

### Game (game_controller.rb + duel_controller.rb)

| Path | Ruby frame order (to the client named) | Rust order | Verdict |
|---|---|---|---|
| `cs_match_start`, opponent offline | me: `sc_error_no(55)` | `send_to(me)` | same |
| `cs_match_start`, PvP 1vs1/3vs3 | opp: `sc_error_no(5)` if opp had a duel; me: determine_session, message_str; opp: determine_session, message_str; me: duel_start; opp: duel_start; then engine frames (start handler msg, start turn, refill ...) | same, all through `send_to`, then `pump` | same |
| `cs_match_start`, CPU | opp(=me): destructor error, determine_session, message, duel_start (caller's @no/@foe), engine frames | same | same |
| Duel commands (`cs_start_ok` ... `cs_chara_change`) | engine frames only (no avatar calls in duel_controller handlers) | `duel_command` -> `pump` | same |
| `cs_debug_code` | engine frames | same | same |
| Tick (`MultiDuel.update`/`AI.update`) without finish | engine frames | `pump` | same |
| Tick with finish, PvP | each client: pre-finish frames, `duel_bonus` (finish_game), set_result achievement frames, then `duel_finish_handler`: `sc_one_to_one_duel_finish`, achievement frames (vote, EVENT_DUEL_04/05, week, rule, other-avatar), reward candidate list, bottom dice | per client: pre-finish frames (side 0's queue, then side 1's), `apply_results` + `flush` per avatar, `finish_reward` (finish frame after `event_msgs`, achievements via `flush`), `reward_event` frames on the next loop of `pump` | same per client (cross-client interleaving differs, but no client can see it) |
| Tick with finish, CPU | player: same as above for side 1 | same | same |
| Frames queued after `@finish` in the same engine step (`rest`) | Ruby: they come after the whole `duel_finish_handler`, so after the reward frames | Rust: `rest` is put **before** the reward frames (game.rs:583-591); Quest and Raid put it after | UNREACHABLE (see C1) |
| `cs_result_up` / `down` / `retry_reward` | update frames, event frames (result dice, high-low), trailing update frames | `reward_command`: update, ev, pump, update, pump | same |
| `cs_result_cancel` | update (nothing), `cancel`: `sc_get_item`/`sc_get_slot_card`/achievement frames in effect order; trailing update: `sc_chara_card_inventory_info`, `sc_reward_final_result` | effects -> `apply_reward_effects` -> `flush(owner)`; then `pump` sends the final frames | same |
| `cs_avatar_use_item`, non-dice item | `sc_use_item`, achievement (EVENT_USE_ITEM), `@reward.update` frames (none in practice), `sc_error_no` if failed | same | same (the failed-path ordering is r38's unreachable note) |
| `cs_avatar_use_item`, dice item in reward | see R38-1 | | known |
| `cs_keep_alive` (logged in) | `sc_keep_alive` | `send_to` -> `Control::Send` to self | same alone; see F1 when pipelined |
| `check_connection_sec` keep-alive (+ stale unbind) | `sc_keep_alive`, then logout frames (CPU: `sc_error_no` to self) | `CheckSec`: `send_to(self)` queued, then `unbind` -> `leave` -> `send_to(self)` queued; `deliver_on_close` delivers the channel in FIFO order | same |
| `do_logout`, ABORT penalty | opp: `sc_error_no(5)` | same | same |
| `do_logout`, AI penalty, started | opp: `sc_error_no(4)`, then proxy-AI engine frames | `send_to(o)`, then `change_player_to_ai`, `duel_energy_use` (Game does not listen to energy or free-count events), `pump` | same |
| `do_logout`, AI penalty, not started | opp: `sc_error_no(5/9)` | same | same |
| Login push-out | old connection's frames are dropped by close; opp: destructor `sc_error_no` | same | same |
| Negotiation / Login | `nego_cert` / `login_cert` / `login_fail` | `ctx.send` (direct) | same alone; see F1 |
| `cs_request_actioncard_info`/`ver_info` | raises (`sc_actioncard_info` is undefined) | raises | same |

### Quest (quest_controller.rb)

| Path | Ruby order | Rust | Verdict |
|---|---|---|---|
| Login `do_login` | `login_cert`, `sc_actioncard_length`, resend_quest_inventory events (`sc_get_quest` ...) | same; the events are flushed after `do_login` | same |
| `cs_avatar_update_check`, `cs_avatar_buy_item`, `cs_quest_confirm`, `cs_quest_check_find`, `cs_quest_delete` | model events only | flushed at the end of the command | same |
| `cs_get_quest` | quest/energy events, then `sc_error_no` | `flush` then error | same |
| `cs_request_quest_map_info`, `cs_get_quest_log_info`, `cs_get_quest_log_page_info` | single reply | same | same |
| `cs_quest_start` | events; `sc_quest_deleted`, `sc_error_no` | `reply` (flush first) | same |
| `cs_quest_next_land`, error | next_land events, then `sc_quest_deleted` or `sc_error_no` | same | same |
| `cs_quest_next_land`, duel | next_land events, `sc_next_success`, `sc_determine_session`, `sc_three_to_three_duel_start`, engine frames | `reply(next_success)`, `flush`, then `start_quest_duel` (no events in between) | same |
| `cs_quest_next_land`, no enemy | `sc_next_success`, land_clear events, quest_all_clear events, `sc_quest_finish` / `sc_quest_deleted`+`sc_error_no` | same | same |
| `cs_quest_abort` | quest_all_clear events, `sc_quest_finish` | same | same |
| `cs_send_quest` | (no cross-connection frames) `sc_error_no` | same | same |
| Duel commands, ticks | engine frames | `pump` (flush first, no engine-time avatar events in Quest) | same |
| Finish, no bonus | `sc_one_to_one_duel_finish`, floor count (tower win), exp/level/achievement/gems events, failed_achievement; then win: land_clear + damage-set events, quest_all_clear events, `sc_quest_finish`, dialogue frames; or lose: quest_all_clear events, `sc_quest_finish` | `duel_result_to_avatar` + `flush`, then the same tail with `reply` | same |
| Finish, bonus game | `sc_one_to_one_duel_finish`, exp/gems events, failed_achievement, reward candidate list + bottom dice, then the land_clear tail | same; the inner `pump` (quest.rs:629) sends the reward frames before the tail | same |
| Reward commands (up/down/cancel/retry) | as Game | `reward_command_in` | same |
| `cs_avatar_use_item` (quest items, AP items) | effect events, `sc_use_item`, achievements, `@reward.update` frames (none), `sc_error_no` | `use_item_with` events -> `pump` -> `reward_update` -> `pump` -> `reply(error)` | same (dice items: R38-1) |
| `do_logout` | `sc_error_no(4)` to a closing socket (dropped) | same | same |
| Keep-alive | `sc_keep_alive` | `ctx.send` | same |

### Raid (raid_controller.rb)

| Path | Ruby order | Rust | Verdict |
|---|---|---|---|
| `cs_boss_duel_start`, refused | `sc_error_no(not finished)` or set-up events + `sc_error_no(err)` | same (`flush` then error) | same |
| `cs_boss_duel_start`, ok | set-up events, `sc_determine_session`, `sc_three_to_three_duel_start`, engine frames with start msg then `send_boss_buff_handler` (`sc_buff_on_event`, `sc_add_buff_limit` per buff), `profound_duel_start` events, `sc_raid_score_update` | same; buff frames are `MSG_RAW` in the ctrl queue after the controller's own start message (same listener order) | same |
| Phase handlers (10 overrides) | `send_damage_handler` (damage/heal event frames + message), `boss_duel_finish_check` (vanish events), then super's frame | `pre_phase` before `on_side_event`; `step` flushes avatar events into the same queue | same |
| `set_damage_log` (beta damaged, flag on) | after `foeEntrant_damaged` frame: `sc_raid_score_update`, then achievement frames (EVENT_PRF_SET_01) | `raw(score)` then `av.check` events flushed at the end of `step` | same |
| `duel_bonus_handler` | after the duel bonus frame: `sc_raid_score_update` | same | same |
| `reset_buff_data_handler`, set/unset buff, rage | `sc_entrant_cured_event(false)`, buff frames / `sc_add_buff_limit` / `sc_raid_rage_info` | raw in place | same |
| Finish | `sc_one_to_one_duel_finish`, combine-weapon events, profound_duel_finish events, `sc_error_no`, achievement frames, reward + `send_prf_info` frames, achievements | `reply` flushes before each own frame; final `flush`; `later` after | same |
| `cs_avatar_use_item` | events, `sc_error_no` (no @reward on Raid) | same | same |
| `cs_request_notice`, `cs_request_update_inventory`, `cs_give_up_profound`, `cs_check_vanish_profound`, `cs_check_profound_reward`, `cs_update_current_deck_index` | model events, then own reply | `reply` flushes first | same |
| `do_logout` | listeners removed first (no events), `sc_error_no(4)` to a closing socket | `events_off`, same | same |

### Watch (watch_controller.rb)

| Path | Ruby order | Rust | Verdict |
|---|---|---|---|
| `cs_watch_start` | `sc_error_no(4)` (no player b) or `sc_determine_session`, `message(WATCH_START)`, `sc_three_to_three_duel_start`, start message | `out` -> `ctx.send` in order | same |
| `cs_watch_cancel`, `cs_watch_command_get_start`, `cs_watch_finish` (`sc_watch_duel_room_out` then release) | | same | same |
| Timer `all_duel_update` (replayed commands, finish `sc_watch_duel_finish_event`, abort `sc_error_no`) | in batch order, frames before a raise kept | `out` batch -> `Control::Send` -> viewer; sent even when the batch raised; `settled()` puts it before the viewer's next read | same |
| Keep-alive / push-out / logout | | same | same |

## (B) Findings

### F1 (low; CONFIRMED by reading; modified or pipelining client): on Game, a direct `ctx.send` reply can overtake the same connection's earlier frames that were queued on its own control channel

**Ruby** (ulserver.rb:79-98, 153-201): every `sc_*`, `nego_cert` and `login_cert` goes to `send_data` at once, so the order follows the commands in the chunk.

**Rust:**
- Every Game frame to a logged-in connection, including its own replies, goes through `send_to`/`flush` -> `s.tx.send(Control::Send(p))` (game.rs:259-275, used by `cs_keep_alive` at game.rs:1648 and by every command).
- `Negotiation` and `Login` reply with `ctx.send` (game.rs:1568, 1589, 1637), which goes straight into `pending`.
- Control messages to self are handled only after the whole read chunk was dispatched and flushed (net.rs main loop, `Ev::Control` -> `run_control`). So the direct replies are written first.

**Trigger:** a logged-in Game client sends, in one TCP segment, `cs_keep_alive` (or any duel or reward command that sends frames) followed by `Negotiation(uid)`, or followed by `Login` with the right sign.
- Ruby: `sc_keep_alive`, then `nego_cert`.
- Rust: `nego_cert`, then `sc_keep_alive`.

Also, the queued frame is encrypted with the key at the time it is handled, which is after `set_session_key`. With another uid's key, Rust encrypts the keep-alive with the new key, while Ruby used the old one.

The Flash client never pipelines these, and Quest, Raid and Watch use `ctx.send` throughout, so only Game is affected. Severity low.

**Fix direction:** in `handle`, write the actor's own replies with `ctx.send` after draining its pending `event_msgs`, or route Negotiation and Login through the same queue.

### No other new reordering found

All other paths above emit in Ruby's order for each client. The one queue mix that reorders in normal play is still the known R38-1.

## (C) Residual gaps and notes

- **C1 (UNREACHABLE): Game puts post-finish engine frames before the reward frames.** game.rs:583-591 builds `c.out = rest + after`. `after` holds the reward candidate list and bottom dice queued by `reward_event` in `duel_finish_handler`. In Ruby those were sent inside the finish listener, before anything the engine emits later in the same step. Quest (quest.rs:551-561 together with the inner pump at :629) and Raid (raid.rs:740-746) keep Ruby's order.
  - It cannot trigger today. `@finish` is the last listener of `three_to_three_duel`, which is the only chain that suspends in the duel context. Entrants, deck, chara and action cards share that context, but their goal events are hooks. `event_resume` (context.rb:99-113, event.rs:207-219) therefore resumes nothing after the duel chain finishes, and `rest` is always empty.
  - It would matter if a suspending event were ever added to the shared context.
- **Cross-client order:**
  - Game `pump` sends all of side 0's frames before any of side 1's, and finish handlers run after both pre-finish queues. Ruby interleaves them by listener order.
  - Neither client can see the other's stream, so this was not counted.
  - Cross-connection `Control::Send` is FIFO per channel, and `lock_reactor` waits for `settled()` before the next read or timer turn. So I found no case where a frame from another connection or a timer overtakes, or falls behind, the recipient's own replies.
- **Not re-derived:**
  - I did not recheck the internal order of events inside each model method (`set_exp`, `check_level_up`, `get_item`, `get_slot_card`, `achievement_check` nesting via `ev_chain`). I only spot-checked set_exp, set_gems and apply_reward_effects against avatar.rb:1496-1539 and reward.rb:183-260. Earlier rounds compared these line by line.
  - Feat-level engine frame order (chara_card.rb) is out of this theme's scope.

## Coverage

- Defs in scope: game_controller 17, quest_controller 50, raid_controller 51, watch_controller 161, duel_controller 174, plus ulserver's login, logout and keep-alive. That is 456 in all.
- For this theme I checked every command handler, every event and listener handler that sends frames, the finish and reward handlers, the timers and logout: 100% of the reachable send paths.
- The duel_controller and watch_controller per-event handlers (about 300) each emit one frame from the engine queue in listener order. They were checked as a class through the `on_side_event` / `dispatch` queue path, not one by one.
- New findings: 0 high, 0 medium, 1 low (F1). Unreachable: 1 (C1). Known and still open: R38-1.
