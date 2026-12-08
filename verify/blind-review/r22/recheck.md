# Round 22: recheck of r21 at rust-backend b590218 (`rb`), and review of the diff b49eeeb..rb

Tree: `rb` = b590218 (working tree at that commit). Ruby: app/server/src (+ app/server/script). Read only; BRIEF blindness rules kept (no git log, no tests/fixtures/md). Rust comments claiming parity were ignored.

Diff `b49eeeb..rb -- server-rs/crates`: 17 files, 28 hunks (+187/-86). net.rs and session.rs are NOT in the diff.

## (A) Status of r21 items at b590218

| Finding | Status | Evidence |
|---|---|---|
| **N21-1** TERM deadlock when a logged-in client closes during the trap-logout pass | STILL OPEN | net.rs not in diff (`exit_logouts` turn wait, `lock_reactor(None)` after a closing break unchanged) |
| **N21-2** conn id / `LIVE` taken at task start | STILL OPEN | net.rs not in diff |
| **N21-3** self-closed connection not ordered at stop | STILL OPEN | net.rs not in diff |
| **state F2** Quest/Raid/Watch pushout acts on the new player / recovers from a ghost | **FIXED** | see A.1 below |
| **state F3** second login on same socket (Game/Match) | STILL OPEN | game.rs / matching.rs not in diff |
| **state F4** GlobalChat sending key (log only) | STILL OPEN | global_chat.rs not in diff |
| **N20-1** `@no` nil on first quest/watch duel | STILL OPEN | quest.rs/watch.rs hunks touch only login/pushout. Quest `leave` (quest.rs:917-937) is still infallible and watch `release_object` (watch.rs:990-998) still never indexes `entrants[@no]`, so the Ruby raise (incl. the one that would now propagate through the new PushOut ack into the pushing login) is still not reproduced |
| **N20-2** `sync_after_raise` missing on tick/opponent/RaidData paths | STILL OPEN | no `after_error`/tick changes; raid_data.rs, game.rs not in diff |
| packet **F2** nil/empty session_key | STILL OPEN (unreachable) | session.rs not in diff |
| packet **F3** Float >= 2^63 packed into int | STILL OPEN (unreachable) | rule/num.rs not in diff |
| r19-A **F1** refreshes that do not raise | **FIXED** | player.rs:175-183 `Player::refresh` -> Err("Record not found"); match_log.rs:78-82 bails; achievement.rs:1111-1122 `reload_inv` bails; live_avatar.rs:703-709 `notice_reload` now "Record not found" for a missing row and the split NoMethodError only for a NULL body; player.rs:391-417 `auth_off_all`/`logout_all` load all rows first then act on each loaded object (Sequel `.all{}`), and `logout` -> `refresh` now raises on a vanished row. Callers checked: data.rs:261 (`@player.refresh` in cs_create_avatar_success, data_controller.rb:18), match_log.rs:271 (`set_finish`), player.rs:629 (`logout`) |
| r19-A **F2** land_clear negative land / quest_time_go(0) | **FIXED** | live_avatar_quest.rs:1058-1062 saves only when `progress` changed (`1<<neg` = 0 -> no UPDATE, as avatar_quest_inventory.rb:49 `progress|=..; save_changes`); :1666-1674 skips the UPDATE for `v == 0` (avatar_quest_inventory.rb:130 equal Time -> no change) |
| r19-A **F3** unguarded `LiveAvatar::save` on a 0 effect | **FIXED** | live_avatar_items.rs:523-597: heal_ap_force, get_gems, ap/friend/part_max_up save only when the value changed. nil -> default (5/10/AP_INV_MAX) still counts as a change, as avatar.rb:3503/3514/3524 assign first. Event order unchanged (push before save for *_max_up, after for get_gems/heal) = avatar.rb:3501-3528, 1533-1539, 1673-1679. `set_sale_limit` always changes `sale_limit_at`, so no guard is needed |
| r19-A **F4** `MatchLog::save` diffs against the DB | **FIXED** | match_log.rs:178-216 compares with `orig` (the object's loaded row: DB via `get`/`refresh`, or the model-cache row via `get_cache`), and writes the new values into `orig` before the UPDATE (Sequel clears changed columns first). `get` now uses `SELECT *` + `to_row`, which decodes TEXT through `RawText`, so `match_name` keeps its raw form as before |
| r19-A **F5** CPU deck `ret.save` / delete_all_cpu_data before_destroy refresh | **FIXED** | duel_load.rs:710-730: after INSERT, row read back (raises "Record not found"), then a second UPDATE of `updated_at` with `require_one` (chara_card_deck.rb:271-272 `create` + `ret.save`; other columns rewritten with identical values in Ruby). scripts.rs:191-195: existence check after the card moves and before the DELETE, inside the tx (chara_card_deck.rb:54-60 before_destroy ends with `refresh`) |
| r19-A **F6** dirty baseline reset after the UPDATE | **FIXED** | combine.rs:512-516, live_avatar_parts.rs:157-158, profound.rs:1029-1030 reset the baseline before the UPDATE/require_one |
| r19-A **F7** clear_all log after the UPDATE | STILL OPEN | avatar.rs:571-577 unchanged (not in diff) |
| **B19-1** boot master load only in 4 duel servers | **CHANGED (partly fixed)** | main.rs:96-101: the 9 non-duel servers now run `boot_feat_check` (duel_load.rs:33-41), so a NULL `feat_no` stops all 13 servers as load_master already did for 4. Residual: the trigger set still differs from Ruby's in both directions, and the admin scripts are not covered -> **N22-1** |
| **B19-2** failing ROLLBACK replaces block error | **FIXED** | db/mod.rs:136-137 `let _ = ROLLBACK` then returns the block's `r` (transactions.rb:226-232) |

Totals: 19 items. **FIXED 8** (state F2, r19-A F1-F6, B19-2). **CHANGED 1** (B19-1). **STILL OPEN 10** (N21-1, N21-2, N21-3, state F3, state F4, N20-1, N20-2, packet F2, packet F3, r19-A F7).

### A.1 Double-login pushout, verified per service against Ruby

Ruby `ULServer#login` (ulserver.rb:184-200): `if @player && @@online_list.include?(@player.id) then pushout`; then `if @player: regist_connection; login_cert; do_login`. An exception in `pushout` aborts the rest of `login` (no regist/login_cert/do_login). `ULServer#logout` (ulserver.rb:204-211): `if @player: delete_connection (@@online_list.delete(@player.id)); do_logout; log; @player = nil` then `close_connection` (a no-op on a dead connection).

| Service | Ruby pushout | Rust at b590218 | Verdict |
|---|---|---|---|
| Quest | quest_controller.rb:509-512 `online_list[id].player.logout(true); online_list[id].logout` | quest.rs:1023-1047 sends `PushOut(ack)` and propagates `ack.raise`; a dead receiver -> bail "undefined method `logout' for nil"; no `delete_player`. quest.rs:1210-1219: old conn runs `player.logout(true)` on **its own** player (nil -> raise), then `leave(false)` deletes `online[own id]` | same |
| Raid | raid_controller.rb:656-659 (same as Quest) | raid.rs:1274-1292 (same shape), raid.rs:1381-1390: own `player.logout(true)` then `leave(false)`; a do_logout raise in `leave` (after `delete_connection`, as Ruby's order) goes back through `ack.raise` -> pushing login bails before `regist` | same |
| Watch | watch_controller.rb:1270-1272 `online_list[id].logout` (no `player.logout`; ghost: `close_connection` only, no raise) | watch.rs:1716-1733 ignores a failed send and only propagates a raise; watch.rs:1785-1801 old conn: if own player: delete `online[own id]`, `release_object`, `player_id = None`, `[LogOut] ip`, player None; always `close()` | same (release_object's own raise remains N20-1) |
| Game, Match | game_controller.rb:310, match_controller.rb:892 `online_list[id].logout` | game.rs:1520-1533/1602-1606, matching.rs:1705-1718/1767-1771: `leave` deletes `online[own player id]` (game.rs:1669, matching.rs:1818); a send failure is ignored | same (already right) |
| Data, Lobby | data_controller.rb:203, lobby_controller.rb:872 `close_connection; player = nil` (entry not deleted) | data.rs:228-240/438-441, lobby.rs:565-576/781-784: close + player None; X's `regist` overwrites keeping the key's position | same (already right) |
| Chat, GlobalChat | chat_controller.rb:88, global_chat_controller.rb:28 `online_list[id].logout` (+ `@@recipient_list.delete(new id)`) | chat.rs:255-270, global_chat.rs:508-523 | same (already right, r4) |
| RaidChat, RaidData, RaidRank | `player.logout(true); logout` | raid_chat.rs:175-193/244-253, raid_data.rs:315-333/390-399, raid_rank.rs:150-168/230-239 | same (already right) |

Scenarios checked:
- **Nil-player ghost lockout (Quest/Raid).** X logged in as A; X renegotiates with a nonexistent uid (session.rs:184-188: `player = None`, close) or with a non-login player B (`player = Some(B)`, close). Its unbind deletes nothing or `online[B]`, so `online[A]` stays with a dead sender. Every later login of A: `tx.send` fails -> bail, no `regist` -> A is locked out of Quest/Raid until restart, exactly as Ruby's `nil.logout` NoMethodError. If the old task is still alive with `player = None` (close not yet processed), the PushOut handler raises the same message. Raid's lingering task requires `player.is_some()` (raid.rs:1216), so it can only receive a PushOut in the renegotiated-B case, where Ruby also has a non-nil `@player`.
- **Watch ghost**: no raise, login proceeds; `regist` overwrites the existing key in place (session.rs:105-109 keeps `seq`), as Ruby's Hash assignment.
- **Renegotiated old connection (Y logged in as A, renegotiated as B).** Quest/Raid: `B.logout(true)` writes B's row, `online[B]` deleted, `online[A]` overwritten in place by X. Watch: `online[B]` deleted, `audience` entry of B removed (viewer `player_id` follows the negotiated player, watch.rs:1709). All as Ruby.
- **Normal pushout**: `online[A]` deleted by the old connection, then X registered at the end of the order (new `seq`), as Ruby's delete + insert.
- **is_self** (Quest/Raid): own `logout(true)` then own logout and return; a Raid do_logout raise propagates. Same as Ruby.

## (B) Every hunk of `git diff b49eeeb rb -- server-rs/crates`

| # | File / hunk | Ruby counterpart | Result |
|---|---|---|---|
| 1 | achievement.rs:1115 `reload_inv` bails when the row is gone | `ai.refresh` (avatar.rb:4043/4259) | same |
| 2 | combine.rs:509 baseline reset before UPDATE | Sequel clears changed_columns before `_update` | same |
| 3 | duel_load.rs:30 `boot_feat_check` | feat.rb:186-240 at `require 'unlight'` | trigger set differs: **N22-1** |
| 4 | duel_load.rs:699 CPU deck read-back + `updated_at` UPDATE, stop check between | chara_card_deck.rb:271-272 | same (stop check models the TERM trap between Ruby steps, as elsewhere in that loop) |
| 5 | live_avatar.rs:703 notice_reload messages | AvatarNotice refresh / split | same |
| 6 | live_avatar_items.rs:523 heal_ap_force / *_max_up guards | avatar.rb:1673-1679, 3501-3528 | same |
| 7 | live_avatar_items.rs:587 get_gems guard | avatar.rb:1533-1539 | same |
| 8 | live_avatar_parts.rs:154 baseline before UPDATE | part_inventory.rb save_changes | same |
| 9 | live_avatar_quest.rs:1055 land_clear guard | avatar_quest_inventory.rb:48-51 | same (NULL `progress` treated as 0 is pre-existing; column default 0) |
| 10 | live_avatar_quest.rs:1659 quest_time_go `v != 0` | avatar_quest_inventory.rb:130-133 | same |
| 11-16 | match_log.rs: struct without FromRow, `orig`, `get` via `SELECT *`/`to_row`, `refresh` raises, `from_row`, `save` vs `orig` | match_log.rb save_changes / refresh / `MatchLog[]` via cache | same (see F4 above) |
| 17 | db/mod.rs:133 ROLLBACK error ignored | transactions.rb:226-232 | same |
| 18 | db/mod.rs:141 doc comment move | - | no behaviour |
| 19 | model_cache.rs:95 `Row: Default` | - | no behaviour |
| 20 | player.rs:171 `refresh` raises | Sequel refresh | same |
| 21 | player.rs:386 auth_off_all / logout_all load-all-then-act | player.rb:72-74, 285-290 | same |
| 22 | profound.rs:1026 baseline before UPDATE | profound_inventory.rb save_changes | same |
| 23 | main.rs:93 `boot_feat_check` for non-duel servers | every server `require 'unlight'` | see N22-1 |
| 24 | scripts.rs:188 before_destroy refresh | chara_card_deck.rb:54-60, script/delete_all_cpu_data.rb | same |
| 25-26 | quest.rs:1024 login pushout, :1202 PushOut control | quest_controller.rb:509-512, :532-550; ulserver.rb:184-211 | same (A.1) |
| 27-28 | raid.rs:1274 / :1376 | raid_controller.rb:656-659, :670-719 | same (A.1) |
| 29-30 | watch.rs:1716 / :1786 | watch_controller.rb:1270-1293 | same (A.1) |

(28 `@@` hunks in git's count; rows 11-16 and 18-19 split/merge hunks by topic.) Coverage: 28/28 hunks reviewed (100%).

## (C) New findings

### N22-1. The boot feat check fires on a different set of bad feat rows than Ruby's `require 'unlight'`, and the admin scripts skip it (low, CONFIRMED in code; operator master data only)

**Ruby.** feat.rb:196-238 runs for every Feat row in every process that does `require 'unlight'` (all 13 servers and the scripts in app/server/script, e.g. delete_all_cpu_data.rb:3):
- `condition_check_gen(f.condition).gsub("__FEAT__", f.feat_no.to_s)` -> `instance_eval`. With a NULL `feat_no`, a condition holding a card token (COND_CARD, feat.rb:28-80, e.g. `S3+`) yields `owner.greater_check(,ActionCard::SWD,3)` -> SyntaxError. A condition with only distance tokens (`S:`, `L:` ...), the `W*n` token, or none at all contains no `__FEAT__`, so a NULL `feat_no` is harmless.
- `ai_card_cond_gen(f.condition)` (feat.rb:505-507) does `str.delete!(..)`: a NULL `condition` raises NoMethodError, whatever `feat_no` is.
- `f.orig_caption.force_encoding("UTF-8").gsub(...)` raises ArgumentError for a caption that is not valid UTF-8.

**Rust.**
- duel_load.rs:33-41 `boot_feat_check` (9 non-duel servers) bails on any NULL `feat_no`, and on nothing else.
- duel_load.rs:70-73 `load_master` (4 duel servers) bails on any NULL `feat_no` and maps a NULL condition to `""` (`cond.unwrap_or_default()`); a non-UTF-8 caption fails its `String` decode.
- bin/unlight-admin.rs:66-72 runs neither check before the scripts.

**Scenarios.**
1. Feat row with `feat_no` NULL and `condition` `"S:"` (or empty): Ruby boots all 13 servers; Rust now refuses to boot all 13 (before this diff only the 4 duel servers).
2. Feat row with `condition` NULL: every Ruby server and script dies at boot; every Rust server boots.
3. Non-UTF-8 caption: Ruby all die; Rust only the 4 duel servers.
4. Any of the Ruby-fatal cases: Ruby operator scripts die at `require 'unlight'`; Rust `unlight-admin` scripts run.

**Fix shape.** Have one check used by all 13 servers and `unlight-admin`: fail when `condition` is NULL, when `feat_no` is NULL and the condition matches a `__FEAT__`-bearing COND_CARD pattern, or when the caption is not UTF-8. Drop the unconditional NULL-`feat_no` bail.

### Not counted
- The Quest/Raid `leave(.., pushed)` parameter is now always `false` (dead), with no behaviour change.
- Log-text-only differences: `Player::refresh` returns `sqlx::Error::Protocol("Record not found")`, which displays with sqlx's prefix, and RaidChat/RaidData/RaidRank `e.to_string()` vs `{e:#}`.

## Coverage stats
- Diff: 28/28 hunks reviewed (100%).
- Prior items rechecked: 19/19. FIXED 8, CHANGED 1, STILL OPEN 10.
- Pushout verified for all 12 services with a pushout (Quest, Raid and Watch changed; Game, Match, Data, Lobby, Chat, GlobalChat, RaidChat, RaidData and RaidRank re-confirmed), including the nil-player ghost lockout.
- New: 0 high, 0 medium, 1 low (N22-1).
- Memory: nothing was read from or used out of the user's memory.
