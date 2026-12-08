# 09 – Match / Game servers, Match & Channel models, MatchLog, rankings (Round 2, rust-backend 38c8a2a)

Ruby root `app/server/src`, Rust root `server-rs/crates/unlight-server/src`.
Diff reviewed: `git diff c2403c8 rb -- services/matching.rs services/game.rs db/match_log.rs db/ranking.rs db/ranking_update.rs db/live_avatar_duel.rs`, plus the code these now call: `net.rs` (Ack / push-out / reactor), `session.rs` (OnlineList), `ticks.rs` (interface only), `db/model_cache.rs` (as used here), `rule/rng.rs` (`kernel_below`), `db/live_avatar_items.rs::update_total_ranking*`, `services/data.rs` channel-list cache.

## (A) Round-1 finding status

| R1 # | Topic | Status | Notes |
|---|---|---|---|
| 1 | Double-login pushout ran the old logout after the new login (Match + Game) | **FIXED** | `matching.rs:1662-1673`, `game.rs:1403-1413`: the new connection sends `Control::PushOut(ack)` and awaits `done` before `online.regist` and `do_login`, while holding the reactor. The old task handles the control message (also while it waits for the reactor, `net.rs` `lock_reactor`), and its error is re-raised in the pusher's login. This matches `ulserver.rb:187-195`. The old connection's `ConnShared` guard now matches, so its room exit, player_list removal and `sc_channel_exit_success` reach the old connection, as in Ruby. |
| 2 | (merged into 1) | – | |
| 3 | `cpu_matching_condition` parsing (trailing `+`, range without `~`) | **FIXED** | `matching.rs:1378-1391`: `ruby_split` drops trailing empty fields. `hi: None` raises when `lo <= cost` and is false otherwise, which matches `cost <= nil`. A related new panic is in N2. |
| 4 | `CpuCardData#current_cards_ids` tokens converted with to_i | **FIXED** | `matching.rs:368-386`: raw split strings are kept, and a NULL column raises (`split` for nil). |
| 5 | Room names with invalid UTF-8 rewritten | **FIXED** | Room `name` and `info_str` are now `Vec<u8>`. MatchLog `match_name` is bound as bytes `CAST(? AS TEXT)`. |
| 6 | Commands before login | **FIXED** | `matching.rs:1483-1503`: `CsRequestMatchListInfo` answers. `CsRoomFriendCheck` answers for (0,0) and otherwise raises like Ruby (nil `>` or nil `friend?`). |
| 7 | friend-check avatar ids ≥ 2^31 | **FIXED** | Now `as i64` of the unsigned value (`matching.rs:1585-1590`). Nil fields raise in Ruby's order. |
| 8 | `server_channel` not retried | **FIXED** | Now called in check_boot, radder update, every command, do_login, logout and exit_server. It also runs in some places Ruby does not; see note N4. |
| 9 | Logout continued after a do_logout exception | **FIXED** | `leave()` returns early: player kept, no close. Game `remove_avatar_event` is skipped on error (`game.rs:1030-1036`). The CPU-match `@duel.exit_game` NoMethodError is reproduced (`game.rs:1076-1080`). ErrorMAX logout raising now ends the process (`reactor_crash`), as an uncaught exception leaves `EM.run`. |
| 10 | `start_match` with b's player row missing | **FIXED** | `match_log.rs:232-238` keeps Ruby's evaluation order: `b.player.id` raises before `nil.friend?`. |
| 11 | Room info for a player with no avatar row | **CHANGED → new difference N1** | `avatar_ids` now holds nil, so `match_logs.a_avatar_id` is NULL (fixed). The placeholder avatar's level/point/win/lose/draw are now filled with column defaults, but Sequel's `Avatar.new` leaves them nil. |
| 12 | `OrderHash#reject!` on a stale key | STILL OPEN (UNREACHABLE) | `reject_empty` (`matching.rs:187-201`) is unchanged. There is still no trigger. |
| 13 | Channel list cache scope | **FIXED** | `data.rs:332-343` uses the shared `cache` table (`channel_list_info_#{st}`, 120 s), and `main.rs:83` calls `cache::flush_all` at process start, like `constants.rb` `CACHE.flush_all`. |
| 14 | `set_finish` wrote unchanged columns | **FIXED** | `MatchLog::save` (`match_log.rs:171-199`) now writes only columns that differ from the row; `set_finish` refreshes first, so the row is the object's state. No UPDATE when nothing changed, and the cached row is deleted before an update. |
| 15 | TotalRanking tail replacement on point ties | **FIXED** | `live_avatar_items.rs:773-779` now uses the same query as Ruby (`ORDER BY point DESC LIMIT 1000`, then the last row). |
| Note A | `cards_invalid?` check missing in normal/cpu/cpu_quickmatch join | STILL OPEN (UNREACHABLE) | Not ported; it can be true only when `CharaCard[...]` raises once and then returns nil. `normal_join`/`cpu_join` now run `deck_error` twice (direct and in `join_checks`). That is only an extra idempotent read. |

## (B) New findings

### N1. Room info for a player without avatars uses column defaults instead of nil – LOW, CONFIRMED semantics (reachable only if a room member, in practice the AI player id 1, has no avatar row)
Ruby `player.rb:350-358`, `match.rb:210-219`:
```ruby
@current_avatar = Avatar.new(:name =>self.name, :player_id=>self.id)
...
ret << temp_player_avatar.id      # nil
ret << temp_player_avatar.name.force_encoding("UTF-8")
ret << temp_player_avatar.level   # nil
ret << temp_player_avatar.point   # nil  (also win/lose/draw)
```
The project uses Sequel 4 (`gem 'sequel','~>4.0'`) and no `defaults_setter` plugin (grep finds none). `Model.new` only sets the given values, so `level`, `point`, `win`, `lose` and `draw` are nil, and `join(",")` writes them as empty fields. The `:default => 1/1500/0` values in `set_schema` apply only to the DB INSERT.
Rust `matching.rs:607-622`:
```rust
name.map(|name| AvatarSnap { id: None, name, level: Some(1), point: Some(1500), win: Some(0), lose: Some(0), draw: Some(0) })
```
For a CPU room whose AI player has no avatar, Rust sends `…,,<player name>,1,1500,0,0,0,…` in `sc_matching_info`/`sc_matching_info_update`, where Ruby sends `…,,<player name>,,,,,,…`. The id field is the same (empty). This came from the Round-1 #11 fix.
Fix: use `None` for those five fields.

### N2. Empty CPU room id list (`"lo~hi:+"`) panics and kills the 5-second quick-match timer – LOW (configuration dependent), CONFIRMED
Ruby `match_controller.rb:518-521`:
```ruby
room_ids = cond[1].split("+").map{ |n| n.to_i }    # "+" -> []
if check_condition(range, deck_cost)
  return CpuRoomData[room_ids[rand(room_ids.size)]]   # rand(0) is a Float -> [][f] = nil -> CpuRoomData[nil] = nil
```
The caller's `room.level` then raises NoMethodError, which the timer's `rescue` in `matching.rb:85-91` logs. The next tick runs again.
Rust `matching.rs:1388-1391`:
```rust
let pick_id = ids[crate::rule::rng::kernel_below(ids.len() as u64) as usize];
```
`kernel_below(0)` computes `below(n) = limited(n - 1)`. The u64 underflows: a release build wraps to `u64::MAX` and draws, and a debug build panics. Either way the index into the empty `ids` panics. The timer closure in `setup` (`matching.rs:415-428`) calls `f(s).await` inside a bare `tokio::spawn`, not inside `net::rescued`, so the panic ends the timer task for good. Radder matching (`radder_match_update`) then never runs again in that process. In Ruby it recovers when the user leaves the waiting list.
Trigger: a channel with `cpu_matching_type = CPU_MATCHING_TYPE_COST` and a condition entry whose id part is only `+` characters (the regex `[\d+]+` accepts it). The player's deck cost must fall in that entry's range, and the player must wait out the time limit.
Fix: handle `ids.is_empty()` like Ruby (a nil room, so raise "undefined method `level' for nil"), or run the timer body through `rescued`.

### N3. Logout of a connection that negotiated but never logged in, while the same player is logged in elsewhere – LOW/MEDIUM, LIKELY
Ruby's `do_logout` works by player id and does not check that this connection is the registered one (`match_controller.rb:917-931`, `match.rb:107-118`).
```ruby
cs_room_exit   # Match.exit_room(server_channel, @player.id) -> empties and deletes the room the *other* connection's player is in,
               # then MatchLog::delete_cache(@match.id) raises (this connection's @match is nil)
server_channel.exit_player(@player.id) if server_channel&&@player   # not reached when the raise happened
@@radder_match_waiting_list.delete(@player.id) if @player
```
Rust `matching.rs:1771-1786`:
```rust
if st.conns.get(&player.id).is_some_and(|c| c.conn_id == ctx.id) { ... room_exit ... }   // skipped: the conn entry belongs to the other connection
if st.channel.is_some() { st.player_list.retain(|p| *p != player.id); }
st.waiting.retain(|(p, _)| *p != player.id);
```
How it is reached: a connection B whose `@player` was set by `negotiation` but which never completed `login` while player P is logged in on connection A. Two ways:
- a reconnect that drops between `negotiation` and `login`;
- a negotiation for a player whose `login?` is false: Ruby (and Rust `session.rs:167-171`) set `@player` and close.

B's unbind then runs logout. Both versions first remove A's online-list entry (same). After that they differ:
- If P is in a room: Ruby empties and deletes A's room (its opponent is dropped too, and nobody is notified). The raise then means P stays in the channel player_list and the waiting list.
- Rust leaves the room intact but removes P from player_list and the waiting list. A then stops getting room broadcasts, and its quick-match registration is gone.
- If P is in no room, both behave the same.

This guard existed in Round 1, but Round 1 did not report it.

### N4. `server_channel` is looked up on every command – LOW (timing only), CONFIRMED
Rust `matching.rs:1506` calls `self.server_channel(&mut st)` before every logged-in command. It also does so in the pre-login list request and in `leave`. Ruby looks up (and boots) the channel only in methods that use `server_channel`. `cs_quickmatch_cancel`, `cs_room_friend_check`, `cs_achievement_clear_check` and `cs_room_exit` with no player do not use it.

The only visible effects:
- When the channel row first appears, Rust boots it (`count = 0`, `state = OK`) on such a command, where Ruby boots it at the next 5 s timer or channel-using command.
- A DB error in that lookup fails commands that Ruby would serve.

### N5. Match `leave` drops the connection's match state even when do_logout raised – LOW, UNREACHABLE in practice
Rust `matching.rs:1788-1791` removes `st.conns[pid]`, which holds `@match`, `@opponent_player` and `@match_log`, before `r?`. In Ruby, a raising `do_logout` leaves those instance variables, and the later unbind re-runs `do_logout` with them. The second Rust logout then skips `room_exit` because of the conn_id guard.

A Match do_logout raise needs one of:
- a nil Player in a room's player array (a Player row deleted while the player is in a room);
- a cache error in `MatchLog::delete_cache`;
- the N3 situation, where the conns entry is not this connection's anyway.

I found no normal-play trigger.

### Notes (not counted)
- `get_cpu_room` (non-COST branch) with no `cpu_room_datas` rows at level 1..99: Ruby still evaluates `rand(rs.count)` = `rand(0)`, which draws two MT words. Rust draws nothing (`matching.rs:1394-1401`). Only the unseeded process RNG stream differs.
- `normal_join`/`cpu_join` refresh the avatar more or fewer times than Ruby (Ruby: `duel_deck` twice in the first `if`, then `cards_invalid?`, `duel_check_energy`, `duel_deck`). Each refresh is an idempotent reload, and `av_refresh` applies the reloaded row to the connection's `@avatar`, which is the same object as `current_avatar` in Ruby. No observable difference.
- `MatchLog::delete_cache` (`match_log.rs:164`) re-sets an already-nil entry: `is_some()` is true for a stored null, while Ruby's `if cache_store.get` is false. The final state is the same.
- The Game `tick` and `ticks.rs` rewrite (one process-wide `MultiDuel.update`/`AI.update` walk; an error stops the walk) belongs to the duel-core review. Whether `duel_update_rescued`/`ai_update_rescued` errors correspond to exceptions that escape `BaseEvent#update` (and so stop Ruby's `each`) was not verified here.

## (C) Changed code covered

- **services/matching.rs** (full diff, 477 lines changed):
  - Control/Ack push-out; `leave`/`logout`/`unbind` split; `server_channel` retries and `UNLIGHT_SV_IP` (default "0.0.0.0", same as `matching.rb`); `before_channel` `server_type IS ?`.
  - `AvatarSnap` Options and the no-avatar placeholder (N1); byte-string room names; `cpu_current_cards_ids`; `deck_cards_size` via `deck_cards_of`; `refresh_avatar`/`av_refresh`/`take_avatar_refresh`; `duel_check_energy`.
  - nil-field handling for `cs_add_quickmatch_list`/`cs_create_room`/`cs_room_friend_check`; kernel RNG for the time limit, stage and room id; `get_cpu_room` (model cache, split, nil bound; N2); pre-login commands; keep-alive ordering; `exit_logouts`; timer `MissedTickBehavior` and reactor lock.
- **services/game.rs** (full diff): push-out Ack; `leave`; do_logout error path; CPU-match `exit_game` raise; actioncard lookup; nil duel-command args (passed on as `V::Nil`, interpretation is duel-core); trailing `@reward.update` raise; `after` and `sync_ticks` (interface only).
- **db/match_log.rs**: `create_room` (bytes, nil avatar ids, nil server_type, created/updated stamp order); cached `lookup`/`get_cache` truthiness; `save` as `save_changes` (with cache delete); `start_match` evaluation order.
- **db/ranking.rs**: nil server_type keys and `IS ?` filters; `get_ranking` nil point; `ranking_str` negative arrow index and `use_cache`; `estimation` via model cache.
- **db/ranking_update.rs**: weekly duel row `save` of every loaded column (checked against `weekly_duel_ranking.rb:126-200`); estimation `save_changes` columns; local-time `Date.today`.
- **db/live_avatar_items.rs** `update_total_ranking_rows` (checked against `total_ranking.rb:104-128`).
- **db/live_avatar_duel.rs**: the deck level-up loop now keeps `exp_v` of the awarded deck, matching `CharaCardDeck#check_deck_level_up` on the same object; server_type nil to `st_of`; nil reward ids.
- **net.rs** Ack/PushOut, reactor and control handling, and **session.rs** OnlineList, as used by these two servers.

Coverage: all 15 Round-1 items and Note A rechecked: 12 fixed, 1 changed into a new difference (N1), 2 still open but unreachable (#12 and Note A). Every changed hunk in the six in-scope Rust files was reviewed against the Ruby source.
New findings: 0 high, 0 medium, 5 low (N3 is low to medium; N5 is unreachable in practice).
