# Round 11 / B: net, ticks, time, scripts and services (whole-file re-read)

Branch rb = c0c9197. Ruby base: app/server. Read-only review. Blindness rules followed. No memory was used.

## (A) Coverage

| Rust file (server-rs/crates/unlight-server/src/) | Functions read in full | Ruby counterpart | Status |
|---|---|---|---|
| net.rs (864 lines) | stop/signal handling, reactor_stall, rescued, ConnCtx::{send, flush, write_pages, close, deliver_on_close}, Service trait defaults, serve, lock_reactor, run_control, exit_logouts, dispatch, Uncaught (dead), run_conn | src/ulserver.rb (receive_data, unbind, logout, ErrorMAX, close_connection, send_data), EM.run in each *server.rb | same apart from known items (r9 NEW-2 race, 01 F3, etc.) |
| ticks.rs | spawn, walk, Ran::{Ok, Raised, Gone}, sync, spawn_conn | EM::PeriodicTimer bodies in *server.rb | same (fire, then reschedule; the walk stops on a raise) |
| time.rs | now/test clock, local_now, local_to_utc, parse, float_micros_floor, save_stamps | Time.now and Sequel timestamp plugin | same |
| scripts.rs | extend*, delete_all_cpu_data, debug_item_ins, update_const_keys, event_ranking_reward, ranking_event_reward, reset_model, bp_ranking_reward, singularize, find, backtick, import_csv_data, backup_db, ruby_integer | script/*.rb | NEW finding 1; import_csv_data and backup_db compared only at a high level |
| services/auth.rs | all | authserver.rb, auth_controller.rb | known F1-F22 only; HashMap order in check_connection (log only) |
| services/data.rs | all | dataserver.rb, data_controller.rb | known #3, #4, #5, N3, R4-6; NEW finding 3 (log only) |
| services/chat.rs | all | chatserver.rb, chat_controller.rb | same |
| services/raid_chat.rs | all, incl. update_boss_hp and the pushout path | raid_chat_server.rb, raid_chat_controller.rb | known N2 only |
| services/raid_rank.rs | all | raid_rank_server.rb, raid_rank_controller.rb | same |
| services/raid_data.rs | all | raid_data_server.rb, raid_data_controller.rb | same (Boolean decode of nil gives true, matching Ruby) |
| services/global_chat.rs | all | global_chat_server.rb, global_chat_controller.rb | NEW findings 2 and 4, plus log-only items |
| services/watch.rs | 940-1808 in full (Control, State, release_object, dispatch, duel_update, cs_watch_start, do_logout, handle, control, unbind) | watch_server.rb, watch_controller.rb | same (the dispatch handlers match watch_controller.rb:470-700) |
| services/raid.rs | 1-1413 plus the Service impl: step/ListenerRaised, boss_buffs, reset_buff_data_handler, set_damage_log, set_heal_log, send_damage_handler, boss_duel_finish_check, the raid_event listeners, regist_raid_event, run, pump, boss_duel_start, duel_finish_handler/body, duel_command, avatar_command, do_logout, leave, lingers/after/handle/control(DuelTick, AiTick)/logout/unbind | raid_server.rb, raid_controller.rb 1-725 | same apart from known R2-1 and 11 F1 |

Raid do_logout/leave check:
- Ruby (raid_controller.rb:670-718) and Rust (raid.rs:1107-1170) do the same things in the same order:
  1. remove the avatar's listeners;
  2. run the `if @prf_inv` defeat block;
  3. call combine_weapon_passive_cnt_update, which raises on a nil avatar in both;
  4. run achievement_check;
  5. send the duel destruct and sc_error_no.
- The `combine_weapon_passive_cnt_update` call sits inside `if @prf_inv` in Ruby, so the Rust early return when there is no prf_inv is correct.
- `defeat_avatar_id` nil: Ruby `nil != 0` gives `Avatar[nil]`, which is nil. Rust gives None. Same result.

## (B) New findings

### 1. delete_all_cpu_data with 2 or more CPU players skips the "cpu_player" cache read: LOW, CONFIRMED
- Ruby: script/delete_all_cpu_data.rb:10 `Unlight::Player.get_cpu_player.current_avatar.id`. player.rb:121-134:
  ```ruby
  ret= CACHE.get("cpu_player")
  unless ret
    ai = Player.filter({:role=>ROLE_CPU}).all
    if ai.size > 0
      ret = ai[rand(ai.size)]
    ...
    CACHE.set("cpu_player", ret)
  ```
- Rust: scripts.rs:139-145:
  ```rust
  } else if cpus.len() == 1 {
      cpu_avatar_id(pool).await?
  } else {
      let pid = cpus[crate::rule::rng::kernel_below(cpus.len() as u64) as usize].0;
      crate::db::cache::set(pool, "cpu_player", &serde_json::json!(pid), 0).await?;
  ```
- The 1-CPU branch goes through `cpu_avatar_id`, which reads the cache (db/duel_load.rs:380). The multi-CPU branch has its own copy that never reads the cache. This is the "same method ported twice, only one copy fixed" pattern.
- The empty-players branch also skips the cache read. If a stale cached player exists, Ruby uses it; Rust creates a new CPU player.
- The multi-CPU branch's avatar query has no ORDER BY, while cpu_avatar_id uses `ORDER BY id`. This only matters if a CPU player has several avatars.
- Trigger: the DB has 2 or more role=4 players and the servers have already cached a CPU player. Ruby deletes the "Monster:" decks of the cached CPU's avatar and does not touch the cache. Rust picks a random CPU, so it may delete another CPU's decks (or none), and it overwrites the shared cache entry. The running servers' AI opponent then changes.

### 2. GlobalChat logout keeps the LivePlayer: LOW, CONFIRMED in code (needs two negotiations on one connection)
- Ruby: global_chat_server.rb logout / do_logout sets `@player = nil`. A stale `@@recipient_list[old_id] = self` entry left by a second negotiation on the same connection then makes `sending_help_list` raise at `recipient.player.server_type` (NoMethodError on nil). The raise aborts that tick's loop: later recipients are skipped and `@@sending_idx` is not advanced, on every tick until the entry goes away.
- Rust: global_chat.rs logout (~553-561) clears only the session player. `conn.player` (LivePlayer) is cleared only in negotiation_nil, so the stale recipient still has a player. Rust sends to the dead tx and carries on.
- Trigger: a connection negotiates as A, then negotiates again as B (the old recipient-list key A still points to this connection), then logs out or unbinds.

### 3. Data server leave/unbind for an avatar without events: wrong error text, LOW (log only), CONFIRMED
- Ruby: a non-inited Avatar forwards `remove_all_event_listener` through method_missing to a nil @event. The error is NoMethodError "undefined method `remove_all_event_listener' for nil:NilClass".
- Rust: data.rs logs "undefined method `clear' for nil:NilClass".
- Control flow is the same; only the fatal-error / puts text differs.

### 4. GlobalChat self-pushout: no error, LOW (log only), CONFIRMED
- Ruby: pushout does `online_list[@player.id].logout; @@recipient_list.delete(@player.id)`. When the connection pushes itself out, @player is nil after logout, so the second statement raises NoMethodError. It is logged as a docommand fatal error, and the recipient_list delete is skipped. That delete is a no-op anyway, because logout already removed the entry.
- Rust returns Ok and logs nothing. State is the same.

### Minor log-only items (not counted)
- GlobalChat: the add-help success log omits " stack help num:N".
- GlobalChat: sending_help_list does not reproduce the unreachable `nil + 1` raise.
- Auth check_connection iterates a HashMap, so the log order differs from Ruby's Hash insertion order.

## (C) Residual gaps
- watch.rs lines 1-940 (the RealDuel replay engine) were not re-read in full this round; earlier rounds covered them.
- scripts.rs import_csv_data and backup_db were compared only at a high level (operator tools).
- raid.rs past line 1413 (the tail of the Service impl) was read, but the cross-service AiTick timing was not re-traced against EM.
