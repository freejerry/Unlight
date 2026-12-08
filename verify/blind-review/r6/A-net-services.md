# Round 6, area A: net layer (epoll model), services, duel_ctrl, player/match_log/duel_load/live_avatar_duel, entrant

Repo `rb` = 1990ea3, diffed against fec02d6. Ruby (app/server) is unchanged. EventMachine 1.2.7 was read from the unpacked gem source (scratchpad gems/src/eventmachine-1.2.7, read only).

Blindness rules were followed. Parity comments in the Rust code were ignored.

## 0. Special check: EM.epoll, and EM's exact epoll ordering

### 0.1 Every server uses epoll (verified)
`grep 'EM\.epoll' app/server/src/*.rb` finds an unconditional `EM.epoll` right before `EM.run` in all 13 entry files:
- authentication.rb:39
- chat.rb:38
- data_lobby.rb:36
- game.rb:42
- global_chat.rb:37
- lobby.rb:38
- matching.rb:45
- quest.rb:29
- raid.rb:29
- raid_chat.rb:37
- raid_data.rb:38
- raid_rank.rb:38
- watch.rb:42

(unlight.rb is not a server.)

How EM applies it:
- `EM.epoll` is `t__epoll` (rubymain.cpp:1093). It calls `evma_set_epoll(1)`, which sets the global `Poller = Poller_Epoll` (cmain.cpp:805-811). This happens only `#ifdef HAVE_EPOLL`, which a Linux build has.
- `EM.run` creates the `EventMachine_t` with that poller.

**R5's E-8 is therefore wrong.** It claimed that only Quest, Raid, RaidRank, RaidChat and Watch use epoll. No server uses select, so the select order (Write then Read) never applies.

### 0.2 What one EM 1.2.7 reactor turn does (epoll)
`EventMachine_t::RunOnce` (em.cpp:570-600):
1. `_UpdateTime`.
2. **`_RunTimers`**: timer callbacks run.
3. `_AddNewDescriptors`.
4. **`_ModifyDescriptors`**: each descriptor that called `Modify()` since the last turn gets `epoll_ctl(MOD)` with its current `EpollEvent.events`.
5. **`_RunEpollOnce`**.
6. `_DispatchHeartbeats`.
7. **`_CleanupSockets`**.

Interest mask:
- `ConnectionDescriptor::_UpdateEvents` (ed.cpp:488-523) sets EPOLLIN always (when not paused). It sets EPOLLOUT iff `OutboundDataSize > 0` (`SelectForWrite`, ed.cpp:745-760).
- It only records the change (`Modify`, em.cpp:1863). The kernel mask is updated at step 4 of the **next** turn.
- So EPOLLOUT is armed for a turn's `epoll_wait` iff pages were queued at step 4 of that turn. That covers pages left over from earlier turns and pages sent by this turn's timer callbacks.
- Pages sent during step 5 do not arm EPOLLOUT for this turn.

`_RunEpollOnce` (em.cpp:608-679):
- The wait timeout is 0 when `NumCloseScheduled > 0` (em.cpp:771-773).
- For each returned event, in array order:
  ```cpp
  if (events & EPOLLIN)  ed->Read();
  if (events & EPOLLOUT) ed->Write();
  if (events & (EPOLLERR|EPOLLHUP)) ed->HandleError();
  ```
- So **Read first, then Write**. EPOLLOUT is reported only if it was armed and the socket is writable at `epoll_wait` time.

`ConnectionDescriptor::Read` (ed.cpp:797-903):
- Returns at once if the socket is already invalid.
- Otherwise it runs `for (i=0;i<10;i++) read(sd, buf, 16384)`. Each `r>0` is dispatched immediately (`_DispatchInboundData`, then the Ruby `receive_data`). The loop stops on `r==0`, on EAGAIN, on an error (which calls `Close()`, making the socket INVALID) or on `bPaused`.
- **It never checks `bCloseNow`.** Chunks that a `close_connection` follows are still read and dispatched within the 10-read limit.
- `total_bytes_read == 0` gives `ScheduleClose(false)`. EOF after some data in the same Read does *not* close this turn. The next turn's read sees EOF.

`close_connection` (not `after_writing`):
- It is `ScheduleClose(false)` (ed.cpp:237-253): `bCloseNow = true`, `NumCloseScheduled++`. Nothing is freed or closed yet.
- `_SendRawOutboundData` (ed.cpp:671-706) drops every later send (`if (IsCloseScheduled()) return 0`). Pages queued *before* the close stay in `OutboundPages`.

`Write` → `_WriteOutboundData` (ed.cpp:977-1190):
- **It does not check `bCloseNow`.**
- It returns without writing if the socket is INVALID, i.e. after a read error.
- Otherwise it hands at most 16 pages from the front of `OutboundPages` to one `writev`, and keeps a partial remainder.

`_CleanupSockets` (em.cpp:810-850):
- Runs after the I/O loop in the same turn. It deletes every descriptor with `ShouldDelete()` (`bCloseNow` or an INVALID socket).
- `~EventableDescriptor` fires UNBOUND (the Ruby `unbind`), then `Close()` (shutdown(SHUT_WR) and close).
- `~ConnectionDescriptor` frees every page not yet written (ed.cpp `~ConnectionDescriptor`).
- Unread kernel input is lost. Closing with unread input makes the kernel send RST.

### 0.3 Exact outcome for a connection X closed with `close_connection`

**(a) Closed by its own `receive_data` (read path)**
- The rest of the current chunk's commands run (`do_command` has no break). Up to 10 reads in total are dispatched. Every send after the close is dropped, but handler DB side effects happen.
- If EPOLLOUT was armed for this turn and the socket is writable, `Write()` runs after `Read()`. It writes up to 16 front pages: the old backlog first, then what this Read queued before the close.
- Then cleanup: `unbind`, and the remaining pages are discarded.
- If EPOLLOUT was not armed (no backlog at step 4), nothing is written. Everything queued is discarded.

**(b) Closed from a timer callback** (Game/Match `check_connection_sec` → `s.unbind` → `logout` → `close_connection`)
- The timer ran at step 2, so its pages (the `sc_keep_alive` and whatever `do_logout` sent before the close) arm EPOLLOUT at step 4.
- `epoll_wait(0)` then reports X:
  1. If X is readable, **`Read()` first dispatches X's unread input**. Commands run, their sends are dropped, and `@player` may be set again by a `negotiation`.
  2. If X is writable, `Write()` writes **at most 16 pages**.
  3. Then cleanup, which calls EM's own `unbind` (the second unbind).

**(c) Closed from another connection Y's callback** (pushout from Data, Lobby, Chat, Game, Match, Watch)
- If X's event comes *after* Y's in this turn's event array, X still gets `Read()` (its input is dispatched, its sends dropped). If EPOLLOUT was armed for X, it also gets `Write()` of up to 16 pages.
- If X has no event, or its event came earlier, X is just deleted at cleanup. Its pages are dropped.
- The order of the epoll ready list cannot be predicted from the application.

**(d) Unread input at the close**
- It is never dispatched, except by a `Read()` later in the same turn as in (a), (b) and (c).

**(e) Teardown on an exception or TERM**
- `exit` in the TERM trap, or an exception, leaves `run_machine`. `EM.run`'s ensure calls `release_machine`. `~EventMachine_t` (em.cpp:163-187) deletes every descriptor: it fires unbind and writes **nothing**.

### 0.4 Is this modelled in net.rs?
There is one generic loop (`net::run_conn`). All 13 services go through it (main.rs:96-205 `serve(...)`), so whatever net.rs does applies to every service equally. Its comments state the epoll order for all servers.

| EM behaviour | net.rs (1990ea3) | Verdict |
|---|---|---|
| Read before Write when a backlog existed | Loop top: `backlog` non-empty means armed. A non-blocking read is polled. With data: `early`, `write_after_read = true`. The commands run, then `write_pages()` (≤16). With no data: `write_pages()` only. | modelled |
| Reply queued before a close is written when armed (R5-4) | `close()`: `if write_after_read && !keep_pending { flush() }`, then the post-loop `write_pages()` (16 from the front), then `break 'conn`. The unbind block clears the rest. | modelled |
| Not armed: everything is dropped | `close()` clears `pending`. Earlier chunks' frames stay in `backlog`, are not written, and are cleared in the unbind block. | modelled |
| Up to 10 reads per turn, dispatched after a close (R5-3) | Inner `loop` with `reads >= 10` and a non-blocking poll; `if ctx.closing { break 'conn }` comes only after it. Sends after the close are dropped by `send()`. | modelled |
| EOF after data in the same Read closes next turn | `_ => break` from the inner loop. The next turn sees `Ok(0)`. | modelled |
| EOF with a backlog: Read, then Write 16, then cleanup | `Some(Ok(0))`: `write_pages(); backlog.clear(); break` | modelled |
| Read error makes the socket INVALID, so Write writes nothing | `Some(Err(_))`: `write_pages()` before the break | differs, but unobservable (the socket is broken) |
| Timer close: Write ≤16 pages, after Read | `write_before_close` leads to `flush_all()` in the unbind block: **all** pages, no read | **differs**: see N1 |
| EPOLLOUT needs a writable socket | It is assumed always writable (unbounded writer channel) | differs; edge case, see N4 |
| Close from another connection: Read/Write only if X's event is later in the turn | Depends on whether X's task was already waiting in `lock_reactor` with `early` set. Otherwise X's pages are dropped. | approximates nondeterministic EM (see N4) |
| Teardown writes nothing | `write_pages()` and `flush()` honour `crashed()` (R4-4 fixed). `exit_logouts` still calls `flush_all()` on TERM. | **differs**: see N2 |

### 0.5 Corrections to round 5
- **E-8 (select vs epoll): WRONG.** All 13 servers call `EM.epoll`, so every server runs Read then Write. No server follows the select order.
- **R5-3, corrected text:** `ConnectionDescriptor::Read` does up to 10 `read(16384)` calls and dispatches each one. It stops only on EAGAIN, EOF, an error or pause, never on `bCloseNow`. This holds for every server. It also covers a connection closed by a timer, or by another connection earlier in the same turn: if X is readable in that turn, its unread input is dispatched before cleanup.
  - Status in 1990ea3: **FIXED for the read path** (net.rs inner loop). **Not modelled for timer and foreign closes** (N1, N4).
- **R5-4, corrected text:** "epoll servers only" should read *all servers*. "In select mode nothing is written" does not apply.
  - The exact condition: EPOLLOUT armed at step 4 of the turn (pages queued before the turn's I/O, including by this turn's timers), and the socket writable at `epoll_wait`.
  - Then `Write()` sends the first ≤16 pages, which include the reply queued before the close if it is among them. Later pages and every send after the close are lost.
  - Status: **FIXED** (`write_after_read`), apart from the writability assumption (N4).
- **E-5 (timer send then close), refined:** the pages are written in the *same* `RunOnce` (timers, then `_ModifyDescriptors`, then `epoll_wait(0)`), at most 16, only if the socket is writable, and only after `Read()` has dispatched any unread input.

## (A) Status of earlier findings in this area

### r4/A-net-small.md
| # | Status | Notes |
|---|---|---|
| R4-1 GlobalChat `negotiation_nil` live player | **FIXED** | global_chat.rs:455-456 also clears `*conn.player.lock()`. |
| R4-2 unbind discards `deliver_on_close` frames | **CHANGED (mostly fixed)** | `write_before_close` leads to `flush_all` before unbind. Residuals (all pages instead of ≤16, no Read of pending input first, and a race on a connection that is already closed) are in N1 and N3. |
| R4-3 `find_by_name` raw vs `regist` mapped | **FIXED** | `regist` INSERTs `CAST(raw AS TEXT)` (player.rs:272-277). `validate` compares raw bytes and first raises on invalid UTF-8 (`avatar_name_check`), as Sequel's quote does on a UTF-8-tagged loaded name. `Player.name` decodes via `RawText`. The auth matcher hashes `raw(name)` (auth.rs:301). `regist` itself does not raise on invalid bytes, which matches the ASCII-8BIT wire String. |
| R4-4 writes after a crash | **FIXED** | `write_pages` clears and returns when `crashed()` (net.rs:247-251). |
| R4-5 memcached guard | STILL OPEN | cache.rs is not in my file list. |
| R4-6 Data ranking log prints 0 for nil | **FIXED** | data.rs:363-364. |
| R4-7 lingering Raid connection hangs after a crash | **FIXED** | The linger loop requires `!stopped && !crashed()`. `CRASH_NOTIFY` wakes waiters. A missed notify still ends through `stop.changed()` after `request_stop`. |
| r2 F2, F11, F13, N2, N8-N10, 02-N5, R1 #16 | STILL OPEN | Code unchanged. |
| R1 #17 (`version_of` UTC) | CLOSED (not a difference, per R5 S-24) | |

### r4/C-duel-services.md
| # | Status | Notes |
|---|---|---|
| C-1 stale `CPU_DECK` entry | **CHANGED (over-corrected)** | `cpu_deck_id` now raises "Record not found" when the cached deck row is gone. Ruby's `get_cpu_deck` never raises. It returns the stale object, and only a later `deck.cards` raises. See N5. |
| C-2 `AI.init` not ported | **FIXED, with the N5 side effect** | `duel_load::ai_init` (decks 0-3 once per process, the flag set only after success) is called in quest.rs:299, game.rs:869, watch.rs:1531 and live_avatar_profound.rs:415, before the nil checks, as in `AI.chara_card_deck`. |
| C-3 empty `cs_avatar_buy_item` reads shop 0 | **FIXED** | quest.rs:225-227: `(nils & 1 == 0).then_some(shop_id)`, and `buy_item_nil(None)` reads shop type nil. |
| C-4 log lines | STILL OPEN | Log only. |
| C-5 raid NULL deck status ignores `events_off` | STILL OPEN | Not in the changed hunks. |
| C-6 nil stage: Ruby draws fillers first | **FIXED** | game.rs passes `usize::MAX`. `World::new_multi_duel` draws the fillers from the shared Kernel stream (`duel_rng(None)`, `shared`), builds both entrants, then `create_deck` panics on `stage_deck[usize::MAX]`. That panic is rescued like Ruby's TypeError; only the message differs (log). |
| 07-F4, F7a, F7b (rest), F8, F11, F13-F15; 08 rows; 09-N4, N5, #12; 11-F2, F6, F7; r3 N1 | STILL OPEN | Unchanged. |
| 08 duel_ctrl `wb_str` | unchanged, same | |

### r5/gem-semantics.md (R5-3 .. R5-6)
| # | Status | Notes |
|---|---|---|
| R5-3 | **CORRECTED** (§0.5); **FIXED** on the read path; open for timer and foreign closes (N1, N4) | |
| R5-4 | **CORRECTED** (all servers); **FIXED** apart from writability (N4) | |
| R5-5 Dalli key validation | STILL OPEN / version-dependent | cache.rs is not in my file list; nothing changed in my files. |
| R5-6 `flush_all` retried | STILL OPEN | cache.rs is not in my file list. |

### r5/codec-model-loads.md
| # | Status | Notes |
|---|---|---|
| B1 relayed client bytes in U+10FF00..10FFFF | **FIXED** for Chat (chat.rs:173-177 `line` encodes `msg`; the name comes from `RawText`) and Match room names (matching.rs:593). The other client-text relays were not re-audited. |
| B2 nil in a Boolean send field | **FIXED** | `val(V::Nil)` gives `Value::Nil`, and `encode_named` sends 0 for (Boolean, Nil) (wire.rs:271). A nil in another field still panics where Ruby raises TypeError or NoMethodError (equivalent). Residual, unreachable: a String in a Boolean field panics in Rust, while Ruby sends `"x".to_i & 0xFF`. |
| B3 Quest `cards` bypass the model cache | **FIXED** | live_avatar_quest.rs:729-731 now goes through `duel_load::deck_cards_id` → `deck_cards_of` (model cache). |
| B4 profound set-up counts existing cards | **FIXED** | live_avatar_profound.rs:439-447 uses `COUNT(*)` over inventory rows. |

## (B) New findings

### N1. Timer close (Game/Match `CheckSec`): Rust writes every queued page and never reads the connection's pending input. EM first dispatches the input, then writes at most 16 pages (LOW, CONFIRMED from the EM source)
- **EM** (§0.3 b): the timer runs at step 2, and EPOLLOUT is armed at step 4.
  - If X is readable, its event runs `Read()` first (ed.cpp:841-870). Up to 10 chunks of X's unread input go to `receive_data` → `do_command`. Handlers run with sends dropped. For example, `negotiation` sets `@player` again, which makes EM's cleanup `unbind` (`if @player` → `delete_connection; logout` → `do_logout`) log the player out again with full DB effects.
  - Then `Write()` sends ≤16 pages (ed.cpp:1068-1072).
- **Rust**, net.rs:
  ```rust
  if ctx.closing && ctx.keep_pending { ctx.write_before_close = true; }   // run_control
  ...
  if ctx.write_before_close { ctx.flush_all(); }                             // unbind block
  service.unbind(&mut conn, &mut ctx).await;
  ```
  `'conn: while !ctx.closing` exits right after `run_control`, so no read happens. `flush_all` drains the whole backlog.
- Scenarios:
  - (1) A client whose `last_connect` is stale (it sends commands but no `cs_keep_alive` for more than `GAME_CHECK_CONNECT_TIME_INTERVAL`) has a command in flight when the check fires. Ruby executes it; Rust drops it.
  - (2) A stale connection with more than 16 queued pages: Ruby writes 16, Rust writes all of them.
- Fix direction: on `write_before_close`, poll a non-blocking read and dispatch it (up to 10 chunks, sends dropped) before writing, and write only 16 pages.

### N2. TERM: `exit_logouts` writes queued frames, but Ruby's teardown writes nothing (LOW, CONFIRMED; pre-existing code, not in the diff)
- **Ruby**: the `Signal.trap(:TERM){exit_server}` block runs `o.logout` for each connection, then `exit`. A ThreadError at the first DB use in the trap is another way out. Either exception leaves `run_machine`. `EM.run`'s `ensure release_machine` then runs `~EventMachine_t` (em.cpp:163-187), which deletes each descriptor and frees its pages (`~ConnectionDescriptor`). No `Write()` runs after the trap.
- **Rust** net.rs `exit_logouts`, end:
  ```rust
  ctx.flush_all();
  ```
  This sends the whole backlog to the socket: pages queued before TERM, and the logout's own frames when the trap did not raise. `flush()` drops `pending` only when `trap_raised()`; the existing backlog is written anyway.
- Scenario: SIGTERM (daemons `stop`) while clients are connected and some have queued frames, or with a logout that sends (Chat/Match room and channel updates). Ruby clients receive nothing more; Rust clients receive those frames before the close.
- Fix direction: in `exit_logouts`, clear instead of `flush_all`.

### N3. A timer can reach a connection between its close and its unbind; with `write_before_close` it is now written to (LOW, LIKELY; race)
- **EM**: a read-path close, or EOF (`ScheduleClose` in `Read()`), is cleaned up in the same `RunOnce` (`_CleanupSockets`, em.cpp:597). The Ruby `unbind` (`delete_connection`) therefore runs before any later timer. `check_connection_sec` never sees X again.
- **Rust**:
  - After `break 'conn`, the `Ev::Read` arm drops the reactor guard, and the unbind block then waits in `lock_reactor` (net.rs:791-806). In between, the Game/Match timer can take the reactor and send `Control::CheckSec` to X, because X is still in `online` until `unbind`. The timer sends to all due connections at once (game.rs:341-342, matching.rs:569).
  - `lock_reactor` runs that control:
    - `deliver_on_close` lets `send()` pass even when `closing`.
    - If X is stale, `self.unbind` → `close()`.
    - `run_control` sets `write_before_close`, and `flush_all` writes the keep-alive plus every page the earlier close should have discarded.
- Scenario: a logged-in Game client half-closes (FIN) or is closed by its own command. The 1 s check timer fires before its unbind runs, and Rust writes frames to it. With EOF it also runs the stale-unbind logout first, through `CheckSec` rather than the unbind. Before 1990ea3 the unbind block always cleared, so this is new.
- Fix direction: skip `CheckSec` when `ctx.closing`, or when the read side saw EOF; in either case do not set `write_before_close`.

### N4. Residual epoll-order approximations (LOW, LIKELY; partly nondeterministic in EM too)
- (a) **Writability.** EM reports EPOLLOUT only for a writable socket. When the client's receive window is full, nothing is written before a close, and everything is discarded. Rust's `write_pages` always pushes up to 16 pages into the unbounded writer channel, and the writer task keeps writing them after the unbind. A close right after a reply to a slow-reading client therefore delivers frames in Rust that EM drops. `writev` partial writes are not modelled either.
- (b) **Close from another connection** (§0.3 c). EM still runs X's `Read()`/`Write()` when X's event comes later in the same turn. Rust does this only when X's task already sat in `lock_reactor` with `early` set. When X was idle with a writable backlog, Rust always drops X's backlog, while EM writes ≤16 pages for some ready-list orders. This cannot be made exact; it is noted for completeness.
- (c) **The Game/Match check timer** sends `CheckSec` to every due connection at once (game.rs:341-342). Ruby's `check_connection_sec` visits them in `@@check_list` order, one after the other. Whether a frame that connection Z's stale logout sends to its opponent X lands before or after X's own close (written, or dropped by `IsCloseScheduled`) is fixed in Ruby but a task race in Rust. `run_control` drains already-queued messages with `keep_pending`.
- (d) tokio clears read readiness after a short read (`poll_read` with `n < len`), so the inner loop's next poll can return Pending where EM's `read()` would get bytes that arrived a moment later. This is timing only.

### N5. `cpu_deck_id` raises on a stale `CPU_DECK` entry at lookup time. Ruby's `get_cpu_deck` never raises, so `AI.init`, enemy-0 lands and raid error codes now differ (LOW-MEDIUM, CONFIRMED by code; needs the C-1 situation)
- **Ruby**, chara_card_deck.rb:243-251:
  ```ruby
  if @@CPU_DECK[ccd_id]&&@@CPU_DECK[ccd_id].card_inventories.length>0
    @@CPU_DECK[ccd_id]
  ```
  It returns the stale object from its cached association. The raise ("Record not found") comes only from a later `deck.cards`, which refreshes.
- **Rust**, duel_load.rs:441-449:
  ```rust
  let alive: Option<i64> = sqlx::query_scalar("SELECT id FROM chara_card_decks WHERE id = ?")...;
  if alive.is_none() { anyhow::bail!("Record not found"); }
  ```
- Consequences, when another process has recreated `Monster: k`:
  - (a) **`AI.init`**: `ai_init` calls `cpu_deck_id(0..3)`. If deck 1, 2 or 3 is stale, Rust raises on *every* AI duel start in the process (INIT is never set): Quest lands, CPU matches, Watch CPU and raid boss set-up. Ruby's `AI.init` just returns the objects and only the requested deck matters.
  - (b) **Quest enemy 0** (quest.rs:318-320): `cpu_deck_id(rand(4))?` raises. Ruby `AI.chara_card_deck(0)` returns the stale object without using `.cards`, so `land_clear`, `check_end_position` and possibly `quest_all_clear` with `sc_quest_finish` run.
  - (c) **Raid `profound_start_set_up`** (live_avatar_profound.rs:415-422): Rust raises before the AP check, the deck check and the boss names. Ruby passes those checks with the cached inventories, can return `ERROR_AP_LACK` or `ERROR_NOT_EXIST_CHARA` (an error packet), and otherwise raises later at `MultiDuel.new(... boss_deck ...)`.
  - (d) **Decks this process created** in `initialize_CPU_deck`: Ruby's `ret` never loaded `card_inventories`. The first `get_cpu_deck` loads them fresh. If another process deleted the deck, it gets `[]` → length 0 → a lookup by name → the new deck, and it works. Rust raises.
  - (e) **Quest enemy ≠ 0 and Game**: both raise, but Rust raises earlier (before the `MultiDuel.new` argument evaluation and the filler draws). The difference is RNG and log only.
- Fix direction: keep returning the stale id from `cpu_deck_id`, and raise where Ruby calls `deck.cards` (`load_deck` of a deleted deck). Also track per entry whether the association was loaded at init.

### N6. `check_level_up` with a negative level (LOW, UNREACHABLE)
- live_avatar_duel.rs:44-52: `LEVEL_EXP_TABLE.get(level as usize)`. A negative level becomes a huge index, so Rust raises "comparison of Integer with nil".
- Ruby's `LEVEL_EXP_TABLE[-1]` is the last element, so it compares and may level up (`LEVEL_ENG_BOUNUS[-1]` likewise).
- Needs `avatars.level < 0`.
- The other new `nm(...)` raises match Ruby's evaluation order: `exp >= TABLE[level]` evaluates the argument first, so a nil level raises TypeError before a nil exp raises NoMethodError. The same holds for set_exp, set_gems, set_result (a nil `point` raises whenever `is_get_bp == 1`, even with `point_calc == 0`), and duel_energy_use.

## Checked and matching (changed hunks)
- net.rs:
  - the read loop (10 reads, dispatch after a close, chunk-local parsing, nil-command crash and ErrorMAX inside the loop);
  - `write_after_read` reset after each read;
  - `close()` flushing pending only in the armed case;
  - EOF and `early` handling;
  - `crashed()` in `write_pages`;
  - `CRASH_NOTIFY`;
  - the linger loop exiting after a stop or crash (Ruby: nothing survives `EM.run`).
- auth.rs: the matcher uses the raw name bytes, like Ruby's `name` String.
- chat.rs `line` and matching.rs `room_info_str`: they encode client bytes, so `Writer::string` decode gives the original bytes back.
- raid_chat.rs: the UTF-8 check first (Ruby's quote raise), then the raw comment is stored via `raw()` and `CAST(? AS TEXT)`.
- data.rs: nil `server_type` logs "".
- global_chat.rs: see R4-1.
- watch.rs:
  - `weapon_bonus`: the last weapon wins per field; a nil-effect last weapon gives eight nils, joined as ",,,,,,,", like `get_weapon_bonus` (watch_real_duel.rb:133-160).
  - `ai_init` comes before the nil `cpu_card_data_id` raise.
  - A nil dialogue content raises before the send, like `nil.force_encoding`.
- duel_load.rs `weapon_effect` and entrant.rs: a missing `WEAPON_EFFECTS` entry now gives 0 plus `nil_effect`. `Entrant` init panics at the first nil-effect weapon, after the hp/ap/dp ups and the hit-point pushes, which is where entrant.rb:91 `@sword_ap[s] += nil` raises.
- duel_ctrl.rs: `V::Nil` gives `Value::Nil` (Boolean 0). `jvals` Nil gives JSON null, which Watch reads as 0 in a Boolean field.
- match_log.rs: `match_name` decodes via `RawText`.
- player.rs: see R4-3. The `ach_live()` substitutions (player.rs, live_avatar_duel.rs, game.rs, matching.rs) only pass the live row to the achievement engine. Their internals belong to the achievement area and were not re-traced.
- game.rs: C-6 (above), `ai_init`, and the dialogue nil raise.
- quest.rs:
  - `nils` plumbing;
  - `floor_count_check()?`;
  - the quest start and clear dialogue nil raises, with the log line printing "" first as Ruby's `#{d}` does.

## Coverage
- Changed hunks in scope (diff fec02d6..1990ea3):
  - net.rs: 11.
  - services: auth 1, chat 1, data 1, global_chat 1, matching 2, raid_chat 1, watch 4, game 8, quest 7.
  - duel_ctrl.rs: 2.
  - db/player.rs: 5.
  - db/match_log.rs: 1.
  - db/duel_load.rs: 6.
  - db/live_avatar_duel.rs: 12.
  - rule/entrant.rs: 2.
  - Total 65 hunks. All 65 were reviewed (100%).
  - lobby.rs (13 hunks) belongs to the lobby/avatar area and was not reviewed here.
- Earlier findings rechecked: 44 rows in total.
  - r4/A: 7 new plus 11 r2 carry-overs.
  - r4/C: 6 new plus 15 carry-overs.
  - r5: R5-3..R5-6 and B1-B4.
  - FIXED: 13 (R4-1, R4-3, R4-4, R4-6, R4-7, C-2, C-3, C-6, R5-3 read path, R5-4, B1, B2, B3, B4; R1#17 closed).
  - CHANGED: 2 (R4-2, C-1 → N5).
  - Corrected: R5-3, R5-4, E-5, E-8.
  - The rest are STILL OPEN and unchanged.
- New findings: 6. Low-medium: 1 (N5). Low: 4 (N1, N2, N3, N4). Unreachable: 1 (N6).
