# 10 – DuelController / Watch (blind review)

Scope (Ruby): `app/server/src/controller/duel_controller.rb`, `controller/watch_controller.rb`,
`protocol/watchserver.rb` (+ `src/watch.rb` timers), `model/watch_real_duel.rb`, `model/watch_duel.rb`.
Rust: `server-rs/crates/unlight-server/src/duel_ctrl.rs`, `services/watch.rs`, `db/watch_duel.rs`,
plus the plumbing in `services/game.rs` (`pump` / `MSG_WATCH` / `match_start` watch flag / `duel_command` /
`reward_command` / `CsDebugCode`).

Method: every `def` in the five Ruby files was mapped and read side by side. For the Watch replay I
compared by script (1) the list of handler names that `DuelController#set_cache_act_command` records
against the methods defined in `WatchRealDuel` (name minus `_handler`) and in `WatchController`, and
(2) the Rust `RealDuel::apply` and `State::dispatch` match arms against those Ruby method lists. Both
Rust tables match the Ruby method sets exactly, and Rust reproduces the Ruby NoMethodError cases
(`pl_entrant_hide_move_action_handler` is recorded but defined nowhere; `*_attribute_regist_message_event`
is missing from WatchRealDuel; `duel_finish` / `duel_abort_finish` are missing from WatchRealDuel).

Checked and found the same (no finding): packet order inside every handler (message → command → message,
the `sc_entrant_point_update_event` pair before the phase command, point_check's own
`point_update_event` going out before the explicit pair); pl/foe argument masking (foe move/battle
card id → 0, foe rotate idx → 0, foe special dealed → "",0,size, pl special event card size → 0, foe
fog true-distance → 0); `array2str_dir` pushing booleans (`ids << (cc.up?)? 0 : 1` precedence bug kept);
`array2int_dir` bit order; listener registration order per object, including the 1vs1/3vs3 split, the
no-op heal listener, chance listeners on deck + event decks and on created chance cards;
`PASSIVE_CREATOR` (=7) compared against the passive *id* (Ruby quirk kept); the duplicate
`pl_entrant_use_feat_event_handler` (later def wins); every `set_cache_act_command` argument list
(recorded only while `@watch_duel` is set, i.e. only on the initiator side 0, starting *after*
`three_to_three_duel` so the start message is never recorded; nothing recorded after
`duel_finish_handler` takes the watch); `make_set_act_command` finish-reinsert / abort-freeze;
`get_next_act_command` (init commands override the abort result, abort sets `watch_finish` so only the
first init command is dispatched; batches of 10; +1 wait per 3 commands; pre-decrement wait check);
WatchRealDuel arithmetic quirks (heal past max sets HP to 0, `@initi` never set → `nil` in
`set_initi_and_dist`, `"#{@phase}_handler"` → `"_handler"` when no phase yet, override-card insertion
order, buff_off deleting index 0 when not found, state_check lists, deck-num decrement rules,
steal pop on the other side); watch-side local MultiDuel never progressing (turn 0, current chara 0,
`change_done` true so the chara-change replay calls nothing); `release_object` / `duel_abort_finish`
order; `all_duel_update` stopping the tick at the first exception; constants (DUEL_MSGDLG_*, TRAP_*,
RULE_*, ERROR_*, ROLE_CPU, locale names). Note on Quest/Raid: `pl_entrant_buff_on_event_handler` and
`duel_determine_move_phase_handler` use bare `duel`, which QuestServer/RaidServer do not define as an
accessor, but `action_card.rb` declares `attr_accessor :deck,:owner,:duel` at `module Unlight` level and
`include Unlight` runs at top level, so `duel` returns `@duel` there too. That is not a difference.

## Coverage table (grouped)

| Ruby | Rust | Status |
|---|---|---|
| duel_controller.rb `cs_start_ok` … `cs_chara_change` (13 cs_ duel cmds) | game.rs:1225-1278 `duel_command` (quest.rs:704-741, raid.rs:973-…) | same |
| duel_controller.rb `cs_result_up/down/cancel`, `cs_retry_reward` | game.rs:1281-1308 `reward_command` | DIFF (F3, low) |
| duel_controller.rb `cs_avatar_use_item` | game.rs:1155-1196 | same within this scope (avatar/reward internals are another reviewer's) |
| duel_controller.rb `cs_debug_code` | duel_ctrl.rs:524-575 `debug_code`, game.rs:1198-1212 | DIFF (F2, low) |
| `do_determine_session` | game.rs:931-947 (game reviewer) | not re-reviewed here |
| `set_duel_handler` | duel_ctrl.rs:589-764 | same |
| `one_to_one/three_to_three_duel_start_handler` | duel_ctrl.rs:868-875 | same |
| 13 Duel-phase handlers (start_turn … finish_turn, chara change ×4, dead chara change ×2) | duel_ctrl.rs:786-1095 | same |
| 22 EntrantAction handlers | duel_ctrl.rs:1090-1165 | same |
| 70 EntrantEvent handlers | duel_ctrl.rs:1166-1356 | same |
| `deck_init_handler`, chance / chance_create / heal | duel_ctrl.rs:1357-1379 | same (heal is a no-op, so not registering it is equivalent) |
| 40 CharaCardEvent handlers (buff, cat, feat, passive, transform, fog, feat condition, toys) | duel_ctrl.rs:1381-1505 | same except missing logs (F6) |
| Reward handlers (item_use/get, slot_card_get, candidate, bottom dice, high_low, reward_finish, result dice) | duel_ctrl.rs:877-934 (item/slot handlers in game.rs) | DIFF (F4, F5, low) |
| `set_cache_act_command`, `set_message_str_data` | duel_ctrl.rs:217-223 `rec`, 179-181 `message`; game.rs:426-436 | same |
| watchserver.rb `setup`, `unbind`, `online_list`, `all_duel_update`, `exit_server`, `player` | watch.rs:1371-1413, 1724-1777; main.rs | same (online/connection plumbing belongs to the ULServer reviewer) |
| watch.rb EM timers (1 s update, 60 s check) | watch.rs:1371-1397 | DIFF (F8, low) |
| watch_controller.rb `init`, `audience_list` | watch.rs:972-984 | same |
| `cs_watch_start` | watch.rs:1415-1611 | DIFF (F1, F7) |
| `cs_watch_cancel`, `cs_watch_command_get_start`, `cs_watch_finish` | watch.rs:1696-1716 | same |
| `do_determine_session` (watch), `set_duel_handler` (watch) | watch.rs:1546-1590 | same (local duel only fires the start listener) |
| 130 watch replay handlers + 6 setup handlers + `duel_finish_handler`, `duel_abort_finish`, `set_message_str_data(_handler)` | watch.rs:1003-1322 `dispatch` | same (arm set = Ruby method set) |
| `pushout`, `do_login`, `do_logout`, `release_object` | watch.rs:986-996, 1625-1640, 1665-1683 | same |
| `self::all_duel_update`, `duel_update` | watch.rs:1400-1413, 1325-1348 | same |
| watch_real_duel.rb `initialize` | watch.rs:399-436 `RealDuel::new` | same (except F10, unreachable) |
| `finalize` | `real_duel_data.take()` | same |
| `get_weapon_bonus` | watch.rs:345-366 | same |
| `make_init_commands` | watch.rs:765-822 | same |
| `state_check`, `decre_deck_num` | watch.rs:330-343, 446-451 | same |
| 133 event methods | watch.rs:462-760 `apply` | same (arm set = Ruby method set) |
| `debug_puts`, `debug_last_puts` | — | dead (both `return` at once) |
| watch_duel.rb `initialize`, `get/set_cache_duel_data`, `get_cache_act_command`, `make_set_act_command`, `set_cache_act_command`, `set_cache_finish_command`, `set_cache_abort_command`, `clear_duel_data`, `all_clear_add_command` | db/watch_duel.rs (recording side); watch.rs:855-937 `Reader` (watching side) | same |
| `parse_caller` | handler name passed explicitly (`rec(w, "<name>", ..)`) | same (old Ruby `caller` format "in \`name'") |
| `update_wait_count`, `get_next_act_command`, `get_finish_command`, `get_init_commands` | watch.rs:872-937 | same |
| `convert_commands`, `get_next_act_command_all` | — | dead (never called; `_all` would raise NameError on `get_cnt`) |

## Findings

### F1 — CPU-match spectating: wrong CPU player chosen (medium/low)
- Ruby: `controller/watch_controller.rb:115` `player_b = AI.player` → `rule/ai.rb:52` → `model/player.rb:121-133`:
  ```ruby
  ret= CACHE.get("cpu_player")
  unless ret
    ai = Player.filter({:role=>ROLE_CPU}).all
    if ai.size > 0
      ret = ai[rand(ai.size)]
    else
      ret = Player.create(:name =>"CPU", :role=>ROLE_CPU, ...); Avatar.regist("CPU", ...)
  ...
  CACHE.set("cpu_player", ret)
  ```
- Rust: `services/watch.rs:1486-1491`
  ```rust
  let cpu_pid: Option<i64> = sqlx::query_scalar("SELECT id FROM players WHERE role = ? ORDER BY id LIMIT 1")
  ...
  let Some(cpu_pid) = cpu_pid else { bail!("no CPU player") };
  ```
- Effect: Ruby reuses the `cpu_player` entry that the server cached when it started (`initialize_CPU_deck` calls it). That entry is a random CPU player when several exist, and Ruby creates one if none exists. Rust always takes the lowest id, ignores the cache and fails when no CPU player exists. This changes `sc_determine_session`'s first field (player id), the foe name in `sc_determine_session` and `DUEL_MSGDLG_WATCH_START`, and, in 1vs1, the foe mask string, which comes from that avatar's own duel deck. Ruby also calls `Kernel#rand` once on a cache miss, so its random stream shifts.
- Trigger: spectate a CPU match (`cpu_card_data_id != 0`) on a DB with two or more `role=4` players, or with none.
- Confidence: CONFIRMED that the code differs. It only matters with zero or more than one CPU player.

### F2 — `cs_debug_code` with `@duel` set but no `@no`/`@foe` (low, admin only)
- Ruby `duel_controller.rb:141-161`: `@duel.entrants[@foe].damaged_event(10)` etc. When `@foe`/`@no` is nil, `Array#[](nil)` raises TypeError, so nothing happens (codes 0, 1, 3, 4).
- Rust `duel_ctrl.rs:526-531`:
  ```rust
  match ...c.c[slot].as_ref() { Some(c) => (c.no, c.foe), None => (0, 1) }
  ```
  with `slot = s.no.unwrap_or(0)` (game.rs:1202).
- Trigger: an admin who started a CPU match. Only the human side gets `set_duel_handler`, and the initiator keeps `@duel` with `@no == nil` if it never had a side before. Code 0 then damages entrant 1 (the human) in Rust and does nothing in Ruby. Codes 3 and 4 also run in Rust.
- Confidence: LIKELY (it depends on `no` being None for that connection).

### F3 — Reward commands: trailing `@reward.update` after the reward finished (low)
- Ruby `duel_controller.rb:89-119`:
  ```ruby
  @reward.update; @reward.up_event; @reward.update
  ```
  When `up_event`/`cancel_event` finishes the game, `reward_finish_handler` sets `@reward = nil` (line 1626). The second `@reward.update` then raises NoMethodError, which `do_command` logs as "[docommand:] fatal error".
- Rust `game.rs:1304-1307`: `d.w.reward_update(k); self.pump(...)` runs on the finished reward with no error.
- Effect: Rust has no fatal log line and runs one more `event_resume` on a finished reward. That should be a no-op, so packets are probably the same.
- Confidence: CONFIRMED (logs). Packet impact UNLIKELY.

### F4 — `reward_finish_handler` with `final_result == nil` (low, probably unreachable)
- Ruby `duel_controller.rb:1616`: `r = target.final_result; if r[1]`. NoMethodError, rescued by the caller.
- Rust `duel_ctrl.rs:913`: `r.final_result.clone().expect("undefined method `[]' for nil:NilClass")`. This **panics** instead of returning an error.
- `final_result` is set by every path that finishes the reward (reward.rb:194, 253), so this is probably UNREACHABLE. If it is reached, the panic takes down the task, where Ruby would only log.

### F5 — `candidate_cards_list_phase_handler` when `ret[0][0]` is nil (low, unreachable)
- Ruby `duel_controller.rb:1590`: `ret_a = ret[0][0].join(",")` raises when `ret[0][0]` is nil.
- Rust `duel_ctrl.rs:880-884` maps nil to `""` and sends the packet.
- The candidate list always has its first entry, so this is UNREACHABLE.

### F6 — Missing log lines (low, cosmetic)
- Ruby `duel_controller.rb:1540` (`pl_entrant_use_feat_event_handler`, second def, which is the one used): `SERVER_LOG.info("<UID:..>GameServer: [CC pl Feat use  id:#{ret}")`.
- Ruby `duel_controller.rb:1547-1567`: the four `on/off_passive` handlers log `[#{__method__}] #{ret}`.
- Rust `duel_ctrl.rs:1446-1449, 1478-1487` logs nothing. Packets are the same.

### F7 — `cs_watch_start` with NULL match_log columns (low, likely unreachable)
- Ruby `watch_controller.rb:57, 59, 87`: `match_log.cpu_card_data_id == PLAYER_MATCH`, `match_rule == RULE_1VS1/3VS3`, and `WatchRealDuel` `STAGE_DECK[@stage]`.
- Rust `watch.rs:1478-1481`: `ml.match_rule.unwrap_or(0)`, `ml.match_stage.unwrap_or(0)`, `ml.cpu_card_data_id.unwrap_or(0)`.
- With nil values Ruby: (a) takes the CPU branch for `cpu_card_data_id == nil`; Rust takes PLAYER_MATCH. (b) Uses the full deck in WatchRealDuel and builds no MultiDuel and sends no session packets for `match_rule == nil`; Rust treats it as 1vs1. (c) Raises TypeError for `match_stage == nil`; Rust uses stage 0.
- Only reachable if the MatchLog columns can be NULL. They are written at room creation, so this is LIKELY UNREACHABLE.

### F8 — Watch update timer catch-up (low)
- Ruby `src/watch.rb`: `EM::PeriodicTimer.new(1, ...)` reschedules after each run and never bursts.
- Rust `watch.rs:1374-1385`: `tokio::time::interval(1s)` with the default `MissedTickBehavior::Burst`.
- Trigger: the update stalls for more than 1 s (DB lock, lock contention). Rust then runs the missed ticks back to back. A spectator gets several 10-command batches at once, and `wait_count` (1 per 3 commands) runs down in wall-clock time faster than in Ruby.
- Confidence: LIKELY (timing only).

### F9 — Float formatting in replayed message strings (low, unreachable)
- Rust `watch.rs:148-154` `float_s`: `{f:.1}` or Rust `to_string`. Ruby `Float#to_s` switches to exponent form (`1.0e+16`, `1.0e-05`). Message args never hold such values.

### F10 — Integer strictness in WatchRealDuel arithmetic (low, unreachable as far as I can tell)
- Rust `watch.rs:285-326, 330-343` (`int()` in `damage`/`heal`/`set_hp`/`state_check`/`deck_init`) rejects a JSON Float. Ruby `Integer - Float` keeps working.
- If the Game side ever records a Float HP, damage or turn (`V::F` → JSON float), Ruby rebuilds the board and Rust fails `cs_watch_start`. I found no Float source for these values (damage and heal are integer arithmetic in chara_card.rb), so this is UNREACHABLE unless a feat produces a Float.

### Note (not counted) — cache storage
Ruby stores Marshal'd Ruby objects in memcached. Rust stores JSON in `rs_cache` (`db/watch_duel.rs`). Only the Rust Game and Watch servers read these keys, and every value that goes back onto the wire through `pack` gives the same bytes. Examples: u32-wrapped negative ints from `jvals` (`duel_ctrl.rs:249-260`) pack to the same `'N'` and `'c'` bytes, and floats are truncated the same way. One open question: memcached/Dalli refuses values over 1 MB, so Ruby could silently stop updating the command list for a very long duel. SQLite has no such limit. I did not verify Dalli 2.0.2's behaviour (raise vs return false).

## Coverage stats
- Ruby defs in scope: 503 (duel_controller 174, watch_controller 161, watchserver 6, watch_real_duel 143, watch_duel 19).
- Reviewed: 503 (100%).
- Not found in Rust: 6, all dead or no-ops: `debug_puts`, `debug_last_puts` (return at once), `convert_commands`, `get_next_act_command_all` (never called), `parse_caller` (replaced by explicit names), `action_card_heal_event_handler` registration (no-op handler).
- Findings: 0 high, 1 medium/low (F1), 9 low (F2–F10; F4, F5, F7, F9, F10 likely unreachable).
