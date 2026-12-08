# Round 7: cross-cutting exception-scope audit (13 services)

Ruby is `app/server/src` (identical on every branch). Rust is the working tree at branch `rb`.
Blindness rules followed: no tests/fixtures/tools/compare/legacy/README/commit messages. I ignored parity claims in comments.

## (A) What I covered

### A1. Every Ruby `rescue` / `ensure` / `begin` scope in the server code

`grep rescue|ensure|retry|raise|catch|throw` over `src/{protocol,controller,model,rule,net}` and the 13 entry files finds:

- **No `ensure` and no `retry`** anywhere. Transactions: the only one is `PaymentLog.db.transaction` (avatar.rb:2573).
- **`throw`** is ActionCard#throw (a card method, not control flow). `catch :exit` (chara_card.rb:20875) is a local loop exit.
- **Rescue scopes** (all `rescue => e`, so StandardError only):

| # | Ruby scope | What it covers | Rust equivalent | Status |
|---|---|---|---|---|
| R1 | ulserver.rb:41-46 `post_init` IP | `get_peername` parse; logs and falls back to "0.0.0.0" | net.rs:634 `addr.ip()` cannot fail | same (unreachable) |
| R2 | ulserver.rb:91-95 `do_command` | Each command handler. Log, then the **next command of the chunk runs**. Packets already `send_data`'d stay sent. | net.rs:748 `rescued(service.handle)`: anyhow errors **and panics** (catch_unwind per poll). The loop goes on, and `pending` is kept and flushed at 756. | same, except F3 and F6 |
| R3 | ulserver.rb:155-180 `negotiation` | `Player[id]`, `login?`, `set_session_key` | session.rs:150-180. A DB error propagates to R2 (only the log text differs). A nil session_key is modelled. | same |
| R4 | `unbind` of all 12 servers (authserver.rb:197, chatserver.rb, dataserver.rb, gameserver.rb:28, globalchatserver.rb, lobbyserver.rb, matchserver.rb, quest_server.rb:79, raid_server.rb, raidchat/raiddata/raidrank, watchserver.rb) | Body is `logout` / `do_logout`. Ruby does `puts e.message` and goes on with the unbind log line. | Each `Service::unbind`. Errors are logged (auth.rs, data.rs, game.rs:1528, matching.rs, raid.rs:1384). Not under `rescued`, so a panic kills the connection task. | errors: same. Panics: F3 |
| R5 | Every `EM::PeriodicTimer` block in the 13 entry files (MultiDuel.update, AI.update, check_connection(_sec), check_db_connection, Match check_boot+update_login_count, radder, cpu pops, GlobalChat help/prf timers, Watch all_duel_update) | One rescue per timer firing. The next firing runs normally. | `tokio::spawn` loops in each service's `spawn_timers`, plus ticks.rs. Errors are logged. **Panics end the task for good.** | F1, F2 |
| R6 | friend_link.rb:232 `status` (`refresh` of a deleted link → 0) | The link was read in the same callback, so this cannot fire on the single-threaded reactor | social.rs:42 has no refresh | same (unreachable) |
| R7 | action_card.rb:315 `deck_with_context` per-card rescue | `ActionCard[c]` error: logged, card left out | rule/live.rs:75 `ac_rescued` | same |
| R8 | chara_card_deck.rb:88 `cards` per-card rescue (logs, then calls `CharaCard[...]` again, which raises again) | | duel_load.rs:485 / avatar.rs `deck_cards_of`: the first error propagates | same outcome (one fewer query and log line) |

### A2. Ruby scopes with no rescue (where an exception goes)

| Ruby site | Escapes to | Rust | Status |
|---|---|---|---|
| `receive_data` → `data2command` (outside the do_command rescue) | `EM.run`, then the process exits after the teardown unbinds | net.rs:720-725 `reactor_crash` on a nil command number (known M15) | known |
| `do_command` ErrorMAX branch `logout` (ulserver.rb:86, outside the rescue) | Process crash | net.rs:734. Game, Match, Data and Raid call `reactor_crash` on `Err`. The others' do_logout cannot raise (checked: Chat, RaidChat, RaidRank, RaidData, GlobalChat, Lobby, Quest, Watch, Auth). | errors: same. **Panics: F3** |
| `login` → `pushout` → the other connection's `logout` / `Player#logout(true)` | R2 of the logging-in connection: `regist_connection`, `login_cert` and `do_login` are skipped | `Ack::raise` (game.rs:1489, matching.rs:1728, raid.rs:1325, auth.rs:371). Quest, RaidChat, RaidRank and RaidData do `Player#logout(true)` with `?` before the push. | errors: same. **Panics: F3(c)** |
| `exit_server` (TERM trap) loop | Ends the trap's `each_value` | net.rs:597-624 `trap_raised` | errors: same. Panics: F3 |
| Duel-controller handlers called by engine events (`duel_*_handler`, `set_cache_act_command`, the Raid listeners, `duel_finish_handler`) | Out of `event_resume`, leaving a `:active` context entry. `event_resume` only resumes `:suspend` entries (context.rb:99-110), **so the duel never advances again**. Then out of MultiDuel#update to R5, or out of the command to R2. | Rust **defers** part of this work until after the engine step (`pump`, `MSG_WATCH`, `MSG_FINISH`, Raid `step()` storing `st.err`) | **F4, F5** |
| Watch `duel_update` → `self.send(cmd[:func], args)` | An undefined name goes to `ULServer#method_missing`: WARN, returns nil, **the loop goes on** | watch.rs:1328 `bail!` | **F6** |

### A3. Rust failure boundaries I mapped

- `net::rescued` (net.rs:183) wraps exactly two things: `service.handle` (748) and `service.control` (574, 579).
- **Outside `rescued`:**
  - `service.logout` (734, 613)
  - `service.unbind` (799)
  - `service.after` (751, 584, 615, 800)
  - `negotiation_nil`
  - every spawned timer body
  - ticks.rs `spawn` and its `run` closure
- `reactor_crash` callers: game.rs:1519, matching.rs:1753, data.rs:441, raid.rs:1380. All handle `Err` only.
- Engine-level catch_unwind:
  - `duel_update_rescued` and `ai_update_rescued` (rule/duel.rs:230-237)
  - raid.rs:616 `run()`, which re-raises after restoring state
- Engine DB errors become panics (rule/live.rs:38 `lookup` → `panic!("{e}")`).
- Transactions: db/mod.rs:114-126 `transaction_begin` / `transaction_end`, used only by `get_real_money_item` (live_avatar_money.rs:432). Nothing between BEGIN and COMMIT/ROLLBACK can panic (`real_money_item_to_item` uses only `?`), so the transaction is always closed.
- std `Mutex` poisoning: I checked every std Mutex (auth, chat, global_chat, session, ticks, rng KERNEL, profound, ranking, scenario, combine, duel_load CPU_DECK). No guard is held across code that can panic in a release build. Note: `RubyRandom::below(0)` computes `n - 1` and would panic under overflow checks while the KERNEL guard is held, which would poison every later `Kernel#rand`. The workspace has no profile section, so this matters only in a debug build.
- Spawned tasks:
  - writer (net.rs:638)
  - signal watcher (net.rs:84)
  - keep-alive timers in auth/data/lobby/chat/raid_chat/raid_data/raid_rank/quest/raid/watch/global_chat: trivial bodies, cannot panic
  - Game duel ticks (game.rs:311)
  - Game check_connection_sec (game.rs:321)
  - Match `every` timers (matching.rs:418)
  - GlobalChat help / prf timers. `PRF_AUTO_CREATE_EVENT_FLAG` is false, so the prf timers are off.
  - Watch `all_duel_update` (watch.rs:1413)

### A4. Per-service scope map (logout / unbind / timers)

| Service | Ruby do_logout can raise? | Rust logout | Rust unbind | Timers (Ruby → Rust) |
|---|---|---|---|---|
| Auth | no (`do_logout` undefined: method_missing WARN) | auth.rs:389, infallible, no WARN (F7) | auth.rs, error → orphan registration (matches the skipped delete_connection) | check_connection → auth.rs:89 |
| Chat | no | chat.rs:452 | chat.rs:461 | check_connection → chat.rs:141 |
| Data | yes (deck/quest clean-up in do_login, event removal) | data.rs:439, `reactor_crash` on Err | data.rs, errors logged | check_connection → data.rs:77 |
| Lobby | no (`delete_connection`) | lobby.rs:783 | lobby.rs | check_connection → lobby.rs:90 |
| Game | yes (penalty / AI swap / watch cache) | game.rs:1516 `reactor_crash` | game.rs:1528 | MultiDuel/AI → ticks::spawn (**F1**); check_connection_sec → game.rs:321 |
| Match | yes | matching.rs:1750 | matching.rs | cpu pop (no-op, CPU_POP_TABLE all false), check_boot+update_login_count (same scope, matching.rs:517-557), check_connection_sec, radder (5 s), radder cpu (disabled) |
| Quest | no (checked: `@duel` is nil'd first in finish) | quest.rs:885, infallible | quest.rs | MultiDuel/AI → spawn_conn (**F2**) |
| Raid | yes | raid.rs:1377 `reactor_crash` | raid.rs:1383 | MultiDuel/AI → spawn_conn (**F2**) |
| GlobalChat | no | global_chat.rs | global_chat.rs | sending_help_list (F8), check_connection |
| RaidChat / RaidData / RaidRank | no | infallible | infallible | check_connection |
| Watch | no (`release_object` with `@player` set) | watch.rs:1648. It logs a `release_object` error and goes on, but that error is unreachable (see C) | watch.rs | all_duel_update → watch.rs:1413 (**F6**), check_connection |

## (B) New findings

### F1. Game: a panic in `pump` during a timer tick kills MultiDuel.update and AI.update for the rest of the process's life (MEDIUM: rare trigger, server-wide impact; CONFIRMED code path)

- **Ruby** game.rb:52-66: each firing is `begin MultiDuel.update rescue => e; log end`, and the same for AI.update. An exception skips the rest of that walk only. The next firing (0.3 s / 1 s later) walks every duel again.
- **Rust** game.rs:311-318:
  ```rust
  ticks::spawn(self.ticks.clone(), ..., move |kind, k| { ... s.tick(kind, k).await ... });
  ```
  ticks.rs:107-118 runs `run(kind, k).await` directly inside `tokio::spawn`, with no catch_unwind. `GameServer::tick` (game.rs:374-401) protects only the engine step itself (`d.w.duel_update_rescued()` / `ai_update_rescued()`). It then calls `self.pump(&mut st, id)` unprotected. `pump` runs engine code outside the catch:
  - game.rs:585-586: `duel_ctrl::set_reward_handler(&mut d.w, no); d.w.ev(Obj::Reward(no as u8), "reward_event", vec![])` (reward start, `candidate_cards`, `live::reward` / `cc_search` model reads)
  - `w.set_reward` and `w.reward_send_result`, which `.expect("no reward")` (rule/reward.rs:226)
  - `duel_exit_game` → `ai_func("finish_ai")` (game.rs:543-553)

  Engine-side DB errors are panics by design (rule/live.rs:38 `r.unwrap_or_else(|e| panic!("{e}"))`), and so are the Ruby-raise mirrors (`panic!("undefined method ...")` in reward.rs:418-620, duel_ctrl.rs:976). A panic there unwinds out of `tick` and out of the spawned task. tokio swallows it, because the JoinHandle was dropped. **Every duel and every AI on that Game server stops advancing until the process restarts.** Commands still arrive, but nothing moves. Watch and the reactor lock are released normally.
- **Trigger:** a duel finishes on a timer tick (the usual case) and the reward game's first step raises. Examples: `SQLITE_BUSY` past the 5 s busy_timeout on a RewardData / CharaCard read, a cache `set` failure after a DB read, or a reward-data shape that makes Ruby raise. Ruby logs one fatal line and keeps running.
- Quest and Raid are not affected this way, because their tick work runs inside `rescued` (but see F2).

### F2. Quest/Raid: a panic during a tick does not stop that tick's walk (LOW; CONFIRMED)

- **Ruby** quest.rb:39-53 and raid.rb:39-53: an exception in one duel's (or AI's) update leaves `@@current_list.each` for that firing.
- **Rust:**
  - The walk is ticks.rs:116-122 + 158-176: `match done.await { Ok(true) => Ran::Raised, _ => Ran::Ok }`.
  - The handlers are quest.rs:1169-1198 and raid.rs:1331-1374. They send `ack.send(raised)` only at the end.
  - A panic in `self.pump(conn, ctx)` (quest.rs:539 `duel_finish_handler` → reward_event, quest.rs:599-600; raid's pump) is caught by `rescued` in `run_control`. The `ack` sender is dropped unsent, so `done.await` is `Err`, which counts as `Ran::Ok`, and **the walk goes on to the next duel or AI in the same firing**.
  - The log line is also `"QuestServer: [control] fatal error"` instead of `"[QUEST:] fatal error"`.
- Additional Quest state difference on such a panic: `duel_finish_handler` has already done `conn.world.take().unwrap()` (quest.rs:579). The panic in `w.ev(Reward..)` (quest.rs:600) loses the World. Ruby still holds `@reward` (set before the raise), so a later `cs_result_*` acts on it in Ruby and does nothing in Rust.

### F3. Panics outside `rescued` take a different route than the Ruby exception (LOW; CONFIRMED code paths, triggers need an engine panic)

Rust panics stand in for Ruby exceptions inside the engine, and the engine also runs inside `leave()`:
- game.rs:1105 `change_player_to_ai`
- game.rs:1126 `self.pump`
- game.rs:1078 / 1145 `duel_exit_game` → `finish_ai`

Raid's `leave` also runs the engine. These call sites are not under `rescued`:
- **(a) ErrorMAX `logout`** (net.rs:734): Ruby crashes the process (exception outside every rescue, teardown unbinds). Rust only kills that connection's task: `reactor_crash` is reached only for `Err`, and the panic unwinds out of `run_conn`. JoinSet swallows it (net.rs:405) and the process keeps serving.
- **(b) `unbind`** (net.rs:799): Ruby rescues, prints the message and logs "Connection unbind". Rust unwinds the task: the unbind log line and `service.after` (the MultiDuel/AI list sync) are skipped. In Game, a newly created AI (from `change_player_to_ai`) joins the tick lists only at the next `after` / `tick` of some other connection or duel.
- **(c) Push-out:** a panic inside the pushed-out connection's `leave` (its `Control::PushOut` runs under `rescued`) drops the `Ack` without `raise`. `done.await` then gives `None`, and the logging-in connection goes on to `online.regist`, `login_cert` and `do_login` (game.rs:1418-1425, matching.rs, raid.rs). Ruby: the exception from `pushout` propagates into `login`, and do_command's rescue skips `regist_connection`, `login_cert` and `do_login`.
- **(d) TERM `exit_logouts`** (net.rs:613): a panic ends that connection's task without the trap's `each_value` stopping, unlike `trap_raised`.

### F4. Game: a Watch-recording cache failure no longer freezes the duel, and it drops the rest of the queued packets (MEDIUM; CONFIRMED)

- **Ruby** duel_controller.rb:1636-1643 → watch_duel.rb:103-107: `set_cache_act_command` → `CACHE.set(...)` runs inside every duel handler of a watched match, right after the `sc_*` call. Dalli raises `RingError` when memcached is down. The exception leaves the handler mid-event. The engine context keeps an `:active` entry, and `event_resume` never resumes `:active` (context.rb:99-110), so **that duel is frozen**. Packets generated before the raise went out. Nothing after it is generated.
- **Rust:**
  - The handler only queues a marker: `rec()` → `c.send(MSG_WATCH, ...)` (duel_ctrl.rs:237-242). The engine step completes normally.
  - Then game.rs:449-458 runs `watch.set_cache_act_command(&self.pool, ...).await?` inside `pump`.
  - On the error, `pump` returns early. **The rest of this side's queue and the whole other side's queue (`queued[1]`, already `mem::take`n at game.rs:430-434) are dropped unsent.** The duel is not frozen: the next tick advances it.
  - Players therefore miss packets for phases the server did run, and the client desyncs while the server state moves on. Ruby instead stalls with a consistent prefix of packets.
- **Trigger:** memcached unavailable (or an rs_cache DB error in `UNLIGHT_MEMCACHE=sqlite` mode) during any watched PvP duel (`WATCH_MODE_ON = true`).

### F5. Raid: an exception in a Raid listener no longer stops the engine step (MEDIUM; CONFIRMED)

- **Ruby** raid_controller.rb:280-328: each of the ten phase handlers is `send_damage_handler; boss_duel_finish_check; super(...)`. The damage, heal, buff and bonus listeners (212-224, 433-480) do DB / profound work inline. An exception in any of them:
  - skips `super` (the phase packet), and
  - leaves the engine mid-event with an `:active` context, so the raid duel stays frozen (as in F4).
- **Rust:**
  - raid.rs:220-233 `step()` stores the error in `st.err` and turns the rest of this run's raid listeners into no-ops. The engine itself keeps going.
  - duel_ctrl.rs:912-916 calls `pre_phase` and then `on_side_event(w, h, src, ret)` **unconditionally**, so the phase packet is still sent and later phases still run.
  - `run()` (raid.rs:609-626) returns the error only after the step. The next run starts with `err` cleared.
- Concrete triggers already modelled as errors in Rust (so Ruby raises there):
  - `pl.avatar_name` nil → `force_encoding` (raid.rs:384)
  - `@boss_name[...]` nil
  - `pl.damage` nil
  - `need_profound` nil (profound row gone)
  - any DB or cache error in `ProfoundLog` / `Profound` calls, including `set_damage_log`, `update_damage_count` and `send_score` → `pk(nil)`
- Ruby freezes the boss fight for that player. Rust lets it continue. During the continued step, damage dealt is applied locally but not logged (the listeners are muted for the rest of that run). In the next run, `send_damage_handler` retries from the same `@get_log_id`.

### F6. Watch: an unknown recorded handler name aborts the batch and the tick; Ruby only warns (MEDIUM; CONFIRMED; this corrects r1/10-duelctrl-watch.md)

- **Ruby** watch_controller.rb:1305-1316:
  ```ruby
  cmds.each do |cmd|
    self.send(cmd[:func], cmd[:args]) if cmd
    break if @watch_duel==nil||@watch_duel.watch_finish
  end
  ```
  `self` is the WatchServer connection. `WatchController` does not define `pl_entrant_hide_move_action_handler`, and WatchServer does not include DuelController. So `send` reaches `ULServer#method_missing` (ulserver.rb:146-148): `SERVER_LOG.warn("WatchServer:Command [...] is Undefined")` returns nil, and **the remaining commands of the batch run**. The other audiences of `all_duel_update` are updated in the same tick.
- **Rust** watch.rs:1328:
  ```rust
  other => bail!("undefined method `{other}' for #<Protocol::WatchServer>"),
  ```
  `duel_update` (watch.rs:1348 `self.dispatch(...)?`) aborts the batch: the packets of every later command in it are never sent (the commands were already fetched and consumed by `get_next_act_command`). `all_duel_update` (watch.rs:1460 `r?`) then skips every later audience for that tick.
- **Trigger, normal play:** the Game side records `pl_entrant_hide_move_action_handler` (duel_ctrl.rs:1196-1199, duel_controller.rb:836-839) whenever a hidden chara moves in fog. That is the hiding passive (`@hiding`, chara_card.rb:19692 ff., FEAT_KIRIGAKURE) when `entrant.rb:609` takes the `hide_move_action` branch.
  - Ruby viewers just never see that move.
  - Rust viewers lose the rest of that 1 s batch (other moves, phase packets), and other viewers on the server stall one tick.
- I compared every `"*_handler"` literal in duel_ctrl.rs with the WatchServer dispatch arms (watch.rs:1008-1330). This is the only recorded name the outer dispatch lacks.
- The inner `RealDuel::apply` fallback (watch.rs:796, `#<Unlight::WatchRealDuel>`) is correct: WatchRealDuel has no `method_missing`.

### F7. AuthServer `logout` does not log the `do_logout` method_missing warning (LOW, log only; CONFIRMED)

- **Ruby:** AuthServer defines no `do_logout`. `ULServer#logout` (ulserver.rb:204-212), run from the `logout` command or the ErrorMAX branch, calls it, and `method_missing` logs `AuthServer:Command [do_logout] is Undefined` at WARN before `[LogOut]`.
- **Rust** auth.rs:389-395 logs only `[LogOut]`.

### F8. GlobalChat `sending_help_list`: the block check is one query before the loop instead of one per recipient (LOW; CONFIRMED, only with a DB error)

- **Ruby** global_chat_controller.rb:110-118 calls `FriendLink::is_blocked(...)` inside `@@sending_key_list.each`, only for recipients on the same server type. A DB error there leaves the loop after the help went to the recipients before it, and `@@sending_idx` is not advanced.
- **Rust** global_chat.rs:384-393 runs the block query once before the loop, also when no recipient matches. The same error sends no help at all. A failure is also possible on ticks where Ruby would run no query.

## (C) Checked and equal / unreachable

- **R2 detail:** after a handler error, Rust keeps what the handler queued (net.rs:748-756), and Lobby/Quest/Raid flush the avatar events queued before the error (lobby.rs:762-769, quest.rs:1153-1160, raid.rs). That matches Ruby, where listeners send as they fire. On a **panic**, though, that `r.is_err()` flush does not run, so events queued before the panic are lost. This needs a panic in a Lobby/Data/Quest avatar path (LOW, part of F3's class).
- **ErrorMAX loop continuation:** Ruby keeps processing the chunk's later commands after `logout`, and Rust does too (net.rs:730-741). Same.
- **`check_connection_sec`** (Game/Match), timer-driven `unbind`: Rust runs it under `rescued` via `Control::CheckSec`. Ruby's unbind rescue makes each socket independent, as in Rust. `delete_connection` before a failing `do_logout` removes the socket from the check list in both.
- **Match 60 s timer:** `check_boot` and then `update_login_count` in one scope. Rust's `check_boot` returns before the count on an error (matching.rs:517-557). Same.
- **Match CPU pop timer:** Ruby runs it, but `CPU_POP_TABLE` is all false, so it is a no-op. The radder CPU timer is disabled (`RADDER_CPU_POP_ENABLE = false`). Rust has neither timer, and that is equivalent.
- **Watch `do_logout`'s `release_object` error branch** (watch.rs:1653): it swallows an error Ruby would propagate (Ruby would skip `@player = nil` / `close_connection`). The error needs `viewer.player_id == None` while `session.player` is set. Negotiation sets both together, and the push-out clears both, so it is UNREACHABLE.
- **`get_real_money_item` transaction:** BEGIN/COMMIT/ROLLBACK on every `?` path. No panic site inside, so it is never left open.
- **`FriendLink#status` refresh rescue:** unreachable (the link was read in the same callback).
- **Game `apply_results` / finish handlers:** `?` stops at the first raising listener in Ruby's order (finish_game → side 0 → side 1), and the same happens here. Deferring `MSG_FINISH` to `pump` only changes the engine's context state after a duel that is already finished, so there is no observable difference beyond F4/F5's class.
- **`method_missing` elsewhere** (Game `sc_actioncard_info`, Match `sc_add_notice`, Quest/Lobby/Match undefined commands): each `bail!` is the last statement of its handler, so the difference is log-only (ERROR vs WARN, already known).

### Residual gaps

- I did not trace every engine function reachable from `pump` and `leave` for panic sites. F1 and F3 are established by mechanism (any engine panic, including DB errors turned into panics).
- I did not check whether `RealDuel` (Watch replay) panics anywhere inside `dispatch`. If it does, that kills the Watch timer task the same way as F1.
- Ruby's non-StandardError exceptions (SystemStackError from deep recursion) escape every `rescue => e` and crash the process. Rust's equivalent, a stack overflow, aborts with no teardown. I did not look for a reachable deep recursion.

## Counts

| Severity | Findings |
|---|---|
| High | 0 |
| Medium | 4 (F1, F4, F5, F6) |
| Low | 4 (F2, F3, F7, F8) |

- Ruby rescue scopes in scope: 8 kinds (R1–R8), covering 13 do_command, 12 unbind and about 40 timer instances. All are mapped.
- Ruby no-rescue escape routes: 6, all mapped.
- Rust boundaries: `rescued` (2 sites), `reactor_crash` (4), engine catch_unwind (3), 21 spawned tasks. All reviewed.
