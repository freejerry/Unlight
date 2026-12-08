# Round 20: recheck of r18/r19 at rust-backend 5a9a27b, and review of the diff c1f8c60..rb

Tree: `rb` = 5a9a27b (the working tree is checked out at that commit and clean). Ruby: app/server/src.

Read only; the BRIEF blindness rules were kept. Nothing in the repo was modified. Rust comments that claim parity were ignored.

Ruby facts come from Ruby 2.7.8. The new fuzz harness is in `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r20parse/`:
- `funcs.rs` is copied verbatim from `rb:db/achievement.rs:164-432`.
- The other files are `main.rs`, `fuzz2.rb`, `edge.rb`, `cmp.rb` and `cmp2.rb`.

## Scope and coverage

### Part B: every hunk of `git diff c1f8c60 rb -- server-rs/crates`
24 hunks in 10 files, 223 insertions and 37 deletions.

| # | Hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1-4 | achievement.rs `hex_strtod` / `ruby_hex_float` rewrite, plus the `ruby_to_f` hook `&b[k-1..]` | object.c `rb_cstr_to_dbl` (copy loop into a `DBL_DIG*4+10` buffer, `_` only between decimal digits), util.c `ruby_strtod` hex path | same. 1,200,044 cases gave 0 mismatches (see N18-1) |
| 5 | achievement.rs test `to_f_cases_file` | — | test only, not used as evidence |
| 6 | live_avatar.rs `sync_after_raise` | one `@avatar` object | see E1 below. Correct where it is called; not called on every raise path (**N20-2**) |
| 7 | live_avatar.rs `update_deck_name` `sql_literal_check` after the in-memory assignment | avatar.rb:1136-1140 + Sequel literal + SQLite NUL | same (packet F1 FIXED). Only the error text differs, which is log only |
| 8-10 | net.rs `Service::after_error`, called in `run_control` (both loops) and `dispatch` (handler `Err`, not `Uncaught`) | — | mechanism OK. Coverage gap: **N20-2** |
| 11 | data.rs `avatar_without_events = true` around the clean-ups | data_controller.rb:226-232 | same (E3 FIXED) |
| 12 | game.rs catch → pump → resume around `three_to_three_duel` | game_controller.rb:57/69/81/91 | same (N18-3 FIXED). A pump error drops the held panic; this affects the log only, as r16 Note 1 already says |
| 13 | game.rs `after_error` (this connection's side only) | — | see **N20-2** |
| 14 | lobby.rs `after_error` | — | OK |
| 15 | matching.rs `rescued(check_boot())` | matching.rb:68-75 `rescue => e` | same |
| 16 | matching.rs `rescued(radder_match_update())` | matching.rb:85-91 | same (N18-2 FIXED) |
| 17 | matching.rs `after_error` | — | OK |
| 18-20 | quest.rs: World installed, `duel_on`, `reward_world` and ticks set before do_determine_session; catch → pump → resume | quest_controller.rb:169-203 | E2 and N18-3 FIXED. The `@no`-nil follow-up still differs: **N20-1** |
| 21 | quest.rs `after_error` | — | OK for commands and controls; tick-path gap: **N20-2** |
| 22 | raid.rs `run_held` + pump + resume at duel start | raid_controller.rb:82 | same (N18-3 FIXED) |
| 23 | raid.rs `after_error` | — | tick-path gap: **N20-2** |
| 24 | watch.rs `v.duel = Some(..)` right after `World::new_multi_duel` | watch_controller.rb:61/86/119/145 | `cs_watch_cancel` is FIXED. The `@no`-nil follow-up still differs: **N20-1** |

Coverage: 24/24 hunks reviewed (100%).

## (A) Status of r18 and r19 findings at 5a9a27b

| Finding | Status | Evidence |
|---|---|---|
| **N18-1** hex `to_f` with `_` | **FIXED** | (1) The r18 600k corpus gives 0 mismatches (`to_i`, `to_inum` and `to_f` bits). (2) 600k new cases focused on signed `0x` with `_`, `.`, `p`/`e`, spaces, NUL, `　`, 0-80 leading zeros and 1-70 hex digits (the 70-byte copy buffer and its truncation) give 0 mismatches. (3) 44 extreme cases give 0 mismatches: p±2095/2096/99999, subnormals 2^-1074/-1075, `0x1.fffffffffffff8p1023`, long mantissas, `p1_0000`. Every row of the r18 table now matches; for example `-0xf_0` is -15.0, `-0x1.8_8p1` is 0.0 and `+0Xea_0.` is 234.0 |
| **N18-2** ladder timer panic | **FIXED** | matching.rs:453 `crate::net::rescued(s.radder_match_update())` turns the panic into `Err`, which is logged, and the loop goes on, like Ruby's `rescue`. `check_boot` is wrapped too (matching.rs:439). `check_connection_sec` is not wrapped and returns `()`; no panic source was found there |
| **N18-3** duel-start raise skips pump | **FIXED** in all three: game.rs:1014-1018, quest.rs:506-510, raid.rs:847-854 | — |
| **E1** avatar row / `pending_row` desync after a raise | **CHANGED: fixed on the command and control paths, still open elsewhere** | Details below, and **N20-2** |
| **E2** quest duel stored after the session | **FIXED** for the r18 consequences | quest.rs:458-465 installs the World, `duel_on` and the ticks before `chara_card_parent_id` / dialogue / `sc_determine_session`. Later `cs_quest_next_land` is blocked (quest.rs:265), and logout sends `ERROR_GAME_QUIT` (quest.rs:925-930). Residual: when this is the connection's first quest duel, Ruby's `@no` is nil and its `do_logout` raises (**N20-1**) |
| **E3** data `do_login` events flag | **FIXED** | data.rs:107-116: the flag is `true` from before `AvatarState::load` / `deck_clean_up_all` / `quest_all_out` and is cleared after them. A missing state row clears it too (race only) |
| **E4** watch duel set late | **FIXED for `cs_watch_cancel`** (watch.rs:1571) | Residual: Ruby's `@no` is nil on a first watch, so later `cs_watch_start` / `release_object` raise (**N20-1**) |
| packet **F1** deck rename NUL | **FIXED** | live_avatar.rs:410-412 calls `sql_literal_check(name)?` after the cached deck takes the new name and before the UPDATE. The DB keeps the old name and the cache holds the new one, as in Ruby (no caching plugin on CharaCardDeck). Error text differs: log only |
| packet **F2** nil/empty session_key | STILL OPEN (unreachable) | session.rs is not in the diff |
| packet **F3** Float ≥ 2^63 packed into an int | STILL OPEN (unreachable) | rule/num.rs:323 is unchanged |
| state **F1** teardown logout order | STILL OPEN | net.rs only gained `after_error`; `EXITING` and the unbind order are unchanged |
| state **F2** quest/raid/watch double login uses the new player | STILL OPEN | quest.rs:1028/1034, raid.rs:1283, watch.rs:1727 are unchanged |
| state **F3** second login on the same socket (Game/Match) | STILL OPEN | game.rs `sides.insert` path and matching.rs `ConnShared` are unchanged |
| state **F4** GlobalChat sending key (log only) | STILL OPEN | global_chat.rs is not in the diff |
| r19-A **F1** refreshes that do not raise | STILL OPEN | player.rs:175, match_log.rs:78, achievement.rs `reload_inv`, live_avatar.rs `notice_reload`, player.rs `auth_off_all` / `logout_all` are unchanged |
| r19-A **F2** land_clear with a negative land / `quest_time_go(0)` | STILL OPEN | live_avatar_quest.rs:1054 `checked_shl(..).unwrap_or(0)` |
| r19-A **F3** unguarded `LiveAvatar::save` on a 0 effect | STILL OPEN | live_avatar_items.rs is not in the diff |
| r19-A **F4** `MatchLog::save` diffs against the DB | STILL OPEN | — |
| r19-A **F5** CPU deck `ret.save` / scripts before_destroy refresh | STILL OPEN | — |
| r19-A **F6** dirty baseline reset after the UPDATE | STILL OPEN | — |
| r19-A **F7** clear_all log order | STILL OPEN | — |
| **B19-1** boot master load only in the 4 duel servers | STILL OPEN | main.rs:93 |
| **B19-2** failing ROLLBACK replaces the block error | STILL OPEN | db/mod.rs:136 `sqlx::query("ROLLBACK").execute(pool).await?;` |

### E1 trace: every path where an engine refresh or change can precede a raise

The mechanism (achievement.rs:979-985):
- Every engine change to the avatar row goes through `Achievements::refresh`. That sets `refreshed = true` and `pending_row`. The only engine UPDATE of `avatars` is `set_gems` (achievement.rs:2418), which comes after a refresh.
- `LiveAvatar::sync` copies `pending_row` into `row`. `LiveAvatar::refresh` / `apply_refresh` clears it.
- `after_error` therefore restores the single-object view when it runs. The remaining question is where it runs.

| Raise site / call path | Is `after_error` reached? |
|---|---|
| Lobby commands: get_notice_selectable_item (live_avatar_money.rs:566-611), clamps_click (:540-553), real_money/serial (:383-473), buy / buy_part (live_avatar_items.rs:235-320), item use (:498-507), exchange (:972-1009, :1127), login bonus (lobby.rs:364-395), create_avatar / rookie_present (lobby.rs:863-886, regist.rs:293-319), achievement checks (lobby.rs:930-964), profound paths (live_avatar_profound.rs:112, 664) | yes. `dispatch` → `after_error` → `conn.avatar.sync()`. The r18 trigger `"<a1>,0,<a2>,-100"` now leaves `row.gems` current, so a later buy reads the granted gems |
| Lobby / Quest / Raid / Match control messages that return `Err` | yes (`run_control`) |
| Quest commands, including `cs_quest_next_land` → land_clear (live_avatar_quest.rs:1097), quest_all_clear (:1209-1309), the duel finish when it runs inside a duel command's pump | yes |
| Raid commands, including the avatar lent to the World (`run_held` returns it to `conn.avatar` before the error goes up) | yes |
| Match `cs_achievement_clear_check` (matching.rs:1748-1753 syncs explicitly) | yes |
| Game: a raise inside a command of connection C, affecting C's own avatar | yes |
| **Quest `DuelTick` / `AiTick`** (quest.rs:1209-1237): `duel_update_rescued` and `rescued(self.pump)` errors are logged inside `control`, which then returns `Ok` | **no** → N20-2 |
| **Raid `DuelTick` / `AiTick`** (raid.rs:1384-1425): same pattern | **no** → N20-2 |
| **Game duel tick** (`GameServer::tick`, game.rs:391-421): runs `pump` → `apply_results` / `duel_finish_handler` / `finish_reward` for both sides, outside any connection | **no** → N20-2 |
| **Game, the opponent's avatar** when the finish runs from C's command (`apply_results` loops both avatars; `duel_finish_handler` runs for both handlers) | no; game.rs:1477-1482 syncs only `sides[ctx.id]` → N20-2 |
| **RaidData** (raid_data.rs keeps `conn.avatar: LiveAvatar` and runs `check_profound_reward` → `get_profound_tresure` / `write_notice`, `use_item`, `update_current_deck_index`) | **no `after_error` impl** → N20-2 (small exposure) |
| Data `do_login` (`Achievements` is local; `conn.avatar` is a `model::Avatar`), GlobalChat `prf_owner_avatar` and Data `get_profound` (a fresh LiveAvatar per call) | not applicable |

Possible reversion by the new sync. I checked whether `after_error`'s sync could overwrite in-memory changes that LiveAvatar made after the engine's refresh and that Ruby would keep. In every path traced, an engine refresh is followed by `sync` or by `LiveAvatar::refresh` before LiveAvatar writes the row again:
- `set_exp`, `set_gems_f` and `duel_energy_use` refresh first;
- `buy` syncs after each grant, before `pay`;
- quest_delete syncs before setting `quest_flag` / `quest_clear_num` in memory. A later engine refresh drops those in both versions; Ruby's `refresh` discards unsaved columns too.

I found no case where the new sync reverts a value Ruby keeps.

## (B) New findings

### N20-1: the duel kept after a failed start has no `@no` in Ruby when it is the connection's first duel; Rust treats the side as 0 (low, CONFIRMED in code; same data triggers as E2/E4)

This is the residual of E2 (Quest) and E4 (Watch). The fixes now keep the duel, but Ruby's follow-up raises are not reproduced.

**Ruby.** `@no` is assigned only in `set_duel_handler`:
- Quest: duel_controller.rb:177.
- Watch: watch_controller.rb:223.

A raise in `do_determine_session`, after `@duel = MultiDuel.new`, comes before `set_duel_handler`. On the connection's first duel `@no` is therefore nil, and `@duel.entrants[nil]` raises TypeError ("no implicit conversion from nil to integer").

**Watch.**
- Ruby:
  - A later `cs_watch_start` raises at its reset (watch_controller.rb:31-37 `if @duel; @duel.entrants[@no].exit_game`). Nothing is sent, and the viewer can never watch again on that socket.
  - `release_object` (watch_controller.rb:1283-1292; reached from `cs_watch_finish`, finish/abort and logout) deletes the audience entry and `@watch_duel`, then raises before `@duel = nil`. A later `cs_watch_cancel` therefore still answers nothing.
  - A `Logout` that raises in `do_logout` skips `@player = nil` and `close_connection` (ulserver.rb:204-211).
- Rust:
  - watch.rs:1488-1491 clears `v.duel` and the new watch proceeds normally.
  - watch.rs:989-998 `release_object` clears `duel`, because `Viewer.no` defaults to 0 (watch.rs:1655).
  - After `cs_watch_finish`, Rust answers `cs_watch_cancel` with `sc_watch_cancel`; Ruby does not.

**Quest.**
- Ruby: quest_controller.rb:540-547 `do_logout`. After `delete_connection` and the `[Duel.destruct]` log, `@duel.entrants[@no].exit_game` raises:
  - no `sc_error_no(ERROR_GAME_QUIT)` is sent, and `@duel` stays;
  - on a `Logout` command the socket stays open with `@player` set;
  - on a push-out, the raise propagates into the new connection's `login` (quest_controller.rb:509-512), so that login fails once.
- Rust: quest.rs:925-930 sends `ERROR_GAME_QUIT`, clears the player and closes.

If an earlier duel on the same socket had started normally, `@no` is 0 in Ruby and both versions agree.

**Trigger.** The same data errors as E2/E4: a missing Dialogue row or nil content, an empty deck id string, or a nil card level during the first watch or first quest duel of a connection.

**Fix shape.** Model `no: Option<usize>` (None until `set_duel_handler`), and raise "no implicit conversion from nil to integer" where Ruby indexes `entrants[@no]`.

### N20-2: the E1 fix runs only when a command or control message returns `Err`. Raises that Quest/Raid ticks, the Game duel tick, the Game opponent side and RaidData catch themselves still leave `LiveAvatar.row` stale (low-medium, CONFIRMED in code; trigger needs a raise after a refresh or grant inside a duel finish, which is data-dependent)

**Ruby.** `MultiDuel.update` / `AI.update` are wrapped in `rescue => e` in the server's timer (quest.rb, raid.rb, game.rb). The finish handlers run on the controller's single `@avatar`. Gems, exp and records granted before the raise are on that object.

**Rust.**
- **Quest:** quest.rs:1209-1220 (and :1226-1237 for AI) logs the pump error inside `control()` and returns `Ok`. `run_control` (net.rs:597-607) calls `after_error` only on `Err`.
  - `duel_finish_handler` → `quest_all_clear` (live_avatar_quest.rs:1284-1309) runs several engine `achievement_check`s and syncs only at the end.
  - The engine's own `set_gems` → `fire(AchEvent::Gems)?` (achievement.rs:2426) can also raise after it wrote the DB and `pending_row`.
  - Any raise in between leaves `row` stale and `pending_row` / `refreshed` set.
- **Raid:** raid.rs:1384-1425, the same pattern.
- **Game:**
  - `GameServer::tick` (game.rs:391-421) runs `pump` → `apply_results` and `duel_finish_handler` / `finish_reward` for both sides, with no connection.
  - When the finish runs inside a command of connection C, `after_error` (game.rs:1477-1482) syncs only C's avatar, not the opponent's.
  - Game never calls `sync` on the success path either. It relies on the `av.refresh()` at match start and in finish_reward, so it is the least exposed.
- **RaidData:** there is no `after_error` at all (raid_data.rs). Its `conn.avatar` is a long-lived `LiveAvatar`, and `get_profound_rank` begins with `sync()` (live_avatar_profound.rs:685), which later applies a leftover `pending_row`.

**Consequences.** These are the r18 E1 effects, now limited to these paths:
- (a) Quest `cs_avatar_update_check` (quest.rs:224 → live_avatar.rs:578-600) compares the stale row with the refreshed one and sends extra `sc_update_gems` / exp / level events that Ruby does not send.
- (b) The leftover `pending_row` is applied by the next `sync` of a later command, for example quest `next_land` → `land_clear` → `sync`, or RaidData `get_profound_rank`. That reverts in-memory columns written in between without a refresh. Two examples:
  - `current_deck` via `update_current_deck_index`, after which `update_current_deck_index(old)` skips its save (the r18 second effect);
  - energy written by AP use.
- (c) Until then, the engine's `avatar()` (achievement.rs:1009) evaluates `duel_win_check` / `level_check` / `quest_point_check` against `pending_row` rather than the object.

**Trigger example.** A quest duel won by an AI-driven final step (the finish runs in `DuelTick`). In `quest_all_clear` a CLEAR_RECORDS achievement grants TG_GEM, and a later record in the same check raises (operator data, or the event-chain listener quirk on `fire`). The client then sends `cs_avatar_update_check`: Rust sends a spurious gems update; Ruby sends none.

**Fix shape.** Call `sync_after_raise` on the avatar(s) where those tick handlers log an error:
- quest.rs:1211/1215/1228/1232;
- raid.rs:1393/1397/1414/1418;
- game.rs:405/413, for every side of the duel;
- in game `after_error`, for the opponent as well;
- add an `after_error` for RaidData.

## (C) Residual gaps / notes (not counted)

- **Quest world installed before a failed start (E2 path).**
  - Rust's `after()` registers Duel/AI ticks for a World whose `three_to_three_duel` never ran. Ruby also keeps the MultiDuel (and its AI) in the update lists, where `update` is `event_resume`.
  - I did not verify that Rust's `duel_update_rescued` / `ai_update_rescued` are no-ops on an unstarted World, as Ruby's are.
  - Duel commands sent in that state: Rust runs `w.ev(Obj::Ent(0), ..)`. On a first duel, Ruby's `@duel.entrants[@no]` (nil `@no`) raises. This is part of N20-1, and the client would not normally send them.
- **`sync_after_raise` failure.** When `pending_row` is None and the row was deleted, the sync's `refresh` fails and the error is logged. That is an extra log line only.
- **Game `create_avatar` / `AvatarState::info_set`** (lobby.rs:877-882) writes avatar columns through `AvatarState` without touching `LiveAvatar.row`. This is outside the diff and reachable only on a fresh avatar (no expired parts, no recovery gap). Not traced further.

## Coverage stats

- Diff: 24/24 hunks reviewed (100%). The parser hunks were verified by execution: 1,200,044 cases, 0 mismatches.
- Earlier findings rechecked: 23 in total.
  - r18: 14 (N18-1..3, E1-E4, packet F1-F3, state F1-F4).
  - r19: 9 (A F1-F7, B19-1, B19-2).
- Status:
  - **FIXED (6):** N18-1, N18-2, N18-3, E2 (its r18 consequences; first-duel residual in N20-1), E3, packet F1.
  - **CHANGED, partly fixed (2):** E1, with residual N20-2; and E4, where `cs_watch_cancel` is fixed and the residual is N20-1.
  - **STILL OPEN (15):** packet F2 and F3, state F1-F4, r19-A F1-F7, B19-1, B19-2.
- New: 0 high, 0 medium, 1 low-medium (N20-2), 1 low (N20-1).
- Memory: nothing was read from or used out of the user's memory.
