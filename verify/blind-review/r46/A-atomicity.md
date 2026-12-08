# Round 46 A: atomicity of handlers inside one process (rust-backend 958e7bd)

Read only. I followed the blindness rules and judged the code alone, ignoring Rust comments that claim parity. Rust was read from the 958e7bd extraction in r44/src (tests/ and *.md removed). Ruby was read with `git show 958e7bd:app/server/...`.

## (A) Execution model and sites traced

### A1. Ruby
- Each server is one process running one EventMachine reactor. There are no yields anywhere in the server code. A grep of app/server/src finds no `EM.defer`, `next_tick`, `add_timer`, `Thread.new`, `Fiber`, `Mutex` or `Queue`.
  - The only `sleep` calls are in the batch ranking scripts (weekly_duel_ranking.rb:200, weekly_quest_ranking.rb:203).
  - The only timers are `EM::PeriodicTimer`.
  - Sequel (single thread) and Dalli are synchronous.
- So every receive_data, timer and unbind callback runs to its end before any other callback starts. When a callback calls into another connection (pushout, `sc_*` on another socket, `MultiDuel.update` walking every duel), that call runs synchronously at the point of the call.
- There is one explicit `DB.transaction`, at avatar.rb:2573 (PaymentLog). Sequel also wraps every model `save` and `destroy` in its own transaction (`use_transactions` is on by default).

### A2. Rust
- **Runtime.** `#[tokio::main]` (main.rs:67) is a multi-thread runtime. There is one service per process (main.rs, `match args.service`).
- **Global reactor lock.** net.rs:512 defines `static REACTOR: tokio::sync::Mutex<()>`. A guard on it is held for the whole of every callback:
  - a connection's read turn: `lock_reactor` (net.rs:1113), then `dispatch` of up to 10 chunks (net.rs:1137-1158);
  - the unbind (net.rs:1214-1257);
  - every timer callback: every `tokio::spawn` timer in services/* and ticks.rs:107 takes `timer_reactor(&timer)` before its body. I checked all 18 spawn sites listed by grep. The others are the signal watchers (net.rs:97/107) and the per-connection writer (net.rs:1038), which only writes frames.
- **Consequence.** An `.await` inside a handler (sqlx, memcached in db/cache.rs, `st.lock()`, `block_in_place` + `block_on` in raid.rs:125 and rule/live.rs:33) cannot let another connection's read, another timer, or an unbind run in the same process.
- **Control messages.** These are the one way code runs outside the guard. A callback reaches another connection through its control channel, and the target connection's own task runs the message (`run_control`, net.rs:800) without holding REACTOR.
  - `ControlTx::send` increments `IN_FLIGHT`, and dropping the `Lent` decrements it (net.rs:533-560).
  - Every lock acquisition, in `reactor()` (net.rs:758) and `lock_reactor` (net.rs:772-798), waits for `settled()` (IN_FLIGHT == 0) after it gets the mutex, so the next callback starts only after every message the previous callback sent has been handled.
  - What can run concurrently with the rest of the sending callback:
    - **Acknowledged messages: no real concurrency.** The sender waits on the ack, so the target runs at the point of the call, as in Ruby. These are:
      - PushOut, all 13 services: lobby.rs:575, data.rs:269, chat.rs:266, global_chat.rs:521, auth.rs:199, raid_chat.rs:186, raid_data.rs:331, raid_rank.rs:158, quest.rs:1082, raid.rs:1288, game.rs:1622, matching.rs:1916, watch.rs:1771;
      - CheckSec (game.rs:376-380, matching.rs:638-642);
      - DuelTick and AiTick (ticks.rs:166-178, one connection at a time).

      No sender holds `st` while it waits, so there is no deadlock. Game, Match and Watch handlers lock `st` only after `session.login`.
    - **Messages sent without waiting for an ack** do run concurrently with the rest of the sender's callback (and, for different targets, with each other). These are:
      - KeepAlive, all services;
      - `Send` in Chat, Game, Match and Watch;
      - `SendHelp` in GlobalChat.

      Their handlers only append frames to the target's own `pending` (send order is the r40 theme), with two exceptions:
      - Auth's KeepAlive also writes a log line.
      - Match's `take_avatar_refresh` (matching.rs:971) runs at the start of every Match control message. It takes the socket's `av_refresh` snapshot (a full-row copy) under `st` and applies it to the target's own `conn.avatar`. Applying snapshot R1 and then R2 gives the same result as R2 alone, and the target reads `conn.avatar` only in its own later callback (after `settled()`), so nothing is observable.
- **One database connection.** `db::connect_server` uses one SQLite connection (db/mod.rs:40-42). The explicit transactions are `transaction_begin`/`transaction_end` (db/mod.rs:119-142), used at:
  - duel_load.rs:683 (deck destroy);
  - live_avatar.rs:909 (destroy);
  - live_avatar_money.rs:455 (= avatar.rb:2573).

  Each one begins and ends inside one callback that holds REACTOR. The only database users outside REACTOR are acknowledged control handlers (Quest/Raid/RaidChat/RaidData/RaidRank PushOut logout, Raid DuelTick listeners), and their senders are not inside a transaction while they wait. So no other task's statement can land inside another task's BEGIN…COMMIT.

### A3. Check-then-act sites I traced (all atomic in Rust, for the reason in A2)

| Server | Site (Rust) | Two-connection race tried | Result |
|---|---|---|---|
| Match | `room_join` matching.rs:785 (CsRoomJoin :1686/:1759), create, quickmatch, `room_exit` inside `leave` :2025 | two players join the last slot in the same tick; join versus owner exit | serial under REACTOR with `st` held: same |
| Match | timer `check_connection_sec` :631 versus a read | stale unbind versus cs_room_join | CheckSec is acknowledged per connection and the timer holds REACTOR: same |
| Raid | `boss_duel_finish_check` raid.rs:433-470, `set_damage` :370, score :578 (block_in_place inside the DuelTick control) | two attackers finish the boss in one 0.3 s walk | the walk acknowledges one connection at a time, and each connection's database work completes first: same (cross-process is r44) |
| Quest/Raid/Game | `ticks::spawn` walk (ticks.rs:116-133) versus `after()` list sync | duel ends during its own update | `after` runs before the ack: same index-skip semantics (r27/r29) |
| all 13 | `session.login` / `online.regist` / PushOut | the same player logs in twice concurrently | the second login's read waits for REACTOR, and PushOut is acknowledged: same |
| Lobby | CsFriendApply lobby.rs:611, friend confirm, shop, gacha, combine | crossing friend applies; two purchases | serial: same |
| GlobalChat | help list `state` plus `gate` (global_chat.rs:250/272/285) versus the RAID_HELP and PRF timers | help send versus timer | the timers hold REACTOR: same |
| Watch | `all_duel_update` watch.rs:1478 versus cs_watch_start/cancel | viewer leaves during an update | the timer holds REACTOR and `st`: same |
| Chat / RaidChat / RaidData / RaidRank / Data / Auth | channel member lists, comment cache, rank cache, online map | join/leave crossing | serial: same |
| process-global statics | `KERNEL` RNG (rng.rs:188), `PLAYING_PRF_HASH`, `RANKING_STR_SET`, `CPU_DECK`, `SCRIPT_SET`, cache.rs `SERVER` | interleaved consumption | used only under REACTOR or inside an acknowledged control: same |

## (B) Findings

### B1 (medium; crafted client): one Match connection can freeze the whole Match process
- **Confidence:** CONFIRMED from the code paths. Not run.
- **Mechanism.**
  1. Every logged-in Match socket's unbind sends a control message to itself. `leave` (matching.rs:2025-2075) puts `out.to(k, sc_channel_exit_success())`, and `deliver` (matching.rs:665-667) sends it to `st.c(k)`. That is the socket's own `socks` entry (key `-(ctx.id)`, set by `own_key` :871-881), so the send is `c.tx.send(Control::Send(..))` into its own channel. The entry is removed only afterwards (:2061-2064).
  2. The unbind runs in the final block of `run_conn` (net.rs:1214-1257), where nothing reads `control_rx` any more. The `Lent` stays queued. `IN_FLIGHT` stays ≥ 1 until `control_rx` is dropped, which happens only when `run_conn` returns, after `drop(ctx); let _ = writer.await;` (net.rs:1270-1271).
  3. `writer.await` waits until the writer task (net.rs:1038-1045) has `write_all`'d every frame already handed to `out`. Nothing limits how long that takes.
  4. While it waits, every other read turn (`lock_reactor` → `settled()`, net.rs:791-797) and every timer (`reactor()` → `settled()`, net.rs:765) of the process holds or waits on REACTOR and blocks.
- **Trigger.** A client logs in to Match and shrinks its receive buffer. It sends commands with large replies without reading them (for example, many `cs_request_match_list_info` calls), so the server's send buffer fills and the writer blocks in `write_all`. It then half-closes (`shutdown(SHUT_WR)`).
  - The server reads EOF (net.rs:1105), unbinds, and queues the self-message.
  - The task then sits in `writer.await` for as long as the attacker's OS answers zero-window probes with a zero window, which is indefinitely, because TCP's persist timer never gives up on a responsive peer.
- **Ruby.** EventMachine keeps outbound data in user space and never blocks. Unbind discards the descriptor's pages, and other sockets and timers go on.
- **Rust.** No other Match player's command is processed, and no Match timer runs (CPU pop, `check_boot`, `check_connection_sec`), until that peer reads or resets.
- **Reachability.**
  - Normal play: no. A client that closes normally gets an RST on the next write, so the writer fails at once. A frozen client sends no FIN; its unbind comes from CheckSec instead, inside a control handler, and `lock_reactor` drains that self-message before the final unbind (net.rs:1188).
  - Needed: a crafted client with any valid account.
- **Same mechanism elsewhere (LIKELY, not traced to a guaranteed message):**
  - Game: `do_logout` → `flush(st, me)` (game.rs:1177) and an in-duel `logout_duel` send to the side's own tx. A closed side stays in `st.sides` while `s.duel.is_some()` (game.rs:401), and later `send_to` calls from the opponent's commands reach it.
  - Watch: a viewer marked `gone` but still in `audience` (watch.rs:1872-1881) gets `Control::Send` from the 1 s `all_duel_update` (watch.rs:1491).

  Either one stalls its process only while that dead connection's writer is blocked, which again needs a peer that does not read.
- **Fix idea.** Drop `control_rx` (or drain it) before `writer.await`, or do not wait for the writer while holding live `Lent`s. Also, `settled()` should not count messages queued to a connection whose unbind has finished.

No other intra-process atomicity difference was found. Every interleaving built in A3 gives the Ruby (serial) result.

## (C) Gaps
- I did not check the implicit transaction of Sequel model `save`/`destroy` around hooks (for example, the `after_create` Binder deck in avatar.rb:109). It only matters if the hook's INSERT raises, which needs a broken schema.
- I did not run the B1 scenario. The persist-timer behaviour is standard Linux TCP. I did not measure the exact buffer sizes needed.
- The ordering of frames sent in Control messages relative to direct sends was left to r40.

## Counts
- Execution model: fully serialised per process (REACTOR mutex plus the IN_FLIGHT `settled()` barrier). Control-message paths checked: 41 (13 PushOut senders, 2 CheckSec, 2 duel/AI tick paths, 18 spawned timers, plus fire-and-forget handlers in 13 services). About 20 check-then-act sites traced across the 13 servers.
- Findings: 0 high, 1 medium (B1, crafted client), 0 low. B1's Game and Watch variants are noted as LIKELY.
