# Round 18 C: lifetime of in-memory state (rust-backend 52236e9)

Theme: when per-connection, per-player, per-room, per-duel and process-global in-memory state is created, changed and cleared, in Ruby and in Rust. Events covered: login, logout, unbind, pushout (double login), room exit, duel finish and abort, check_connection timeout, re-negotiation on a live socket, TERM/INT/crash teardown.

The known items are not repeated: the H3 pushout race (now fixed with `Ack`), M4, r2 F11, r4 N1, r11 GlobalChat B-2, and the r6 epoll and teardown items.

## (A) Sites traced

| State (Ruby) | Created / mutated / cleared in Ruby | Rust | Status |
|---|---|---|---|
| `@@online_list`, `@@check_list`, `@check_min` (ulserver.rb:26-27, 214-225) | `regist_connection` at login. `delete_connection` in logout, do_logout or unbind. Never deleted when `@player` is nil at unbind (ghost). | session.rs:38-127 `OnlineList` (duplicates kept, current-minute delete, local minute) | same. Ghost entries are kept too. See F2 for what a later pushout does with a ghost. |
| `login` / `pushout` per server: Auth authserver.rb:187, Lobby lobby_controller.rb:872, Data data_controller.rb:203, Game game_controller.rb:310, Match match_controller.rb:892, Quest quest_controller.rb:509, Raid raid_controller.rb:656, RaidChat, RaidData, RaidRank, Chat, GlobalChat, Watch | Runs synchronously on the old connection object, using the old connection's own `@player` | `Ack` round trip in each service | Same for Auth, Lobby, Data, Game, Match, Chat, GlobalChat, RaidChat, RaidData and RaidRank. **F2** covers Quest, Raid and Watch. |
| `unbind` per server (protocol/*server.rb) | `if @player` → delete_connection, logout (or do_logout) | `Service::unbind` in each service, run after `lock_reactor` (net.rs:843-883) | same per connection. **F1** covers the order across connections at teardown. |
| `check_connection_sec` (ulserver.rb:264-286), Game and Match | keep_alive, then `s.unbind` if `last_connect` is older than 180 s. The real EM unbind follows later with `@player` nil. | game.rs:343-357 and 1592-1615, matching.rs:570-584 and 1749-1767 | same (minute groups picked by second, order of entries, `deliver_on_close`) |
| Game `@duel`, `@opponent_player`, `@match_log`, `@watch_duel`, `@reward`, `@avatar` and listeners (game_controller.rb) | `cs_match_start` sets them (`@match_log` even when the guard fails). Cleared in duel_finish_handler, oppnent_event_destructor and do_logout. With penalty type AI the duel keeps running on the closed connection object. | game.rs `Side` and `DuelObj`. Closed sides are kept by `gc` while a duel refers to them. | same in normal flow. **F3** covers re-login on the same socket. |
| `MultiDuel.@@current_list`, `AI.@@current_list` | Created in `MultiDuel.new` and `AI.new`. `destruct` only when both entrants have exited. | ticks.rs, `alive` and `exited` flags | same (reviewed in earlier rounds) |
| Match `@@radder_match_waiting_list`, `channel.player_list`, `room_list`, `@match`, `@opponent_player`, `@match_log` | Waiting list cleared at do_login and do_logout. `exit_player` is skipped when `cs_room_exit` raises (ghost in `player_list`, which inflates `count`). Rooms are removed by `delete_room`'s `reject!` of empty rooms. `room_from_player_id` reads `Channel.channel_list[ch]`, a different object, so it is always nil. | matching.rs `State.{waiting, player_list, rooms, conns}`. `ConnShared` is keyed by **player id**. | same in normal flow (the raise points are mirrored). **F3** covers re-negotiation. |
| Match `@@server_channel` (refresh each minute, `boot` once) | Retried while nil | matching.rs:462-485 and 524-567 | same |
| Chat `@@channel_list` (10 hashes; channel 4 holds room hashes and also takes `cs_channel_in(4)` player entries that are never removed), `@watch_room_id`, `@avatar_name` kept after logout | — | chat.rs `Lists` | same, including the channel-4 leak and the Hash raise |
| GlobalChat `@@recipient_list`, `@@help_key_list`, `@@sending_key_list`, `@@sending_idx` | — | global_chat.rs | same, apart from F4 (log only) |
| Watch `@@audience_list` (keyed by player id; `release_object` at finish, cs_watch_finish and logout) | — | watch.rs:977-1000 | same. **F2** covers the re-negotiated pushout. |
| Raid `@prf_inv`, `@boss_name`, `@use_ap`, `@set_heal_log_ids`, `@finished_duel_type`, duel kept when do_logout raises | — | raid.rs:1161-1203 (`lingers`) | same. M4 is known. |
| Quest `@current_inv_id`, `@current_no`, `@current_deck_index` (reset only at do_login with avatars, and at quest end), `@duel`, `@reward` | — | quest.rs `QuestConn` and `leave` | same |
| RaidChat and RaidRank `@avatar` kept after logout. RaidData clears `@avatar` and `@rank_prf_inv`. | — | raid_chat.rs, raid_rank.rs, raid_data.rs:405-414 | same |
| Auth `@player` kept after a refused `auth_start` (its later unbind does `auth_off`, then `logout`, then deletes the online entry of the logged-in session); pushout leaves the old socket open with `player = nil` | — | auth.rs:120-235 and 395-422 | same (r2 F11 Auth check list is known) |
| `Avatar.@@playing_prf_hash` (process cache, reset to `CACHE.get` = nil only on the full path; early returns keep the stale hash) | — | live_avatar_profound.rs:48-50 and 512-565 | same |
| `Channel.@@channel_list` (Game `penalty_type` snapshot at process start) | — | game.rs:301-313 | same |
| `CACHE.flush_all` at every process start (constants.rb:374) | Penalties and help caches do not survive a restart of any process | main.rs:83 | same |
| TERM `exit_server` (`@@online_list.clone.each_value{logout}` in the trap; the first DB or memcache use raises ThreadError; the teardown unbinds) | — | net.rs:424-451 and 612-642, db/mod.rs:66-95 | Same mechanism. The order is **F1**. |

## (B) Findings

### F1. Teardown order decides which duel player is penalised, and Rust does not keep Ruby's order (LOW-MEDIUM, LIKELY)

**Ruby**
- When `EM.run` is left (INT/USR1/USR2/ALRM, an uncaught exception in a callback, or the ThreadError that leaves the TERM trap), `~EventMachine_t` deletes `Descriptors[i]` in index order. Each destructor fires `unbind`.
- `Descriptors` keeps accept order: `_AddNewDescriptors` appends, and `_CleanupSockets` compacts without reordering. So the teardown unbinds run in the order the connections were accepted.
- In GameServer, the first of two duel players to unbind runs `do_logout` with `@duel` set (game_controller.rb:325-387):
  - With the default `penalty_type` 0 (DUEL_PENALTY_TYPE_AI; DUEL_PENALTY_TURN = 0, so any started PvP duel qualifies), that player gets `change_player_to_ai`, `@player.current_avatar.duel_energy_use(use_ap)` (an AP deduction written to the DB) and `penalty_id`.
  - The second player then takes the else branch: `check_zero_turn_cut` and `abort_match`, with no AP loss.
  - With `penalty_type` 1 (ABORT), only the first player gets `penalty_id`, and the opponent is destructed.

**Rust**
- On `Stop`, every connection task calls `lock_reactor(None)` and then `service.unbind`. This is net.rs:843-883, after `exit_logouts`, which is serialized by `EXITING` (net.rs:610-642).
- The order is the order the tasks reach `EXITING` and `REACTOR` after the `watch` wake-up, on a multi-thread runtime. Nothing sorts by accept order (`NEXT_CONN_ID`).
- For TERM, the order of the in-trap `each_value` is also the `EXITING` order rather than `@@online_list` insertion order.

**Scenario**
- A (Game connection accepted first) and B are mid-duel in a channel with `penalty_type` 0 when the Game process gets SIGINT or crashes (for example the nil-command crash, M15).
- Ruby always deducts A's AP.
- Rust deducts A's or B's, depending on scheduling.

**Notes**
- Under TERM, the first duel player in the trap has `change_player_to_ai` done in memory before the DB raise. Both teardown orders then end in the else branch, so only the zero-turn-cut cache and log lines differ. Those are flushed at the next process start.
- The persistent AP difference therefore needs a non-TERM stop.
- r4 rated the order "log-level only". That holds for the other services, but not for Game.

**Fix idea:** run the teardown unbinds, and the in-trap logouts, in ascending `ctx.id` order (`NEXT_CONN_ID` is the accept order), for example with a ticketed lock.

### F2. Quest and Raid pushout act on the new player and recover from a ghost entry; Ruby acts on the old connection's `@player` and raises (LOW, CONFIRMED; needs a client that re-negotiates on a live socket)

**Ruby:** quest_controller.rb:509-512 and raid_controller.rb:656-659:
```ruby
online_list[@player.id].player.logout(true)
online_list[@player.id].logout
```
Both calls use the old connection's `@player`, and `delete_connection` deletes `@@online_list[old.@player.id]`.

**Rust:** quest.rs:1006-1018 and raid.rs:1262-1274:
```rust
conn.session.player.as_mut().unwrap().logout(&self.pool, true).await?;   // the NEW connection's player
...
self.online.delete_player(id);                                            // the NEW id
let _ = tx.send(Control::PushOut(ack));                                    // a dead tx is ignored
```

**Scenario (a): ghost entry, lockout in Ruby**
1. A logs into Quest (or Raid) on socket X.
2. X sends `negotiation` with a nonexistent uid. `@player = nil`, and the socket closes. The unbind does nothing because `@player` is nil, so `@@online_list[A]` keeps the dead X with `@player` nil.
3. Every later login of A raises `NoMethodError` (`nil.logout`) inside `login`. No `regist_connection`, `login_cert` or `do_login` happens, so A cannot use Quest or Raid until the process restarts.

Rust logs A in normally. RaidChat, RaidData and RaidRank do reproduce the raise (`tx.send(...).is_err()` → bail, raid_chat.rs:184, raid_data.rs:325, raid_rank.rs:158). Quest and Raid do not.

**Scenario (b): renegotiated old connection**
1. X logged in as A, then negotiated as B (no login).
2. A logs in elsewhere.
3. Ruby runs `Player#logout(true)` on B's row (`logout_at` and `total_time` written for B) and deletes `@@online_list[B]`. If B is online on another socket, that socket loses its online entry.
4. Rust writes A's row and deletes `online[A]`.

Watch has the same id mix-up: watch.rs:1723 calls `delete_player(id)` with the new id. Ruby's `online_list[id].logout` deletes `online_list[old.@player.id]`.

Chat and GlobalChat were fixed this way in r4. Quest, Raid and Watch still use the new id.

### F3. Second login on the same socket as another player: Ruby keeps the connection's game state, Rust starts fresh (LOW, CONFIRMED; needs a client that re-negotiates)

**Game (Ruby)**
- `regist_avatar_event` keeps the old avatar: `@avatar = @player.current_avatar unless @avatar` and `@avatar.init unless @avatar.event` (game_controller.rb:285-295).
  - The connection keeps A's avatar object and appends a second copy of every listener.
  - Every achievement, item-use and item-get event is then sent twice.
  - `duel_finish_handler` credits exp, gems, AP use and the reward game to A's `@avatar`, while `cs_match_start` builds the duel from `@player.current_avatar`, which is B's.
- `@duel`, `@opponent_player`, `@match_log`, `@reward` and `@watch_duel` survive. A running duel therefore still blocks `cs_match_start` (`@duel == nil`) and is still aborted, with its penalty, at logout.

**Game (Rust)**
- game.rs:1522-1546 calls `st.sides.insert(ctx.id, Side{..})`, which replaces the side:
  - The avatar becomes B's, with a single listener.
  - `duel`, `opponent`, `match_log`, `reward` and `watch` become None.
- The old `DuelObj` keeps `handlers` pointing at this connection, but its logout no longer aborts or penalises the duel.
- Between the second `negotiation` and its `login`, Rust reads `side.player` and `side.avatar`, which are still A's, while Ruby's `@player` is already B. `cs_match_start` in that window uses A's deck in Rust and B's deck in Ruby.

**Match**
- Ruby's `@match` and `@opponent_player` belong to the socket. When B logs out, `do_logout` calls `@opponent_player.opponent_player = nil; @opponent_player.cs_room_exit` (match_controller.rb:920-924). That empties the A-era room, broadcasts `sc_delete_room_id` and frees the opponent.
- Rust keys `ConnShared` by player id (matching.rs:250-262, 1432-1446). B gets an empty entry, and A's entry, with its room and opponent, is orphaned. The opponent stays in a ghost room.

### F4. GlobalChat: the last sending key logged out during the send (LOG ONLY, CONFIRMED)

- **Ruby:** global_chat_controller.rb:126, `recipient_keys.index(@@sending_key_list.last) + 1`, raises `NoMethodError` (nil + 1). The timer logs it as fatal, and `@@sending_idx` is unchanged.
- **Rust:** global_chat.rs:436-443 also leaves the index unchanged, but returns `Ok` with no error line.

## (C) Residual gaps

- **Match TERM with the channel already DSS_DOWN.** `check_boot` can shut a channel down. Ruby's `shut_down` → `save_changes` then has no change and issues no query, so there is no ThreadError, and `super` logs out in the trap every player who is not in a room (in memory only). Rust's `save_channel` always takes a pool connection, so the trap raises at once. The end state is the same (the teardown does the logouts); only logs and the order differ.
- **Raid teardown.** Two players of one defeated vortex logging out at teardown each call `set_losstime`, and the last writer's timestamp wins. That is a microsecond-level difference, not traced further.
- **Not re-derived here** (covered in earlier rounds): per-command exception scopes inside each `do_logout`, and EM read/write ordering of closed sockets (r6).
- **Memory:** nothing was read from or used out of the user's memory.
