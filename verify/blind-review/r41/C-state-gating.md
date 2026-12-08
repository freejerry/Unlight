# Round 41 C: command state gating, 13 servers

**Tree.** `rb` = 49999b8 (read only). Ruby is app/server/src.

**Blindness.** I followed the rules: no tests/, fixtures, tools/compare, tools/legacy, *.md under server-rs, or commit messages. I ignored parity claims in Rust comments.

**Ruby checks.** I ran these on Ruby 2.7.8 (script: r41/c_sem.rb):

| Expression | Result |
|---|---|
| `"".chop!` | `nil`, so a command with no fields calls `name()` |
| `"".unpack('n')[0]` and `"a".unpack('n')[0]` | `nil` |
| `"ab"[3,5]` | `nil` |
| `"abc"[0,nil]` | TypeError |
| `false[0]` | NoMethodError |
| a local assigned only inside an untaken `if` | reads as `nil` |
| an undefined method called through `ULServer#method_missing` | WARN, returns `nil`, no raise |
| `nil.call` (the `@func_list[size]` slot) | NoMethodError |

**States in the matrix:**

| Code | State |
|---|---|
| S0 | Before negotiation: crypt off, `@player` nil, `@uid` 0 |
| S1 | Negotiated, not logged in. Also the same chunk after a failed negotiation: `@player` nil or a non-login Player, socket closing |
| S2 | Logged in, no avatar |
| S3 | Logged in, idle |
| S4 | In a duel |
| S5 | In a reward game |
| S6 | After `logout` in the same chunk: `do_command` keeps shifting the list |
| S7 | After being pushed out |
| S8 | Renegotiated to another logged-in player B before Login |

## (A) Sites and verdicts

### A.0 Dispatch layer (ulserver.rb against net.rs)

| Case | Ruby | Rust | Verdict |
|---|---|---|---|
| Command id > table size | ulserver.rb:81-89: ERROR log, `@error_count += 1`. From the 5th such command on, `logout` (outside the rescue) | net.rs `dispatch`: `cmd > count` → same counter, `COMMAND_ERROR_MAX` = 3, `logout_rescued` (crash on Err) | same |
| Command id == table size | `@func_list[size]` is nil, `nil.call` raises NoMethodError, rescued, counter unchanged | `handle` → `decode_nils` → `UnknownCommand` → Err → logged, `after_error` (a no-op `sync` unless the engine refreshed) | same (log text only) |
| Another server's id that is valid in this table | decoded as this server's command | same | same |
| Nil command number (1-byte payload) | `nil > size` outside the rescue: process exits | `reactor_crash` | same (known M15) |
| Before the handshake | `data2command` decrypts the whole chunk with the crypt in force when the chunk arrived. A negotiation plus a login in one chunk: the login is read in plain text. A later plain-text chunk after negotiation is XORed into garbage ids, which count as errors. | frame.rs `data2command` takes the crypt once per chunk | same |
| Zero-length session key | `@crypt.decrypt` raises ZeroDivisionError in `data2command` (outside the rescue). `nego_cert` raises inside the negotiation rescue. | `reactor_crash` / session.rs bail | same |
| Commands after `close_connection` in the same chunk (S1 fail, S6, login_fail) | all run; frames to this socket dropped; frames to other sockets delivered | the dispatch loop continues; `ConnCtx::send` drops while `closing`; controls to other connections delivered | same |
| Short negotiation (body < 4 bytes, non-Auth) | `Player[nil]` gives nil: `@player = nil`, close | `negotiation_nil` + `negotiation_nil_shared` + close | session same; **Game side state differs: C41-1**; Watch viewer id: C41-2(b) |
| `login` before negotiation | `@nego_crypt` (nil) != String: `login_fail` + close. The sign cannot be nil: a short body raises TypeError at `data[x, nil]`. | session.rs `Rejected` | same |
| `login` when the sign matches but `@player` is nil (failed renegotiation in the same chunk) | nothing | `LoginStep::Ignored` | same |
| `logout` in any state | `if @player` → `delete_connection`, `do_logout`, `@player = nil`; always close | each `logout`/`leave` | same (r7 F7 Auth WARN, log only) |

### A.1 Matrix per server

Notation:
- "g:X" is the Ruby guard. Only the states where Ruby's outcome changes are listed.
- "raise" means rescued per command: nothing is sent and the connection stays.
- Rust is the arm in `handle` / `command`.

**Auth (10).** auth.rs:256-389 against authserver.rb.

| Command | Ruby guard / behaviour per state | Rust | Verdict |
|---|---|---|---|
| register, cs_open_social_register, cs_reregister | ungated (all states) | ungated | same |
| auth_start | ungated. Sets `@player` even on refusal, and nil when not found. A refusal keeps the stale `@salt` / `@rnd` / `@c_pub` / `@pub`. | `begin_auth` keeps the same stale fields | same |
| auth_get_matcher | ungated. S0: `@player.verifier` raises. After a refused first start: `nil.hex` raises. After start A then refused start B: B's verifier with A's values, mismatch, `B.pass_failed` + `sc_request_reregist`. | bails without player, c_pub, s_pub, rnd or salt; otherwise the same stale values | same (all nil paths raise in Ruby before any effect) |
| Double auth_get_matcher (double click) | second `cert`: `auth_cert` again, login again, then a self-pushout: ERROR_DOUBLE_LOGIN, keep-alive, `@player = nil`, not registered | `cert` → `push_out` on self | same |
| logout, cs_keep_alive | ungated | same | same |
| cs_open_social_auth | ungated; refusal keeps `@player` | same | same |
| cs_update_invited_user, cs_update_tuto_play | g:`@player`. Run for a refused-start player; skipped after a pushout. | `conn.player` | same |

**Lobby (55).** lobby.rs:503-1130 against lobby_controller.rb.

Ungated in both, any state:
- cs_check_avatar_name, cs_request_shop_info, cs_request_real_money_item_info.
- cs_event_serial_code. The serial is consumed and `sc_serial_code_success` is sent even with no avatar; uid-0 error counter in S0.
- cs_create_avatar: `sc_create_avatar_success(false)` without `@player`.
- cs_friend_apply / cs_friend_confirm / cs_friend_delete: they send their error number without `@player`.
- cs_inventory_update_check: `(false,false)` without an avatar.
- cs_create_deck: empty.

Raise in both without an avatar:
- cs_update_card_inventory_info and cs_update_slot_card_inventory_info: `nil.player_id` after the guard.
- cs_block_apply: `false[0]`.
- cs_clamps_appear_check, cs_clamps_click, cs_lobby_chara_dialogue_start, cs_deck_max_check.

The 3 commands with no Ruby method (cs_request_avater_info, cs_request_friend_list, cs_request_friend_info) are WARN in Ruby and ERROR in Rust: log only, already known.

The other 34 commands are `if @avatar` in Ruby. In Rust they go through the `other` arm, which returns `Ok` without an avatar. Some Ruby entry logs come before the guard (combine, draw_lot, copy_card, the dialogue commands): log only.

| State | Verdict |
|---|---|
| S2 (new player before cs_create_avatar; shipped client) | same |
| S6 | same: `@avatar` kept, `@player` nil |
| S7 | same: Ruby pushout closes the socket and sets `@player = nil` |
| S8, or S1 after a failed renegotiation | **C41-3** (updating-flag key) |

**Chat (13).** chat.rs:242-430.

- cs_message, cs_message_channel, cs_message_duel and cs_message_audience: g:`@avatar_name`. It is kept after logout (S6), so a same-chunk message still broadcasts in both.
- cs_message_duel also needs `@player`.
- cs_message_room: arity raise in both.
- cs_channel_in / cs_channel_out / the audience commands work in S0; the member insert is skipped without `@player`.

Verdict: same.

**Game (27).** game.rs:1302-1400 and 1555-1640 against game_controller.rb and duel_controller.rb.

| Command | Ruby | Rust | Verdict |
|---|---|---|---|
| cs_match_start | `@match_log = get_cache` first in every state. Then g:`@player && @match_log && @duel == nil`. A double send or a send during the duel overwrites `@match_log`. | S0/S1 (no side): skipped entirely. With a side: `side.match_log` set before the guard | same except: get_cache in S0 (MatchLog cache fill only, see C); **C41-1** (short negotiation leaves `side.player`) |
| cs_request_actioncard_info / ver_info | `ActionCard[id]` then `sc_actioncard_info` (method_missing WARN) | lookup then bail, in all states | same (log level) |
| 14 duel commands | g:`@duel`. After the finish handler `@duel` is nil, so a command racing the end does nothing. S6 with the AI-penalty path keeps `@duel`. | `duel_command`: `s.duel`; the side is kept while a duel refers to it | same |
| cs_result_up / down / cancel / retry | g:`@reward && !finished`; S6 keeps `@reward` | `reward_command` on `side.reward` | same |
| cs_avatar_use_item | g:`@avatar`. S2: an unsaved `current_avatar`; `use_item` → `refresh` raises "Record not found" | `listeners > 0`, then `avatar.unwrap()` panics (rescued) | same (raise / no frame) |
| cs_debug_code | g:`@player && role == ADMIN` | `side.player` admin | **C41-1** after a short negotiation |

**Quest (41).** quest.rs:988-1210 against quest_controller.rb.

Ungated in both:
- cs_request_quest_map_info.
- cs_get_quest_log_info: `QuestLog[id]` or `""`.

Commands without a Ruby method raise in both: cs_set_quest_log, cs_select_game_session, cs_request_actioncard_info / ver_info.

| Command | Ruby | Rust | Verdict |
|---|---|---|---|
| cs_get_quest | g:`@player`, then `@player.current_avatar` | `session.player`, then `conn.avatar`, or `get_quest_without_avatar` | same in S0–S7; **S8 C41-4** |
| Other avatar commands | g:`@avatar` | `other` arm (avatar) | same |
| Duel commands | g:`@duel` | `duel_on` | same |
| cs_quest_next_land while `@duel` (double click) | WARN, return | `duel_on`, WARN | same |
| cs_quest_next_land during the reward game (`@duel` nil) | allowed: a new duel, and `@reward` stays the old one | `reward_world` swap | same |
| cs_quest_abort / cs_quest_delete during a duel | ungated by `@duel` in Ruby: `quest_all_clear` runs | same | same |
| cs_result_* | g:`@reward` | `reward_on` / `reward_world` | same |
| cs_avatar_use_item | g:`@avatar`; `@reward.update` | same | same |

**Match (16).** matching.rs:1659-1760 and 1872-1930. Covered in depth by r2 #6, r25 and r28; I re-checked the heads.

- Pre-login answers in both: cs_request_match_list_info, and cs_room_friend_check(0,0).
- cs_room_join sends ERROR_DUEL_WRONG_ROOM and clears `@match`.
- cs_room_exit / cs_match_finish: `@match` / `@opponent_player` clears.
- The rest return early (g:`@player`).
- cs_achievement_clear_check: g:`@avatar`.

Verdict: same (open items N28-1/2 unchanged).

**Data (17).** data.rs:235-470.

- Ungated in both: cs_request_other_avatar_info, cs_request_story_info, cs_check_exist_player, cs_request_ranking_list, cs_request_friends_info (empty).
- g:`@player` in both: cs_request_friend_list, cs_friend_invite, cs_send_comeback_friend, cs_find_avatar.
- g:`@avatar` in both: cs_request_rank_info, cs_request_channel_list_info, cs_get_profound.
- cs_create_avatar_success: in S0/S1 Ruby raises `nil.refresh` and Rust does nothing. Log only.

Verdict: same.

**Watch (10).**
- cs_watch_start: ungated until `@@audience_list[@player.id]`, which raises at the end in S0/S1.
- cs_watch_finish: sends a frame, then `release_object` raises without `@player`.
- cs_watch_cancel: g:`@duel == nil`.
- cs_start_ok and cs_avatar_use_item: method_missing WARN in both.

Verdict: same, except **C41-2**.

**Raid (31).** raid.rs:1264-1360 against raid_controller.rb.

- cs_boss_duel_start: g:`@player && @avatar && @duel == nil`. Otherwise it sends ERROR_PRF_NOT_FINISHED in S0, S2, and on a double click in S4. Rust: same gate on `world.is_some()`, which is taken in the finish handler (= `@duel = nil`).
- Duel commands: g:`@duel`.
- cs_result_*: no `@reward` on this server, so no-ops in both.
- cs_request_notice: the local `n` is nil without an avatar, so nothing is sent.
- cs_request_update_inventory: the split runs, then g:`@avatar`.
- The others: g:`@avatar`.

Verdict: same.

**RaidChat (7).**
- cs_request_comment: ungated (S0 works).
- cs_set_comment, cs_update_boss_hp: g:`@avatar`, which is kept after logout.

Verdict: same.

**RaidData (19).**
- Ungated in both: cs_request_ranking_list (`@rank_prf_inv`), and cs_change_profound_config (any S0 socket may change any profound's config in both).
- cs_send_profound_friend: `Profound[]`, then g:`@avatar`.
- cs_request_update_inventory: split, then g:`@avatar`.
- The rest: g:`@avatar`, cleared at logout.

Verdict: same.

**RaidRank (7).** cs_request_ranking_list is ungated; the other two are g:`@avatar` (kept after logout). Verdict: same.

**GlobalChat (5).** cs_add_help_list is ungated (S0 can add help). Self-pushout: Ruby raises `nil.id` after logout; Rust returns. Log only (r11). Verdict: same.

### A.2 Unbind and pushout gate (`if @player`) per server

All 12 servers with a negotiation gate unbind and logout on `session.player`. The pushout shapes were re-confirmed in r22. A failed renegotiation (`@player` nil) skips do_logout in both.

What lives on after that:
- **Game:** the side is kept while a duel refers to it. Same.
- **Quest / Raid:** Ruby leaves the duel in `MultiDuel` with no input, so it stalls. Rust drops the World. Not observable; see C.
- **Watch:** see C41-2.

## (B) Findings (client-reachable first; all need a modified client)

### C41-1. Game: a short-body negotiation leaves `side.player` set, so same-chunk commands act as the old player (LOW–MEDIUM; CONFIRMED in code)

**Ruby** (ulserver.rb:156, game_controller.rb:16-20, duel_controller.rb:134-137):
```ruby
@player = Player[id]          # id nil → nil; close_connection
...
if  @player&&@match_log&&@duel == nil      # cs_match_start
unless  @player && @player.role == ROLE_ADMIN; return  # cs_debug_code
```

**Rust.**
- net.rs `dispatch`, short negotiation:
  ```rust
  service.negotiation_nil(conn); ... ctx.close();
  ```
- game.rs:1535-1537 updates only the session:
  ```rust
  fn negotiation_nil(&self, conn: &mut Self::Conn) { conn.session.player = None; }
  ```
- The full negotiation path does update the side (game.rs:1563-1566): `s.player = conn.session.player.clone();`.
- `match_start` reads the side (game.rs:885): `if side.player.is_none() || side.duel.is_some() { return Ok(()) }`.
- `cs_debug_code` reads it too (game.rs:1379): `s.player.as_ref().is_some_and(|p| p.role == Some(ROLE_ADMIN))`.

**Scenario.**
1. Client X is logged in to Game as A, the match's a-side, and has no duel yet.
2. In one TCP write X sends `[00 02][00 00]\n` (negotiation with an empty body), then `cs_match_start(match_uid)`.
3. **Ruby:** `@player = nil`, socket closing. `cs_match_start` sets `@match_log` and stops. Nothing is sent to anyone and no DB write happens. Unbind skips logout (ghost entry).
4. **Rust:** `side.player` is still A, so `match_start` runs:
   - `oppnent_event_destructor` on opponent B;
   - B receives `sc_determine_session` and `sc_three_to_three_duel_start`;
   - `MatchLog#start_match` writes `state` / `start_at`;
   - a WatchDuel cache entry is created;
   - the duel ticks.
5. X's unbind then takes the `player == None` branch: the side is closed and the duel kept. B is left in a duel whose other side never acts.
6. When B logs out, B's do_logout penalty branch runs: ABORT penalty cache, or AP use on the AI path. In Ruby, B's own start would have raised on the ghost (`nil.last_ip`) and B is never charged.

**Also:**
- An admin X gets `cs_debug_code` executed after the short negotiation; Ruby returns early.
- The duel-finish `has_player` (game.rs:684) would also read A. That path is unreachable here, because the stalled duel never finishes.

**Fix shape.** Have Game's `negotiation_nil` also set `sides[ctx.id].player = None`, as the full path does.

### C41-2. Watch: a viewer whose `@player` became nil stays in Ruby's `@@audience_list` and keeps being updated; Rust drops it at unbind (LOW; LIKELY)

**Ruby** (watchserver.rb:26-36, watch_controller.rb:1283-1302, watch.rb:52-58):
- `unbind` runs `logout` only `if @player`. After a failed renegotiation (full or short body) the connection object stays in `@@audience_list[A]` with `@watch_duel` live.
- `all_duel_update` (1 s timer) keeps calling its `duel_update`. The sends go to a dead signature: EM returns -1 and nothing is raised.
- When the watched match reaches its finish command, `duel_finish_handler` → `release_object` → `@@audience_list.delete(@player.id)` raises NoMethodError inside the `each_value`.
- The timer's rescue logs `[DUEL:] fatal error`. **Every audience after the ghost in insertion order gets no update in that tick** (its frames arrive 1 s later).
- An abort stream does the same through `duel_abort_finish`.

**Rust** watch.rs:
- `unbind` (~1840) skips `do_logout` (session player None), then `self.st.lock().await.viewers.remove(&ctx.id)`.
- `all_duel_update` (1464-1483) finds no viewer for the dangling `(A, cid)` audience entry, and `duel_update` returns `Ok` (1348).
- So nothing raises and no tick is skipped.

**(b) Short body only.** `negotiation_nil` (1698-1700) clears `session.player` but not `viewer.player_id`. The full path (1724-1729) clears both. A same-chunk `cs_watch_finish` therefore runs `release_object` with A's id:
- Rust removes the audience entry and returns `Ok`.
- Ruby raises `nil.id` and keeps the ghost, which feeds the tick skip above.

**Scenario.**
1. X logs in to Watch as A and runs `cs_watch_start` / `cs_watch_command_get_start` on match M.
2. Other viewers V1 and V2 joined after X.
3. X sends `negotiation(<nonexistent uid>)`.
4. When M ends, Ruby's tick that runs X's finish skips V1 and V2's updates once. Rust does not.

**Effect.** Timing of other viewers' frames: one 1-second tick, once per ghost.

### C41-3. Lobby: the "inventory updating" cache key uses the session player id; Ruby uses `@avatar.player_id` (LOW; CONFIRMED code difference)

**Ruby** lobby_controller.rb:41, 51, 61, 72, 78-80:
```ruby
CACHE.set("update_card_inventory_info_#{@avatar.player_id}",true,60*60*1)
...
CACHE.delete("update_card_inventory_info_#{@avatar.player_id}")
cache_tmp = CACHE.get("update_card_inventory_info_#{@avatar.player_id}")   # cs_inventory_update_check
```

**Rust** lobby.rs:707, 720, 749, 762-764:
```rust
let pid = conn.session.player.as_ref().map_or(0, |p| p.id);
self.set_updating(pid, false, true).await?;      // key update_card_inventory_info_{pid}
```

**When they differ.** Only when `@player` and `@avatar` disagree:
- **S1 after a failed renegotiation in the same chunk:** pid 0 against A's id.
- **S8:** X (A, with an avatar) sends a successful `negotiation(B)` for another logged-in player and then, before Login, sends `cs_inventory_update_check`.
  - Ruby reads A's flags.
  - Rust reads B's: `(true, …)` against `(false, …)` whenever one of them is set. A flag stays set for 1 h after `update_chara_card_deck` / `update_slot_card_deck` raised.
- A raising `cs_update_*` in these states leaves the stale flag under a different player id.

### C41-4. Quest: `cs_get_quest` on a renegotiated socket (S8) gives the quest to `@player.current_avatar` (B) in Ruby and to `conn.avatar` (A) in Rust (LOW; CONFIRMED code; a variant of the open r23 "state F3")

**Ruby** quest_controller.rb:22-30:
```ruby
if @player
  ret = @player.current_avatar.get_quest(quest_map_id, time)
```
After `negotiation(B)`, `@player` is a new Player B object whose `current_avatar` is B's avatar. `@avatar` is still A's.

**Rust** quest.rs ~1123-1140:
```rust
if conn.session.player.is_some() { let Some(av) = conn.avatar.as_mut() else {...}; av.get_quest(...)
```
This acts on A.

**Scenario.** X is logged in to Quest as A, sends `negotiation(B)` (B logged in through Auth), then `cs_get_quest(map, t)` before Login.
- **Ruby:** B's AP is spent and B gets the quest inventory row; the `sc_get_quest` events go to B's avatar's (unregistered) listeners, so nothing is sent.
- **Rust:** A's AP is spent and A gets the quest; the `sc_get_quest` / `sc_energy_info` events are sent to X.

## (C) Residual gaps and notes

- **Game S0 `cs_match_start`.** Ruby still runs `MatchLog::get_cache`: a memcache read plus `MatchLog[id]` through the Sequel caching plugin, which fills the model cache on a miss. Rust skips the whole command. This is not observable: every MatchLog write goes through `save_changes`, which invalidates the entry.
- **Quest and Raid after a failed renegotiation during a duel.** Ruby leaves the MultiDuel (and the AI) in the update lists: unbind skips do_logout. Rust drops the World (raid.rs `lingers` needs `player.is_some()`). Neither engine has a per-phase server timeout (multi_duel.rb has only the turn limit), so the Ruby duel stalls without DB writes. Not counted.
- **Not counted (log level only):**
  - Commands with no Ruby method: Lobby 3, Quest 4.
  - `sc_actioncard_info` in Game; `sc_add_notice` in Match.
  - Pre-guard log lines in Lobby (combine, draw_lot, copy_card, dialogue, notice_selectable, favorite id).
  - Data `cs_create_avatar_success` in S0.
  - GlobalChat self-pushout.
  - `last_nil` decode errors raised before the avatar gate.
- **Not re-derived here:** Match N28-1/N28-2, Game "state F3", and r18 E1–E4. They are unchanged in this tree as far as these gates go.
- **Not traced:** whether EM reads a socket whose close was scheduled from another connection's callback (pushout) in the same turn. If it does, S7 commands run with `@player` nil and `@avatar` set, which would widen C41-3.

## Counts

**Scope:** 258 receive commands × 9 states over 13 servers, plus the dispatch layer (11 cases) and the unbind/pushout gates (12 servers).

| Verdict | Count |
|---|---|
| Same | all commands, except the 4 findings below |
| Findings | 4, all needing a modified client: C41-1 low–medium, C41-2 low, C41-3 low, C41-4 low (variant of known F3) |
| High | 0 |
| Medium | 0 |

Every command was mapped to its Rust arm (100%). None is missing in Rust.

**Memory.** Nothing was read from or used out of the user's memory.
