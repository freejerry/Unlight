# Round 40 / B: frame order on the servers without duels

Tree: branch `rb` = rust-backend 49999b8 (read only). Ruby: app/server/src. Rust: server-rs/crates/unlight-server/src.
Blindness rules followed. Earlier reports were read only to skip known items (R38-1/2/3, r34 note on Data `cs_create_avatar_success`).

## 0. How each side orders frames

**Ruby.** Every `sc_*` call writes to the socket's EventMachine outbound queue at once, in program order. This includes the avatar event handlers registered by `regist_avatar_event`, and calls made on another connection's object (`online_list[p].sc_...`, `@opponent_player.cs_room_exit`). One reactor thread runs every callback to its end. Within one read turn, EM dispatches up to 10 reads, with every command of each chunk, before anything else runs.

**Rust.** The relevant queues are:

| queue | used by | drained |
|---|---|---|
| `LiveAvatar.ach.events` (one per avatar object, in fire order; `ev_chain` models Ruby's nested-event chain) | Lobby, Match, RaidData, Data (`live`) | `flush` / `reply` (flush, then the reply) before every handler reply; also after the handler and after an error |
| a local `Achievements.events` | Data `do_login` | `send_achievement_events` before each Data reply |
| `ctx.send` | direct writes on the actor's own socket | in order with each other |
| `Control::Send` / `KeepAlive` / `SendHelp` / `PushOut` on another connection's control channel | Chat (to other members), Match (`deliver`: **every** registered connection, including the actor itself), GlobalChat timer, keep-alive timers, push-outs | by the receiving task before the next reactor callback (`lock_reactor` + `settled`, net.rs:757-791). For the actor's **own** channel, this happens only after the current read turn ends (net.rs:1077-1144) |

So order is the same as Ruby when (a) every frame to one client goes through one FIFO, or (b) direct writes and queued writes never mix inside one read turn. I checked every handler against these rules.

## A. Handlers and paths checked

"same" means the Ruby frame sequence (including event frames fired inside model calls) and Rust's emission order match on every reachable path I traced.

### Auth (protocol/authserver.rb, services/auth.rs)
| path | Ruby sequence | Rust | verdict |
|---|---|---|---|
| register / cs_open_social_register | regist_result | same | same |
| auth_start (limit, penalty, authed, ok, unknown) | auth_user_limit / sc_error_no / auth_fail / auth_return | auth.rs:120-170 | same |
| cs_open_social_auth | same shapes + sc_open_social_not_regist | same | same |
| auth_get_matcher → cert | auth_cert, then on the old connection: sc_error_no(DOUBLE_LOGIN), player.logout, sc_keep_alive | auth.rs:174-224 (same socket: direct; other socket: `PushOut` control, run before the next callback) | same |
| wrong pass | sc_request_reregist | same | same |
| cs_reregister / cs_update_invited_user / cs_update_tuto_play | no frame | none | same |
| check_connection timer | sc_keep_alive per connection in the minute bucket | `Control::KeepAlive` | same |

### Lobby (controller/lobby_controller.rb, services/lobby.rs)
All avatar events (33 listeners, lobby_controller.rb:625-666) go into the single `ach.events` queue. `flush` (lobby.rs:236-326) maps all 33 of them. Every reply goes through `reply` (flush first) or follows an explicit `flush`. Per handler:

| handler | Ruby sequence | Rust | verdict |
|---|---|---|---|
| login → do_login | login_cert; [events of cleared_achievement_progress_update, event_start_item_send]; [get_login_bonus events] sc_login_bonus; [reset_free_duel_count, check_set_end_at_records, all_week_record_check, update_check(false), get_next_recovery_time events] | lobby.rs:555-571, 339-403 (flush before sc_login_bonus, flush at end and on error) | same |
| pushout | old socket closed, no frame | `Control::PushOut` → close | same |
| cs_create_avatar | (rookie_present events dropped: no listener) sc_create_avatar_success(true); [get_avatar_info_set events: card achievement_check] sc_avatar_info; [all_week_record_check events]; sc_activity_feed | lobby.rs:811-890 (events cleared after rookie_present; reply flushes before info and feed) | same (check_time_over_part / parts check / recovery / sale time in get_avatar_info_set fire nothing for a new avatar: avatar.rb:1699-1711, 4860-4872, avatar_part.rb:139-161) |
| cs_update_card_inventory_info | [update_chara_card_deck events] sc_error_no? ; sc_update_card_inventory_info_finish | flush after the call (lobby.rs:679-692) | same |
| cs_update_slot_card_inventory_info | failed?; finish (update_slot_card_deck fires nothing, avatar.rb:1373-1396) | no flush needed | same |
| cs_inventory_update_check, cs_check_avatar_name, cs_request_shop_info, cs_request_real_money_item_info | single reply | direct | same |
| cs_update_deck_name, cs_create_deck, cs_avatar_update_check, cs_parts_vanish_check, cs_notice_clear, cs_change_favorite_chara_id, cs_change_result_image, cs_profound_notice_clear, cs_get_notice_selectable_item, cs_real_money_item_result_check, cs_achievement_special_clear_check, cs_avatar_use_item | events only | flushed after the handler (lobby.rs:787-790) | same |
| cs_delete_deck | sc_delete_deck_success; [update_current_deck_index] | reply, then the call | same |
| cs_update_current_deck_index | [events] sc_update_current_deck_index | reply | same |
| cs_request_exchange / cs_request_combine | [exchange/combine events incl. chara card get, combine weapon data, achievements] result | reply | same |
| cs_avatar_buy_item / slot_card / chara_card / part | [get_* events ×amount, coin_use, update_gems] or sc_error_no | live_avatar_items.rs:231-331 order get→use_coin→gems; reply | same |
| cs_friend_apply / block / confirm / delete | single reply, no avatar events | direct | same |
| cs_draw_lot / cs_copy_card | [events] result or error | reply | same |
| cs_set_avatar_part, cs_part_drop | [equip events] equip reply; [part_drop events] | reply, then flush at end | same |
| cs_achievement_clear_check | [achievement_check events] sc_add_notice? | reply | same |
| cs_request_sale_limit_info, cs_request_achievement_info, cs_new_profound_inventory_check, cs_deck_max_check | [events] reply | reply | same |
| cs_event_serial_code | [real_money_item_to_item events] sc_serial_code_success / sc_error_no | flush, then send (lobby.rs:161-181) | same |
| cs_infection_collabo_serial_code | [get_treasures events] success, then NameError | reply, then bail | same |
| cs_clamps_appear_check / cs_clamps_click | [events] reply | reply | same |
| cs_lobby_chara_* | dialogue/panel replies (scenarios table empty) | reply | same |
| cs_update_deck_info, cs_request_growth_tree_info | not in lobbycommand.rb: unreachable | — | dead |
| keep-alive timer | sc_keep_alive | Control::KeepAlive | same |

### Data (controller/data_controller.rb, services/data.rs)
| handler | Ruby | Rust | verdict |
|---|---|---|---|
| do_login | login_cert; sc_data_version_info; (clean-ups before regist: guarded `if @event`); [get_apology_items ach events]; [get_avatar_info_set card check events] sc_avatar_info; sc_achievement_info (get_achievement_info_set fires nothing, avatar.rb:3970-3994) | data.rs:96-160 | same |
| no avatar | sc_regist_info | same | same |
| cs_get_profound | error: sc_error_no; success: send_prf_info (not listened, guarded `if @event`, avatar.rb:1889-1909) | data.rs:186-201, 449-457 | same |
| cs_create_avatar_success, story, other avatar, friend list, invite, comeback, channel list, rank info, ranking list, exist player, find avatar | single reply or none | direct | same |
| pushout / keep-alive | close / sc_keep_alive | control | same |

### Match (controller/match_controller.rb, services/matching.rs)
| path | Ruby sequence (per client) | Rust | verdict |
|---|---|---|---|
| login → do_login | login_cert; sc_channel_join_success (CRULE_EVENT non-admin: logout) | matching.rs:1904-1910, 1593-1621 | same |
| pushout | old: do_logout frames to others, close | `Control::PushOut` → `leave` | same |
| cs_request_match_list_info | sc_matching_info | own queue | same |
| cs_add_quickmatch_list | error / sc_quickmatch_cancel / sc_quickmatch_regist_ok | Out | same |
| cs_quickmatch_cancel | sc_quickmatch_cancel | Out | same |
| cs_create_room | self: sc_create_room_id; all channel players (self included): sc_matching_info_update | matching.rs:1095-1101 | same |
| cs_room_join → normal_join | all: info update; host: sc_match_join_ok; (3vs3/friend achievement_check on fresh `Avatar[]` objects: no listener, no frame) | matching.rs:1158-1221 (`ach_check` with `no_event`) | same |
| cs_room_join → cpu_join | all: info update; self: sc_match_join_ok | matching.rs:1223-1250 | same |
| cs_room_exit | all (online): sc_delete_room_id; self: sc_room_exit_success; then opponent's cs_room_exit (its broadcast, its success) | matching.rs:897-934 | same |
| cs_match_finish | opponent's exit first, then own | same | same |
| cs_room_delete | own exit if same room, then prune | same | same |
| cs_room_friend_check | sc_room_friend_info | Out | same |
| cs_achievement_clear_check | [achievement events] (then `sc_add_notice` NoMethodError if notice) | direct flush, then bail | same in isolation; see B1 |
| radder_match_update timer (check → cpu start → start) | create_quickmatch_room: host sc_create_room_id; join: all info update, joiner sc_quickmatch_join_ok, host sc_match_join_ok; failure: host's cs_room_exit frames; CPU: joiner errors / info update / quickmatch_join_ok / match_join_ok, then info update to all | matching.rs:1365-1528 (all via Out, delivered through the control channels) | same |
| check_connection_sec timer | per connection: sc_keep_alive, stale → unbind (do_logout frames) | `Control::CheckSec` per connection in order, awaiting each | same |
| do_logout | opponent's exit, own exit, sc_channel_exit_success (own frames then dropped by close, except from a timer) | matching.rs:1998-2050 | same |
| cpu_room_update timer, update_count | no frame in shipped config (`CPU_POP_TABLE` all false; `update_count` never called) | not ported | dead |

### Chat (controller/chat_controller.rb, services/chat.rs)
| handler | Ruby | Rust | verdict |
|---|---|---|---|
| login/do_login → channel_in(0) | login_cert; channel greeting to self | direct | same |
| pushout | old logout (no frame) | PushOut | same |
| cs_message | every online member in insertion order | direct to self, Control::Send to others | same (one frame per client) |
| cs_message_channel | members of the channel | same | same |
| cs_message_duel | target: duel msg; self: duel msg; DUEL channel members: channel msg (self may get both, in that order) | chat.rs:361-388 (self: direct duel msg then direct channel msg) | same |
| cs_message_audience | room members | same | same |
| cs_channel_in / out, audience in / out | greeting / none | same | same |
| cs_message_room | ArgumentError | bail | same |

### GlobalChat (controller/global_chat_controller.rb, services/global_chat.rs)
cs_add_help_list (no frame), login, pushout, keep-alive, and the sending_help_list timer (one sc_send_help per recipient, through `Control::SendHelp`). auto_create_prf / auto_prf_send_help send nothing. Verdict: same.

### RaidChat / RaidRank (services/raid_chat.rs, raid_rank.rs)
cs_set_comment, cs_request_comment, cs_update_boss_hp (boss damage lines in log order, then hp), cs_request_ranking_list, cs_request_rank_info, cs_get_profound_result_ranking, login, pushout (player.logout(true), then logout), keep-alive. None touches avatar events. Verdict: same.

### RaidData (controller/raid_data_controller.rb, services/raid_data.rs)
| handler | Ruby | Rust | verdict |
|---|---|---|---|
| do_login | [new_profound_check; resend_profound_inventory: sc_resend_profound_inventory × n, finish] | flush after both, also on error | same |
| cs_avatar_use_item | [item use / achievement events] sc_error_no? (`@reward` nil here) | reply | same |
| cs_request_notice | [events] sc_add_notice? | reply | same |
| cs_request_update_inventory, cs_check_vanish_profound, cs_check_profound_reward, cs_send_profound_friend, cs_profound_notice_clear | events only (profound info frames in fire order) | flush after the handler | same |
| cs_give_up_profound | [finish events] send_prf_info (refresh) or sc_error_no | same | same |
| cs_update_current_deck_index | sc_update_current_deck_index | reply | same |
| cs_update_boss_hp, cs_request_ranking_list, cs_change_profound_config | direct | direct | same |
| cs_get_profound, cs_request_profound_hash, cs_request_rank_info | reply / event | reply | same |

## B. Findings

### B1 (low, CONFIRMED mechanism; not reachable with the shipped client): Match replies queued through the actor's own control channel are overtaken by direct writes later in the same read turn

- Rust matching.rs:645-659 `deliver`: every payload addressed to a registered connection, **the caller's own connection included**, goes through `c.tx.send(Control::Send(p))`:
  ```rust
  for (pid, p) in out.0 {
      if let Some(c) = st.c(pid) {
          let _ = c.tx.send(Control::Send(p));
  ```
  After `ensure_key`, the actor's key always has a `ConnShared` entry, so `command()` (matching.rs:1716-1814) queues all of its own replies on its own control channel.
- Some Match paths write to the same socket directly with `ctx.send`: `CsAchievementClearCheck` → `Self::flush` (matching.rs:1927-1940, 1623-1637), `Negotiation` → `nego_cert` (1880-1886), and `Login` → `login_cert` / `sc_channel_join_success` (1904-1910, 1608).
- net.rs:1104-1135: one read turn dispatches every command of a chunk, and up to 10 socket reads, before the task goes back to its `select!`. Only that `select!`, or the next `lock_reactor`, runs `Control::Send`. Direct frames are written by `ctx.flush()` after each chunk. So a direct frame from a later command in the same turn reaches the socket before the earlier command's queued replies.
- Ruby (ulserver.rb:56-98, `do_command`) runs the commands of the turn in order, and every `sc_*` writes at once. Frames come out in command order.
- Trigger: one TCP read holding `cs_request_match_list_info` (or `cs_room_exit`, `cs_create_room`, `cs_room_friend_check`, …) followed by `cs_achievement_clear_check`, where the check clears or updates a record.
  - Ruby: `sc_matching_info`, `sc_achievement_clear …`, `sc_update_achievement_info …`.
  - Rust: `sc_achievement_clear …`, `sc_update_achievement_info …`, `sc_matching_info`.
  - The same happens with a `Negotiation` sent after an Out-producing command in the same turn: `nego_cert` comes before the earlier reply.
- Reachability: the shipped client never sends Match's `cs_achievement_clear_check`. The call is commented out at app/client/src/view/MatchView.as:425, and `MatchCtrl.achievementClearCheck` has no caller. It sends `Negotiation`/`Login` only on a fresh socket, where nothing is queued yet. A modified client, or a client that renegotiates on a live socket, sees the reorder.
- `CsKeepAlive` already routes through `deliver` for exactly this reason (matching.rs:1915-1922). The three direct paths above do not.
- Fix: route the `CsAchievementClearCheck` flush (and `nego_cert` / `login_cert` / `sc_channel_join_success` when the socket already has a key) through `deliver(Out(...))`. Another option is to have `deliver` write the actor's own payloads with `ctx.send` when `pid` is the caller.

No other reordering found. In particular:
- **Lobby, RaidData, Data:** every avatar or achievement event frame fired inside a model call reaches the client before the handler's next `sc_*`. On error paths, events fired before the raise still go out.
- **Match:** room broadcasts and the actor's own replies keep Ruby's order per client.

### Not counted (checked, no difference)
- Data `cs_get_profound` after `cs_create_avatar_success` (avatar without `@event`): Ruby's `send_prf_info` guards the event with `if @event` (avatar.rb:1909). It neither raises nor sends, and Rust sends nothing either.
- Match 3vs3 / friend `achievement_check` on `Avatar[id]`: these are fresh objects with no listeners in Ruby. Rust runs them with `no_event = true` (matching.rs:990-995). No frames on either side.

## C. Residual gaps

1. I did not re-derive the order of events **inside** model methods (`get_treasures`, `exchange`, `combine`, `use_item`, `achievement_check`, `resend_profound_inventory`, …) or the `ev_chain` nested-event semantics. Earlier rounds covered these line by line. I checked only the order between events and handler frames, plus `buy*` (get → coin_use → gems).
2. I did not run anything. The net.rs turn model (queue drained after the read turn) is read from code.
3. EventMachine's discard-on-`close_connection` and write-on-close-from-timer behaviour is taken as the Rust code models it (`keep_pending`, `deliver_on_close`). I did not re-verify it against EM sources.
4. I found client reachability for B1 by grepping the shipped ActionScript client (app/client/src). A different client build could behave differently.

## Coverage stats
- Handlers/paths in scope: Auth 9, Lobby 55 (2 dead), Data 17, Match 19 (2 dead), Chat 11, GlobalChat 6, RaidChat 6, RaidRank 6, RaidData 18. Total 147.
- Reviewed: 147 (100%). Not found in Rust: 4, all dead (unreachable from the command tables or shipped config).
- Findings: 0 high, 0 medium, 1 low.
