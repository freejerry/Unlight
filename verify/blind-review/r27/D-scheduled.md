# R27-D: scheduled and periodic work (EM timers, scripts), end to end

Ruby: app/server/src/{game,quest,raid,matching,global_chat,watch,authentication,lobby,data_lobby,chat,raid_chat,raid_data,raid_rank}.rb timer blocks, protocol/ulserver.rb (check_connection, check_connection_sec, regist/delete_connection, check_db_connection), protocol/matchserver.rb, controller/match_controller.rb (check_boot, cpu_room_update, radder_match_update, cpu_radder_match_update), model/channel.rb (boot, shut_down, update_count, congestion_rate, before_channel), rule/multi_duel.rb / rule/ai.rb (update walks, destruct), controller/watch_controller.rb all_duel_update, model/weekly_duel_ranking.rb (RANK_OUT_SLEEP), script/*.rb, bin/*.sh.
EventMachine 1.2.7 source (scratchpad gems): lib/em/timers.rb, lib/eventmachine.rb add_timer, ext/em.cpp RunOnce/_RunTimers/InstallOneshotTimer.
Rust: main.rs, ticks.rs, net.rs (REACTOR, reactor(), lock_reactor, settled, run_control), session.rs (OnlineList), services/*.rs spawn_timers / setup / check_connection(_sec) / CheckSec / KeepAlive handlers, db/ranking_update.rs, scripts.rs, bin/unlight-admin.rs.

## (A) Sites traced

EM facts used (em.cpp 1.2.7):
- `PeriodicTimer.new` calls `schedule` at once: first fire at creation + interval. `fire` runs the block, then `schedule`s again from `GetRealTime()` after the block. A block that raises past its own rescue is never re-armed.
- `RunOnce` = `_UpdateTime`, `_RunTimers`, add/modify descriptors, `_RunEpollOnce` (reads), heartbeats, cleanup. `_RunTimers` runs every timer whose key <= `MyCurrentLoopTime` (fixed at turn start), in key order (microseconds, ties by insertion), all before this turn's reads.
- `add_timer` converts with `(interval.to_f*1000).to_i` ms.

| Ruby site | Interval / first fire | Body | Rust | Status |
|---|---|---|---|---|
| game.rb:52 MultiDuel.update | 0.3 s / +0.3 | `@@current_list.each(&:update)`, rescue logs | ticks.rs `spawn` Kind::Duel, game.rs:330-340 `tick` | same walk semantics; tie and IO ordering: N27D-1 |
| game.rb:61 AI.update | 1 s / +1 | `@@current_list.each(&:update)` | ticks.rs Kind::Ai (same task as Duel) | same; N27D-1 (b) |
| game.rb:70 check_connection_sec | 60/10 = 6 s | slice of minute lists, keep-alive, unbind if `last_connect < now-180` | game.rs:342-371, CheckSec 1665-1688 | same (known items only) |
| game.rb:80 check_db_connection | 7 h, only if DB_CONNECT_CHECK | `Player[1]` when nobody online | none | DB_CONNECT_CHECK = false (locale_constants.rb_sb:144): timer never created; same |
| quest.rb:39/48 duel/AI | 0.3 / 1 s | as Game | quest.rs:99-100, 520-533 `spawn_conn`; tick = 3x/10x `UNLIGHT_QUEST_TICK_MS` (default 100) | same with the env var unset (residual R3) |
| quest.rb:56 check_connection | 60 s | `@@check_list[Time.now.min]` keep-alive | quest.rs:101-114 | same |
| raid.rb:39/48/57 | 0.3 / 1 / 60 s | as Quest | raid.rs:660-686 | same |
| watch.rb:52 all_duel_update | 1 s | `@@audience_list.each_value(&:duel_update)` | watch.rs:1424-1437 | same apart from known F6 |
| watch.rb:61 check_connection | 60 s | | watch.rs:1438-1451 | same |
| matching.rb:55 CPU pop | CPU_POP_TIME = 60 s | hour change → `CPU_SPAWN_NUM[h].times { cpu_room_update }` | **not ported** | N27D-3 (log only) |
| matching.rb:68 check_boot + update_login_count | 60 s | refresh, before_channel, boot/shut_down, `update_count` | matching.rs:429-448, 559-590 | same; N27D-4 (negative `max`) |
| matching.rb:77 check_connection_sec | 6 s | as Game | matching.rs:451-455, 594-608, CheckSec 1858-1875 | same |
| matching.rb:85 radder_match_update | 5 s | `server_channel` lookup, waiting list | matching.rs:458-464, 1291-1311 | same |
| matching.rb:93 radder CPU pop | RADDER_CPU_POP_TIME = 2 s | `cpu_radder_match_update if RADDER_CPU_POP_ENABLE && rand(90)==0` | **not ported** | no effect: ENABLE is false, `&&` short-circuits before `rand`, no RNG draw; same |
| matching.rb:103 check_db_connection | 7 h | | none | flag false; same |
| global_chat.rb:45 sending_help_list | RAID_HELP_SEND_TIME = 10 s | | global_chat.rs:160-172 | same (known F8/F4 items only) |
| global_chat.rb:54 check_connection | 60 s | | global_chat.rs:173-186 | same |
| global_chat.rb:74/82 auto_create_prf / auto_prf_send_help | 180 min / 3 min, only if PRF_AUTO_CREATE_EVENT_FLAG | | global_chat.rs:129-158 (gated by the same const false) | flag false; never created in both; creation order inside Rust differs (prf timers first) but irrelevant while false |
| authentication.rb:47 check_connection | 60 s | | auth.rs:74-101 | same apart from known F11 (HashMap) |
| lobby/data_lobby/chat/raid_chat/raid_data/raid_rank.rb check_connection | 60 s | | lobby.rs:88, data.rs:75, chat.rs:139, raid_chat.rs:99, raid_data.rs:48, raid_rank.rs:48 | same |
| all servers: 7 h check_db_connection | | | none | flag false; same |
| ulserver.rb regist_connection / delete_connection / check lists | | `Time.now.min` local | session.rs:107-143 (`chrono::Local::now().minute()`) | same (known F11 dup semantics fixed) |
| matchserver.rb exit_server → server_channel.shut_down (TERM) | | lookup+boot if nil, then shut_down | matching.rs:1760-1767 | same |
| weekly_duel_ranking.rb:183-201 out-of-range rows, `sleep RANK_OUT_SLEEP` (1 s) per row, RANK_OUT_LIMIT 999 | script | | ranking_update.rs:207-240 | same (ranges and sleep count checked) |
| script/update_ranking.rb (cron) | external | weekly duel, estimation, total event | unlight-admin `update-ranking` | same (reviewed r3/18) |
| script/extend_*.rb, bp_ranking_reward.rb, event_ranking_reward.rb, ranking_event_reward.rb, delete_all_cpu_data.rb, create_event_profound.rb, backup_db.rb, import_csv_data.rb, reset_model.rb, debug_item_ins.rb, update_const_keys.rb, delete_rental_card.rb, check_combine_weapons_param.rb | external | | unlight-admin subcommands → scripts.rs | dispatch present for each; bodies reviewed in r3/18 (not re-reported) |
| create_font_swf.rb, create_spec.rb, create_sv_ip.rb | build helpers | | not ported | dead for the servers (as r1/18) |
| bin/restart_all.sh, stop_all.sh, Perl_xinetd | ops | | server-rs/bin/ulserver, unlight-flashpolicy | known S3 / F18 |

Not a periodic job in either code base: event start/stop, profound expiry, sale/part limits. These are compared against `Time.now` when a command reads them (or extended by the operator scripts). No timer exists in Ruby, so none is expected in Rust.

## (B) Findings

### N27D-1. Timers have no priority over socket reads in Rust. EM runs every due timer before the reads of its turn. Severity: low to medium (timing, nondeterministic). Confidence: CONFIRMED (mechanism, from code)

Ruby (em.cpp:570-597, 1119-1137): each turn runs `_RunTimers` first. Every timer whose deadline is <= the turn start fires before any `Read()` of that turn. When the reactor was busy (a long command, a slow DB call, a long duel walk), data that came in meanwhile and a timer deadline that passed meanwhile are ordered **timer first, then the read**. Timers that are all overdue together (MultiDuel 0.3 s and AI 1 s, or check_connection_sec) run back to back with no read between them.

Rust (net.rs:491 `static REACTOR: tokio::sync::Mutex<()>`; net.rs:556 `reactor()` = `REACTOR.lock().await`; connections take the same lock in `lock_reactor`, net.rs:568-602, called at net.rs:897 right after the socket read). `tokio::sync::Mutex` is FIFO. Nothing gives a timer precedence:
```rust
// ticks.rs:111-114
tokio::time::sleep_until(...).await;
let _reactor = crate::net::reactor().await;
```
```rust
// net.rs:889-897
n = rd.read(&mut buf) => ... Ev::Read(n)
...
Ev::Read(n) => { let Some(_reactor) = lock_reactor(...).await ...
```
So:
- (a) A command that was read while another callback held the reactor, before the timer's deadline, runs **before** the overdue timer. In Ruby it runs after.
- (b) Duel and AI walks share one task (ticks.rs:111-131). After the duel walk the task loops and queues for `REACTOR` again, behind every connection that queued during the walk. In Ruby an AI timer that was already due when the turn began runs straight after the duel walk.
- (c) The same applies between the separate timer tasks of one server (Game/Match check_connection_sec, Match radder 5 s, check_boot 60 s): the order is lock arrival order, not deadline order.

Scenario (Game): player A's command takes 100 ms in the DB. Meanwhile player B's `cs_*` move arrives, and the 0.3 s MultiDuel deadline passes (for example the phase/turn time-out check inside `update`). Ruby: the duel update (time-out) runs first, then B's move, which may now be refused or land in the next phase. Rust: B's move is applied first, then the update. The same goes for the AI acting before or after a human move, and for Match: radder matching before or after a `cs_quickmatch_cancel`/`cs_room_exit` that arrived during a busy turn.

Both orders are timing-dependent in production. Under load the systematic bias differs: Ruby favours timers, Rust favours the earlier socket event.

### N27D-2. Close timer deadlines: Rust's order is arbitrary, Ruby's is by microsecond deadline. Severity: low. Confidence: CONFIRMED (mechanism)

- Ruby keeps one multimap of microsecond deadlines (em.cpp:1150-1158). Two timers due in the same turn fire in deadline order, and on a tie in insertion order, which is the creation order in the entry file.
- Rust runs each periodic timer as its own `tokio::spawn` task (e.g. matching.rs:429-442, game.rs:343-351, watch.rs:1426/1440) on the multi-thread runtime (`#[tokio::main]`, main.rs:66). Tokio's timer wheel has 1 ms resolution. Tasks woken in the same tick race for `REACTOR`.
- Example: Match `check_connection_sec` (6 s) and `radder_match_update` (5 s) both come due around t≈30 s, 60 s, ... Whether a stale player is unbound before or after the radder pass pairs them is fixed by deadline in Ruby and random in Rust when the deadlines are under ~1 ms apart.
- Only Duel/AI inside ticks.rs keep a fixed rule (`next_duel <= next_ai` → duel first).

### N27D-3. Match CPU-room timer (CPU_POP_TIME) not ported. Severity: low (log only). Confidence: CONFIRMED

Ruby matching.rb:55-66:
```ruby
h = Time.now.utc.hour
if @@current_time != h
  c = CPU_SPAWN_NUM[h]
  c.times { MatchController.cpu_room_update }
  @@current_time = h
end
```
match_controller.rb:495-497:
```ruby
c = Unlight::MatchServer::match_channel      # @@server_channel, no lookup
if c && CPU_POP_TABLE[c.order]
```
- `CPU_POP_TABLE` is all false, so no room is ever created, no `rand` is drawn and nothing is sent.
- The one observable path: the server channel's `order` column is NULL (the schema allows it: `integer :order, :default => 0`, no `:null => false`). Then `CPU_POP_TABLE[nil]` raises TypeError. It is rescued and logged as `MatchServer: [MATCH:] fatal error no implicit conversion from nil to integer`.
- Because `@@current_time = h` is skipped, the error repeats every 60 s.
- The first firing (after 60 s) always takes this path unless the UTC hour is 0, because `@@current_time` starts at 0.
- Rust matching.rs:418-465 has no such timer, so it never logs this line. No other state, RNG or packet effect.
- The 2 s RADDER_CPU timer is also missing, but it has no effect at all: `RADDER_CPU_POP_ENABLE && rand(...)` short-circuits.

### N27D-4. `congestion_rate` uses `div_euclid`, which differs from Ruby's floor division when `max` is negative. Severity: low (operator data). Confidence: CONFIRMED

Ruby channel.rb:230-232: `self.count/self.max*100` (Integer#/ floors).
Rust matching.rs:225-230:
```rust
Ok(count.div_euclid(self.max) * 100)
```
- With a negative divisor, `div_euclid` is not floor. For count 5 and max -3: Ruby gives `5 / -3 = -2`, so -200. Rust gives `5.div_euclid(-3) = -1`, so -100.
- With a non-negative max the two agree (also for negative count).
- Reached from the 60 s `check_boot` timer: `b.congestion_rate > 90`, `< 70`, and `server_channel.congestion_rate < RADDER_MATCH_USER_MIN`. Only a channel row whose `max` is negative is affected. `-1` vs `-2`×100 cannot change those comparisons (both are < 10). Larger values cannot either: any negative result is below 70 and below 10.
- So the decision is the same. This is a latent arithmetic mismatch, **UNREACHABLE in effect** for the current comparisons.
- Related: a NULL `max` gives a different error text (Rust `unwrap_or(0)` → "divided by 0"; Ruby TypeError "nil can't be coerced into Integer"). Both raise, and both skip `update_login_count` that firing, so the difference is log text only.

## (C) Residual gaps and notes

- R1. Timer tasks still end for good on a panic in the bodies that are not wrapped in `rescued`: watch.rs:1433 `all_duel_update`, global_chat.rs:169 `sending_help_list`, Match `check_connection_sec`, the ticks.rs walk outside `tick`'s own rescues. This is known (r7 R5/F1/F2). I did not re-verify every panic site, and I do not re-report it.
- R2. Known, not re-reported: keep-alive log lines missing (#16), Auth check list in a HashMap (F11), Watch F6, GlobalChat F8. Also r24's "keep-alive raises in Ruby's timer for a renegotiated nil-key player". I add one consequence to the last one: in Ruby that raise also skips every later connection in the same minute list for that firing (no rescue inside `@@check_list[t].clone.each`, ulserver.rb:255-258). In Rust each `Control::KeepAlive` is independent.
- R3. Test-only knobs change timing when set: `UNLIGHT_QUEST_TICK_MS` (quest.rs:522; Quest only, not Raid/Game), `UNLIGHT_TIME_SCALE`, `UNLIGHT_CLOCK_FILE`/test clock (time.rs). Under a pinned clock, `check_connection_sec` mixes `time::now().second()` with `chrono::Utc::now()` for the stale test, and session.rs uses `chrono::Local::now()` for the minute lists. All of this is consistent with Ruby when the knobs are unset (the production default).
- R4. Rust spawns each server's timers just before `serve` (main.rs). Ruby spawns them inside `EM.run` after `start_server`. The first-fire offset differs by setup time only (microseconds to milliseconds).
- R5. Order-of-creation of Ruby timers inside one pass (e.g. CPU-pop before check_boot, both 60 s) matters only for the unported CPU timer (N27D-3).
- R6. The `cs_keep_alive`-driven `last_connect` and the 180 s cut-off are compared with the same `<` and the same 6-s slice arithmetic (`t/split*split` equals `set_check_split_list`). There is no difference there.

## Coverage stats
- Ruby timer sites: 41 `EM::PeriodicTimer.new` in 13 entry files. 12 are DB_CONNECT_CHECK or PRF-flag gated (never created, same in Rust), 2 are unported Match CPU timers (N27D-3: one log-only, one no effect), and 27 are traced to Rust counterparts.
- Timer-body defs traced: check_connection, check_connection_sec, set_check_split_list, regist_connection, delete_connection, check_db_connection, MultiDuel.update, AI.update, destruct (walk effect), check_boot (controller + server), update_login_count, update_count, congestion_rate, before_channel, boot, shut_down, server_channel, match_channel, cpu_room_update, cpu_radder_match_update, radder_match_update (entry), all_duel_update, sending_help_list (entry), auto_create_prf/auto_prf_send_help (gated), exit_server (Match): 25/25 reviewed.
- Scripts: 22 files under script/ plus 2 shell scripts: all mapped (19 to unlight-admin/scripts.rs or the ops wrapper, 3 build helpers dead, Perl_xinetd to unlight-flashpolicy).
- New findings: 0 high, 1 low-medium (N27D-1), 3 low (N27D-2, N27D-3, N27D-4 with effect unreachable).
