# Round 28 recheck: Match per-socket state, N23-4, N26-1 (77d3a90 -> b4f2206)

Scope: `git diff 77d3a90 b4f2206 -- server-rs/crates` (3 files: matching.rs, game.rs, rule/defs.rs).
Ruby: protocol/ulserver.rb, protocol/matchserver.rb, controller/match_controller.rb, model/match.rb, model/chara_card.rb, rule/event/chara_card_event.rb.
Rust read at b4f2206 with `git show` (copies in r28/src/). Working tree untouched. Blindness rules kept. Nothing read from memory.

## (A) Ruby's Match connection model

Per socket (a `MatchServer` object): `@player`, `@uid`, `@match`, `@opponent_player` (another socket object), `@match_log`, `@avatar`, `@nego_crypt`, `@check_min`.
Class-wide: `@@online_list` (player id -> socket), `@@check_list`, `server_channel.player_list`, `@@radder_match_waiting_list` (player id -> entry).

| Event | Ruby effect |
|---|---|
| `negotiation(id)` | `@player = Player[id]` always (nil, a non-login Player, or the logged-in Player). `@uid = id` only on success. Fail: `close_connection`. Nothing in `@@online_list` changes. |
| `login` | Sign ok: if `@@online_list.include?(@player.id)`, call `pushout` = `online_list[@player.id].logout` (self or another socket). Then, if `@player` is still set: `regist_connection` (`@@online_list[@player.id] = self`), `login_cert`, `do_login`. Older keys of this socket stay. |
| `logout` | If `@player`: `delete_connection` (`@@online_list.delete(@player.id)`, whichever socket it holds), `do_logout`, `@player = nil`. Always `close_connection`. If `do_logout` raises, `@player` stays. |
| `do_logout` | Uses this socket's `@opponent_player` and `@match` (opponent `cs_room_exit`, own `cs_room_exit`), `exit_player(@player.id)`, waiting delete `@player.id`, `sc_channel_exit_success`. |
| `unbind` | If `@player`: `delete_connection` + `logout`. Exceptions rescued. |
| Lookups | Broadcasts: `player_list.each{|p| online_list[p]...}`. Host lookup: `online_list[ok[0]]`. Quick match: `match_list[k]`. Each target runs with *its own current* `@player`, `@match`, `@opponent_player`. |
| `cs_room_exit` | `@player && server_channel && exit_room(@player.id)` gates the broadcast and opponent part; `@match = nil`, `@match_log = nil` always. |
| `send_data` to a closed socket | Silent (EM 1.2.7 `evma_send_data_to_connection` returns -1; `t_send_data` does not raise). |

## Rust model at b4f2206

- `State.socks[conn id]` holds the socket's instance variables.
- `State.conns`: positive keys mirror `@@online_list` (player id -> conn id); `-(conn id)` is each socket's own key, held by `opponent`.
- `OnlineList` (session.rs) is a second copy of `@@online_list`, used for pushout, `online.get` and exit order.
- Mutation points:
  - `do_login`: `ensure_key` + `conns.insert(player.id)`. Old keys stay.
  - `leave`: `online.delete` + `conns.remove(player.id)`, whichever socket holds the key. The socket's state is dropped only when no positive key points to it. Otherwise `player = None` (only on success).
  - Negotiation handler: `own_key` after `Session::negotiation`, so `player` follows `@player`, including None and a non-login Player.
  - `negotiation_nil` (short body): `try_lock` sets `player = None`.

Both copies of the online list change at the same points (login: `online.regist` then `conns.insert`; leave: both deleted at the start). The only gap I found is a `do_login` that fails before the insert because the channel is missing. With no channel, every lookup that would use the key also fails, so this case is moot.

### Case table

| Case | Ruby | Rust b4f2206 | Verdict |
|---|---|---|---|
| Single login: room list | `sc_matching_info` | `match_list_info`, out to own key | same |
| Create room | `create_room(@player.id)`, broadcast via `online_list[p]` | `create_room(me)`, `has(p)` | same |
| Guest joins | `@opponent_player = online_list[ok[0]]`, link both, MatchLog, `sc_match_join_ok` to host | `sock_key(host)`, link both, `create_match_log`, out to `host` | same |
| Leave room / exit cascade | `cs_room_exit`, opponent `cs_room_exit` | `room_exit(pid)` -> `room_exit(opp key)` | same |
| Quick match pair (live sockets) | `match_list[k]` / `[other]` | `has(k)`, `me(k)` = socket's `@player` | same |
| Disconnect mid-room | unbind -> `delete_connection`, `do_logout` | `leave`: `online.delete`, `conns.remove`, opponent `room_exit`, own `room_exit` | same |
| Pushout from another socket (same player) | `online_list[A].logout` | `PushOut` to `online.get(A)` -> `leave` with that socket's own player | same |
| Re-login, same socket, same player | pushout self -> logout, no regist | `is_self` -> `leave`, return | same |
| **N25-1** re-login A->B on the same socket | `[A]` and `[B]` both -> S | `conns[A]` kept; `conns[B]` added | **FIXED** |
| N25-1 (1) broadcasts | twice (A and B in `player_list`) | `has(A)`, `has(B)` -> twice, same order | FIXED |
| N25-1 (2) guest joins A's room | match starts with S as opponent | `has(A)` -> S, links, MatchLog, `match_join_ok` to S | FIXED |
| N25-1 (3) quick-match entry under A | `match_list[A]` = S acts as `@player` B | `has(A)`, `me(A)` = B | FIXED |
| N25-1 + logout as B | `[A]` stale -> S (closed), `@player` nil | socks kept, `player = None` | same, except N28-1 |
| A -> B -> A on one socket | pushout self (`[A]` = S), logout as A, `[B]` stale | `is_self` -> `leave` as A, socks kept for B | same |
| Socket only negotiated as A (A logged in on S1), then logout | `delete(A)` removes S1's entry | `conns.remove(A)`, `online.delete(A)` | same |
| **N25-2** `room_exit` by opponent after `negotiation(B)` | `exit_room(B)` | `own_key` set `player = B` | **FIXED** |
| N25-2 after failed negotiation | `@player` nil -> only `@match = nil` | `player = None` -> skip | FIXED (except the timing case N28-3) |
| N25-2(c) X(A)/Y(B) matched, X re-logs as B | Y.logout: `X.cs_room_exit` with B | same | same |
| Pushout target already closed | `logout` on a closed socket: nothing | `tx.send` fails, ack dropped -> continue | same |
| Stale key, socket `@player` nil, quick-match timer | NoMethodError / join fails | acts as the key's player | **N28-1** |

## (B) Earlier items

| Item | Status | Evidence |
|---|---|---|
| N25-1 | **FIXED** | Case table above |
| N25-2 | **FIXED** (residual timing case N28-3) | Negotiation handler syncs `player` before `r?`, including failure; `negotiation_nil` syncs |
| N23-4 command path | **FIXED** | game.rs:1402-1407: on `Err`, `sync_sides(st, duel, Some(me))` runs while `command()` still holds `st`. `touched` (filled by `pump` before the finish handlers) cannot have been cleared by another connection's `after`. Side D is synced. `after_error` later is a harmless no-op (`sync` only acts when `ach.refreshed`). |
| N26-1 | **FIXED** | defs.rs:136-138: `list_events_rb` panics on `FEAT_NO_NIL`. Callers: `chara_init_event` (chara.rs:178, same point as chara_card.rb:285), `delete_feat_hook` and `regist_feat_hook` (override_feats.rs:54/62 = chara_card.rb:21913/21923). `CHARA_FEAT_EVENT_NO` is an Array (chara_card_event.rb:3311), so `[nil]` raises TypeError. Feats before the nil one keep their hooks in both. Passive lists are never indexed with `i64::MIN`. |

## (C) Findings

### N28-1. A stale `@@online_list` key whose socket has `@player` nil: Rust's `me()` falls back to the key and the quick-match timer plays as that player (low, CONFIRMED)

**Rust.**
- matching.rs:834-836: `fn me(st, pid) -> i64 { st.c(pid).and_then(|c| c.player).unwrap_or(pid) }`.
- The timer paths call it with a positive key `k`/`other`:
  - `create_quickmatch_room` (:1256-1259): `create_room(st, Self::me(st, pid), ...)`.
  - `join_quickmatch_room` (:1268-1274): `set_match` unconditionally, then `room_join(st, room_id, Self::me(st, pid))`.
  - `cpu_quickmatch_join` (:1230-1241): `join_checks` -> `conn_avatar(Self::me(st, pid))`.
- A socket keeps a positive key with `player = None` in two cases:
  1. After a failed renegotiation: the Negotiation handler sets `player = None`; unbind skips `leave` because `session.player` is None.
  2. After a re-login A->B and then logout: matching.rs:1942-1950 keeps the socks entry and sets `player = None`.

**Ruby.**
- `create_quickmatch_room` (match_controller.rb:356-357): with `@match == nil`, `Match.create_room(server_channel, @player.id, ...)` raises NoMethodError on nil. The 5 s timer's rescue logs it. `radder_matching_start` stops at that entry: `del_list` is never applied, so A and its partner stay `started` with each other. The raise repeats every 5 s, and entries after A in hash order are not processed.
- `join_quickmatch_room` (:377-384): `@match = ... if server_channel&&@player` is skipped. With `@match` nil it returns nil. If `@match` is set, `room_join ... if ...&&@player` gives nil, so `ERROR_DUEL_ALREADY_START` and `@match = nil`. Either way the result is false: the creator's room is exited (`sc_delete_room_id` broadcast, `sc_room_exit_success`) and both entries are dropped.
- `cpu_quickmatch_join` (:698-709): `@player.current_avatar` raises. This runs inside `radder_matching_check` via `cpu_radder_matching_start`.

**Rust result.**
- The room is created or joined as player A.
- The live partner gets `sc_match_join_ok` / `sc_quickmatch_join_ok` and goes to the duel against a socket that is gone.
- A `match_logs` row is created.
- Achievement checks run for both avatars.
- `quickmatch_pair:k,other` is cached.

**Trigger.**
1. A Match socket logged in as A registers for quick match (`cs_add_quickmatch_list`).
2. Then one of:
   - it sends Negotiation with an unknown id (the socket closes), or
   - it re-logs in as B and then logs out or disconnects (`do_login`/`do_logout` delete only B's waiting entry).
3. On a ladder channel, A is paired with Y, or times out to a CPU when `cpu_matching_type != 0`.

**Fix shape.** `me()` must not fall back to the key. When the socket's `player` is None, the timer paths must behave as Ruby does with `@player` nil: raise in `create_quickmatch_room` and `cpu_quickmatch_join`, and return false without joining in `join_quickmatch_room`.

**History.** This was pre-existing (the old code kept `player = A`). It is the last residual of N25-2 on the timer paths.

### N28-2. Commands on a socket whose `@player` became nil skip the `@match` / `@opponent_player` effects Ruby still runs (low, CONFIRMED; needs the commands in the same read as a failed renegotiation)

**Rust.** `command()` (matching.rs:1600-1618) returns early when `session.player` is None. Only CsRoomJoin (error), CsRequestMatchListInfo and CsRoomFriendCheck are answered. The socks entry, which now survives with `player = None`, is never touched.

**Ruby.**
- `cs_match_finish` (:816-823) has no `@player` guard. If `@opponent_player` is set, it clears the opponent's `@opponent_player` and calls `@opponent_player.cs_room_exit`. The opponent has a live `@player`, so `exit_room`, `MatchLog::delete_cache`, `sc_delete_room_id` to the channel and `sc_room_exit_success` to the opponent all happen. It then calls its own `cs_room_exit`, which clears `@match` and `@match_log`.
- `cs_room_exit` (:811-812) and `cs_room_join` (:772) also clear `@match` when `@player` is nil.

**Trigger.** A Match socket in a matched room sends Negotiation(unknown id) followed by CsMatchFinish in the same TCP read. `do_command` still runs the commands after `close_connection`.
- Ruby: the opponent leaves the room and the room is deleted.
- Rust: nothing happens. The stale `@match` also feeds N28-1's `create_quickmatch_room` check.

This is a variant of 09-match-game.md #6 (commands before login). The case is now reachable because the state persists with `player = None`.

### N28-3. `negotiation_nil` updates the shared `player` only if `try_lock` succeeds (low, LIKELY; timing)

- matching.rs:1748-1754 uses `self.st.try_lock()`. Other connections' control messages run without REACTOR: `run_control` -> `control()` -> `take_avatar_refresh` locks `st` (:941) for every `Control::Send`. They can hold `st` at that moment.
- If the lock fails, the entry keeps the old `player`. A later opponent `room_exit` then runs `exit_room(A)` where Ruby has `@player` nil and does nothing. This is the N25-2(a) effect, but only under a race.
- **Fix shape:** use `lock().await` from an async hook, or set the flag through `conn.sock` on the next callback.

### Not counted
- `leave` on an `Err` with no positive key removes the socks entry while `session.player` stays. The next unbind's `leave` then runs on empty state, where Ruby re-runs `do_logout` with the partial `@opponent_player`/`@match`. The old code did the same.
- Orphan socks entries (closed socket, no positive key after a pushout of a stale key) are never freed. Memory only.
- N23-4 on other paths:
  - Logout/PushOut/unbind `leave` errors still go through the racy `after_error`, or none for unbind. Finish handlers run only from `pump`, and `logout_duel` pumps only after `change_player_to_ai`; I could not show a finish reached there.
  - A panic after `pump` ran the finish handlers skips the new sync. A finish handler that raises returns `Err` and is synced, so in practice only a Rust panic inside the finish handler itself is left.

## Hunk coverage (diff 77d3a90..b4f2206)

| # | Hunk | Ruby | Status |
|---|---|---|---|
| 1 | defs.rs:135-138 `list_events_rb` nil panic | chara_card.rb:285, :21913, :21923 | same (N26-1 fixed) |
| 2 | game.rs:1402-1407 sync on Err in `command` | do_command rescue, single objects | same (N23-4 fixed, command path) |
| 3 | matching.rs ConnShared drops `conn_id` | — | same |
| 4 | State `socks` + `conns` + `c`/`c_mut`/`has`/`sock_key` | `@@online_list`, ivars | same |
| 5 | MatchConn `sock` | — | same |
| 6 | `deliver` via `st.c` | `send_data` | same |
| 7 | `broadcast_info` `has(p)` | :398/:488/:596/:684/:741 | same |
| 8-9 | `own_room_info` | `@match.room_info_str` | same |
| 10 | `set_match` | `@match =` | same |
| 11 | `me` | `@player.id` | **N28-1** (fallback) |
| 12 | `own_key` from `ctx.id`, inserts own key | — | same |
| 13 | `ensure_key` | — | same |
| 14 | `match_id` | `@match.id` | same |
| 15-17 | `room_exit` (`c`, `has`, opponent by key) | :794-813 | same |
| 18-19 | `refresh_avatar`, `take_avatar_refresh(cid)` | `@player.current_avatar.refresh` | same |
| 20-21 | `join_option`, `create_match_log` | :568, :604 | same |
| 22-23 | `normal_join` opponent / host links | :590-605 | same |
| 24 | `cpu_quickmatch_join` | :697-754 | same for live sockets; N28-1 for stale ones |
| 25 | `join_quickmatch_room` links | :392-408 | same for live sockets; N28-1 for stale ones |
| 26-27 | `radder_matching_start` `has` | :234-249 | same |
| 28-30 | `cpu_radder_matching_start` `has` | :303-319 | same |
| 31 | `do_login` regist | ulserver.rb:219-225, :896-914 | same |
| 32 | CsMatchFinish | :816-823 | same when logged in; N28-2 when `@player` is nil |
| 33 | `negotiation_nil` sync | ulserver.rb:152 | N28-3 (timing) |
| 34 | `handle`: `take_avatar_refresh(cid)`, Negotiation `own_key` | ulserver.rb:147-176 | same |
| 35 | `control`: `take_avatar_refresh(cid)` | — | same |
| 36-37 | `leave`: `conns.remove(player.id)` first; keep/drop socks | ulserver.rb:191-204, :916-939 | same (see Not counted) |

Coverage: 37/37 hunks reviewed (100%).

## Totals
- Rechecked 4: **FIXED 4** (N25-1, N25-2, N23-4 command path, N26-1).
- New: 0 high, 0 medium, 3 low.
  - N28-1 CONFIRMED (stale-key `me()` fallback in quick-match timers; pre-existing residual).
  - N28-2 CONFIRMED (nil-`@player` commands skip `@match`/`@opponent_player` effects).
  - N28-3 LIKELY (`try_lock` race).
- No regression found in normal single-login play: room list, create, join, leave, duel start, quick match, CPU quick match, disconnect mid-room, pushout.
- Memory: nothing was read from or used out of the user's memory.
