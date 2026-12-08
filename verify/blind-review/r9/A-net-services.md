# Round 9, area A: net.rs, scripts.rs, duel_ctrl.rs, services/*

Repo `rb` = c0c9197. Diffed against 1990ea3. Ruby `app/server` is unchanged.
Blindness rules were followed. I read no tests, fixtures, tools/compare, legacy, READMEs, commit messages or memory, and I ignored parity claims in comments.

## (A) Status of earlier findings

| # | Status | Evidence |
|---|---|---|
| r6 N1: a timer close writes every page and reads nothing | **FIXED, with a residual (NEW-2)** | net.rs:822-842. When `write_before_close` is set, the code now flushes, then reads and dispatches up to 10 chunks through `dispatch` (sends are dropped because `closing && !keep_pending`), then calls `write_pages()` once (≤16 pages). This matches EM's order (Read, then Write ≤16, then cleanup). |
| r6 N2: TERM `exit_logouts` writes the backlog | **FIXED** | net.rs:614-617 now clears `pending` and `backlog` instead of calling `flush_all`. `flush_all` was removed. |
| r6 N3: CheckSec reaches a connection between its close and its unbind | **FIXED** | EOF and read errors now set `ctx.closing = true` (net.rs:740, 756). `Control::CheckSec` returns at once when `ctx.is_closing()` (game.rs:1550-1554, matching.rs:1738-1742), so `deliver_on_close` and `write_before_close` are never set for such a connection. |
| r6 N4: epoll approximations (writability, foreign close, per-connection CheckSec fan-out, tokio readiness) | STILL OPEN | Code unchanged. These are inherent approximations. |
| r7 F1: a Game tick panic in `pump` kills the timer task | **FIXED** | game.rs:400 wraps `pump` in `crate::net::rescued(...)`. The panic is logged as `GameServer: [DUEL:/AI:] fatal error`, `raised = true` ends the walk, and the next firing runs. |
| r7 F2: Quest/Raid tick walk continues after a pump panic | **FIXED for the walk; the World-loss sub-point is STILL OPEN** | quest.rs:1175/1192 and raid.rs:1364/1385 now run `rescued(self.pump(..))`. The panic becomes `raised = true`, `ack.send(true)` is sent and the walk stops. The log prefix is now `[QUEST:]`/`[RAID:]`/`[AI:]`. Still open: quest.rs:577 `conn.world.take().unwrap()` runs before `w.ev(Obj::Reward(0), "reward_event")` (quest.rs:593). A panic there drops the World. Ruby keeps `@reward`, so a later `cs_result_*` still acts on it. |
| r7 F3: panics outside `rescued` (ErrorMAX logout, unbind, push-out ack, TERM logout) | STILL OPEN | net.rs `dispatch` calls `service.logout` without `rescued` (net.rs:641). `service.unbind` (net.rs:843) and `exit_logouts` are not wrapped either. |
| r7 F4: a Watch cache failure drops queued packets and does not freeze the duel | **CHANGED (mostly fixed); residual in NEW-1** | duel_ctrl.rs:240-247: `rec` now records how long the other side's `out` queue was. game.rs:451-483 writes the recording side's markers before any send. On the first failure it truncates that side at the marker and the other side at the recorded length. game.rs:534-545 sets `frozen`, which makes `tick` skip both the duel update and the AI update (game.rs:388). Only side 0 (the `cs_match_start` caller, game_controller.rb:96) records, so the cross-side order is exact. |
| r7 F5: a Raid listener error does not stop the engine step | **FIXED; log residual in NEW-3** | raid.rs:224-247: `step` now does `panic_any(ListenerRaised)` after storing the error. This unwinds through `pre_phase` (duel_ctrl.rs:916), so `on_side_event` (the phase packet, Ruby's `super`) is skipped. `run` turns it back into the stored error (raid.rs:636-638). |
| r7 F6: Watch undefined handler name bails | **FIXED** | watch.rs:1329: `tracing::warn!("WatchServer:Command [{other}] is Undefined")` and the batch continues. This matches ulserver.rb:146-148 `method_missing`. |
| r7 F7: Auth `do_logout` method_missing WARN | STILL OPEN (log only) | auth.rs is unchanged. |
| r7 F8: GlobalChat block check is one query before the loop | **FIXED** | global_chat.rs:384-430: recipients are snapshotted in `@@sending_key_list` order, and the friend_links block query now runs once per recipient whose server type matches, inside the loop. A nil `@player` raises at its position in the order. This runs under `net::reactor()` (global_chat.rs:168), so the snapshot cannot be raced. The query equals `get_black_list` (`server_type IS ?` equals Sequel's `=`/`IS NULL`). |
| r7 N2: NULL `avatars.name` gives "" instead of raising | STILL OPEN (unreachable without corrupt data) | game.rs:282, 666, 673, 928; quest.rs:424; raid.rs:764; watch.rs:1380, 1528 still use `unwrap_or_default()`. |
| r7 send-fields N1: Ruby 2.7 FrozenError on `AI.name` | Pending the user's decision; not counted | |

## (B) New findings in the changed hunks

### NEW-1. F4 residual: on a Watch cache failure the Rust engine has already run past the raise point. `frozen` only stops ticks (LOW-MEDIUM, LIKELY)
- **Ruby** (duel_controller.rb:1636-1643, watch_duel.rb:103-107):
  - The `CACHE.set` raise ends the handler right after its `sc_*` call.
  - Nothing after that point runs: the other finish listeners of that event, the rest of the phase function, and the following phases.
  - The context entry stays `:active` (context.rb:99-110), so `event_resume` never runs it again.
  - The duel state is left exactly at the raise point.
- **Rust**:
  - The engine step finishes completely before `pump` runs. `rec` only queues a marker (duel_ctrl.rs:240-247).
  - game.rs:451-483 truncates the packets and game.rs:534-545 clears `out` and sets `frozen`.
  - However, the `World` has already applied every later event of that step: state changes, the next phase start and its suspend for input, possibly `duel.finished = true`.
  - `frozen` is checked only in `tick` (game.rs:388).
- **Observable effects:**
  - Client commands after the freeze (`cs_move_card_add`, `cs_set_direction`, card rotate, and so on) run against a later engine state than Ruby's. They can be accepted, and can produce packets, where Ruby's stalled state would not.
  - If the step finished the duel, `apply_results` never runs (the `MSG_FINISH` was truncated). Leave and abort paths then see `d.w.duel.finished == true`, while Ruby's duel is unfinished. `sync_ticks` drops the duel tick for the same reason (game.rs:418).
  - `frozen` also skips the AI tick. A proxy AI created by a later logout (`change_player_to_ai`) therefore never runs in Rust. Ruby's `AI.update` still resumes the AI's own context (ai.rb:96-98). This is low impact: the AI waits on duel phase events that no longer come.
  - Edge case, probably unreachable: a marker queued after `MSG_FINISH` on the recording side is handled in the next `pump` loop. By then `queued[1-s]` is `rest + after`, so the stored `other` index refers to the old queue and keeps too many packets.
- **Trigger:** memcached (or the sqlite `rs_cache`) fails during a watched PvP duel.
- **Fix direction:** to be exact, the cache write has to happen at `rec` time inside the engine, unwinding like Raid's `ListenerRaised`. Alternatively, snapshot the World before the step.

### NEW-2. N1 residual: a timer close that races an in-flight read gets two read rounds and two page writes (LOW, LIKELY; timing-dependent)
- **Sequence:**
  - Ev::Read takes `lock_reactor` (net.rs:767). While it waits, `run_control(CheckSec)` closes the stale connection and sets `write_before_close`.
  - The Read arm then dispatches the chunk and up to 9 more reads (net.rs:771-800). If `write_after_read` was set (backlog non-empty at the loop top), it calls `write_pages()` (≤16 pages).
  - After `break 'conn`, the unbind block (net.rs:822-842) does **another** up-to-10 reads with dispatch, and **another** `write_pages()`.
- **EM:** one turn does timer, then Read (≤10 reads in total), then Write (≤16 pages), then cleanup.
- **Result:** in this interleaving Rust can dispatch up to 20 chunks and write up to 32 pages.
- **Trigger:** a stale Game or Match connection (no keep-alive within the interval) that is sending data at the moment the check fires, with more than 16 queued pages, or more than 10×16 KiB of input pending.
- **Fix direction:** skip the unbind-block read and write when the read path has already run in this "turn" (for example, clear `write_before_close` after the Read arm's `write_pages`).

### NEW-3. Raid: a listener error during a tick is logged twice, the first time as "panic" (LOW, log only; CONFIRMED)
- raid.rs:1355-1366 (DuelTick) and 1376-1387 (AiTick) run `run(conn, |w| w.duel_update_rescued() / ai_update_rescued())`.
- The new `panic_any(ListenerRaised)` (raid.rs:244) is caught first by `duel_update_rescued`'s `catch_unwind` (rule/duel.rs:230-237). `panic_message` gives `"panic"` for this payload, so it logs `RaidServer: [RAID:] fatal error panic`.
- `run` then returns the stored `st.err` through `err.map_or(Ok(()), Err)`. That logs a second line, `RaidServer: [RAID:] fatal error <real message>`.
- The default panic hook may also print a `panicked at` line to stderr.
- **Ruby** (raid.rb:39-53): one `fatal error <message>` line.
- Game state is the same: the walk stops once (`raised = true`) in both.

### NEW-4. `EvServer::Game` treats `slot_card_get_event` as listened from login; Ruby adds that listener only when a reward starts (LOW, LIKELY; needs a stuck avatar-event chain)
- **Ruby:** game_controller.rb:284-295 `regist_avatar_event` registers the achievement events (ACH set), `drop_achievement_event`, `item_use_event` and `item_get_event`. `add_finish_listener_slot_card_get_event` is added only in `duel_finish_handler`, when the reward game starts (game_controller.rb:228).
- **Rust:** game.rs:1484-1487 sets `EvServer::Game` at login, and ev_chain.rs:109-111 `listens("slot_card_get_event")` is true for Game.
- This matters only for `EvChain::fire` on a `:return` chain: `_ if listened => bail!("undefined method `[]' for nil")` (ev_chain.rs:230). If `slot_card_get_event` fires as the last entry of a `:return` chain before any reward in that Game session, Rust raises and Ruby does not.
- Related cross-area note (data.rs, not in this round's diff): the Data server's avatar (data.rs:417) keeps `EvServer::None`. Ruby DataServer's `regist_avatar_event` (data_controller.rb:170-176) registers the four ACH listeners, so the same `:return`-chain case is inverted there.

### NEW-5. GlobalChat `sending_help_list` omits two Ruby INFO lines (LOW, log only; pre-existing code, found while re-reviewing F8)
- global_chat_controller.rb:97 logs `[sending_help_list] #{@@recipient_list.keys.size}`.
- global_chat_controller.rb:111 logs `help sending!! idx:#{@@sending_idx} set_cnt:#{@@sending_set_cnt}`.
- global_chat.rs:353-432 logs only the `key:/help:` and `had sent num:` lines.

### Notes (not counted)
- `net::Uncaught` (net.rs:670-679) and its `reactor_crash` branch in `dispatch` are not constructed anywhere in the crate (grep). It is dead code for now.
- `dispatch` (net.rs:623-667) was extracted from the old inline loop. I compared it line by line with the removed code; it is identical apart from the unused `Uncaught` branch.
- quest.rs:311: `cpu_deck_card_inventories` (the cached CPU_DECK association) replaces a fresh COUNT. This mirrors Ruby's cached `card_inventories` on the `@@CPU_DECK` object. The cache semantics belong to the duel_load reviewer.
- raid_data.rs:235: `existing_links(pool, owner.player_id, av.row.player_id, ..)` now passes NULLs as `IS NULL`, matching Sequel (raid_data_controller.rb:176). This is correct.
- The `ev_chain::EvServer` assignments were checked against every Ruby `regist_avatar_event` call site:
  - Lobby: lobby_controller.rb:93, 881 ↔ lobby.rs:353, 869
  - Quest: quest_controller.rb:519 ↔ quest.rs:204
  - RaidData: raid_data_controller.rb:283 ↔ raid_data.rs:124
  - Raid: raid_controller.rb:665 ↔ raid.rs:1271
  - Match: match_controller.rb:912 ↔ matching.rs:1446
  - Game: game_controller.rb:316 ↔ game.rs:1485
  - Apart from NEW-4, the listener sets match each controller's registrations.
- scripts.rs: only the visibility of `ruby_integer` changed (it is used by db/scenario.rs, which is out of scope).

## Scope and coverage table (changed hunks, 1990ea3..rb)

| Rust file / hunk | Ruby counterpart | Status |
|---|---|---|
| net.rs `rescued` pub(crate) | — | same |
| net.rs remove `flush_all` / `exit_logouts` clear | EM `~EventMachine_t` (TERM) | same (N2 fixed) |
| net.rs `dispatch` extraction | ulserver.rb `receive_data` / `do_command` | same |
| net.rs `Uncaught` | `rescue => e` vs ScriptError | dead |
| net.rs EOF sets `closing` (2 hunks) | EM `ScheduleClose` → cleanup same turn | same (N3 fixed) |
| net.rs timer-close read and write | EM RunOnce: timer, Read ≤10, Write ≤16 | DIFF (NEW-2, race only) |
| scripts.rs `ruby_integer` pub | — | same |
| duel_ctrl.rs `rec` other-length | duel_controller.rb:1636 | same (feeds NEW-1) |
| game.rs `frozen` field and init (3 hunks) | context.rb stuck `:active` | DIFF (NEW-1) |
| game.rs tick `rescued(pump)` | game.rb:52-66 timer rescue | same (F1 fixed) |
| game.rs pump watch-write and cut | duel handlers + watch_duel.rb:103 | DIFF (NEW-1) |
| game.rs `EvServer::Game` | game_controller.rb:284-296 | DIFF (NEW-4) |
| game.rs CheckSec `is_closing` | gameserver check_connection_sec | same |
| global_chat.rs per-recipient block query | global_chat_controller.rb:110-118 | same (F8 fixed); logs NEW-5 |
| lobby.rs ×2 `EvServer::Lobby` | lobby_controller.rb:93, 881 | same |
| matching.rs `EvServer::Match`, CheckSec | match_controller.rb:912; matchserver check | same |
| quest.rs `EvServer::Quest`, cached inventories, `rescued(pump)` ×2 | quest_controller.rb:519; quest.rb:39-53 | same (F2 walk fixed) |
| raid.rs `step` unwind, `ListenerRaised`, `run` | raid_controller.rb:280-328 | same state; log DIFF (NEW-3) |
| raid.rs `EvServer::Raid`, `rescued(pump)` ×2 | raid_controller.rb:665; raid.rb:39-53 | same |
| raid_data.rs import, `EvServer::RaidData`, `existing_links` | raid_data_controller.rb:176, 283 | same |
| watch.rs method_missing warn | ulserver.rb:146-148 | same (F6 fixed) |

## Coverage stats
- Changed hunks in scope: 33 in total. All 33 were reviewed (100%).
  - net.rs 7, scripts.rs 1, duel_ctrl.rs 1, game.rs 7, global_chat.rs 1, lobby.rs 2, matching.rs 2, quest.rs 3, raid.rs 5, raid_data.rs 3, watch.rs 1.
- Earlier findings rechecked: 13 (r6 N1-N4; r7 F1-F8; r7 N2).
  - FIXED: 7 (r6 N1 (with residual), N2, N3; r7 F1, F5, F6, F8).
  - Partly fixed: 2 (F2: walk fixed, World loss open; F4: CHANGED, residual NEW-1).
  - STILL OPEN: 4 (r6 N4, r7 F3, F7, N2).
- New findings: 5. Low-medium: 1 (NEW-1). Low: 4 (NEW-2 race; NEW-3 log; NEW-4; NEW-5 log).
