# Round 56 A: multi-client, RNG-pinned and time-pinned differential runs (real Ruby vs Rust d89223e)

I followed the BRIEF rules:
- I did not read tests/, fixtures, tools/compare, tools/legacy, server-rs `*.md`, READMEs, commit messages or memory.
- I ignored Rust comments.
- `/home/user/Unlight` was not modified. I ran no git command that changes state; `git fetch` only updated FETCH_HEAD.

The baseline is pre-2.7 production Ruby, with these shims:
- `r53a/qbin/asblank.rb`, copied to `r56a/asblank.rb`;
- the faithful RubyInline replacement `r55a/stub/inline.rb`, copied to `r56a/stub`.

## Result in one paragraph

- **Runs:** 17 accepted multi-client runs (plus 9 harness-shakedown runs).
  - 11 services were exercised: Lobby, Data, Match, Game, Chat, Watch, GlobalChat, RaidData, Raid, RaidChat and Quest.
  - The runs had 2–9 clients online at once, and 720 steps in total.
  - About 9,430 decoded frames per side.
  - 74 distinct client commands, plus negotiation/login and the duel-bot commands.
- **New behaviour differences: 0.**
- **What did differ:** every frame or DB difference was traced to one of these causes, and each one was minimised and confirmed by a rerun:
  - wall-clock or timer phase (6 kinds);
  - an artefact of per-command reseeding (1 kind).
- **Every frame stream matched in a pinned run:** with Kernel#rand pinned on both sides, every client's full frame stream was identical, as was the full DB. This covered:
  - a 1vs1 room duel with live watcher and audience chat;
  - quick-match pairing plus a 3-card duel;
  - two-player co-op profound damage with raid chat and global help;
  - draws, combines, the login bonus, vortex detectors and quest finds;
  - profound expiry, sales, energy recovery, event windows and the day/year boundary under libfaketime.
- **Known items:**
  - H4 (149-entry login-bonus table) is **fixed** at d89223e. The table now has 148 entries, and seed 86 (where `rand(148)`≠`rand(149)` on the first draw) gave identical bonuses.
  - No other known item was hit.

## Setup

**Code under test.**
- `git fetch origin rust-backend` gives FETCH_HEAD = **d89223eee86de5d269f5d57c32f02f369e1ae6d3**, as expected.
- `git archive d89223e server-rs app/server` was extracted to `scratchpad/r56a/src`.
- Build: `cargo build --release --offline -p unlight-server` (target dir `r8target`), copied to `r56a/unlight-server`.
- `app/server/src` is identical to the checkout. Rust changed only these files since 89927e1: profound.rs, ranking.rs, rmarshal.rs, watch_duel.rs, duel_ctrl.rs, net.rs, raid.rs and time.rs.

**Ruby side.**
- One deployment tree, `r56a/rb`, a copy of r55a's template. The only change is `db_config.rb`, which points memcached to 11276.
- These entry files run unmodified, one process each: lobby.rb, data_lobby.rb, matching.rb, game.rb, chat.rb, watch.rb, global_chat.rb, raid_data.rb, raid.rb, raid_chat.rb and quest.rb.
- Command: `ruby -roptparse -r asblank.rb -I stub -I . -reventmachine -r x/pre.rb <entry> -p <port>`.
- Ruby services are started one after another. Starting them at the same time made a Ruby boot hit `SQLite3::BusyException`, a harness artefact.

**Rust side.**
- `unlight-server --service <svc> --db <copy> -p <port>`, with `UNLIGHT_MEMCACHE=localhost:11275`, `UNLIGHT_SV_IP=localhost`, and `UNLIGHT_CONSTDATA_ENCRYPTKEY`/`UNLIGHT_IMAGEFILE_HASHKEY` (the known R52C env).

**Ports and DB.**
- Ports: Ruby 23200+i, Rust 23250+i, with i = lobby 0, data 1, match 2, game 3, chat 4, global-chat 5, raid-data 6, raid 7, raid-chat 8, raid-rank 9, quest 10, watch 11.
- Each side has one DB copy shared by all its services:
  - `r55a/base0.db` for lobby, match and quest;
  - `r55a/base_raid.db` for raid, with profound 1 and inventories 1–3.
- In both copies the `channels` row is pointed at that side's match, chat, game and watch ports. That column is excluded from the diff.
- Per-scenario fixes are SQL applied identically to both copies:
  - login_at/last_recovery_at = now−60 s, as in r55;
  - `channels.watch_mode=1`, or `rule=4` for quick match;
  - extra 3-card decks for avatars 1 and 2;
  - extra weapon slot cards 5000/6000–6003 in avatar 5's binder;
  - time-scenario rows (login_at, sale_limit_at, energy, profounds with past/near close_at).

**Harness** (`r56a/x/`):
- `mh.py` runs one side. Each side runs in its own process, in parallel with the other.
- **Fixed client ordering.** Each step sends its commands in a fixed order, with 0.3 s gaps between commands, then waits until all clients of the side have been quiet for 0.4 s (max 5 s). This is the r55 C "ORDERED" mode.
- **Duel bots** (`scen.py` `Bot`/`play`) are reactive and deterministic given their input frames.
  - Each round flushes the queued commands in a fixed bot order, with gaps, then waits for quiescence. The wait is 0.5 s, or 3.5 s for raid, because the boss AI acts on a timer.
- `cmp.py` compares three things:
  - **Frames:** decrypted and decoded (zlib for compressed commands), per step and per client, and also as a **per-client stream** with timing removed. Only `sc_keep_alive` is filtered out, because it is timer-driven.
  - **DB:** a full dump of every table by rowid.
    - Datetimes count as equal within 15 s, or 60 s in faketime runs, only if the strings have the same length. A formatting difference would therefore still show.
    - For unpinned runs, datetimes are also compared relative to each side's own start.
  - **Connection state:** a final keep-alive probe per client.
- Per-side room ids and other ids are substituted with placeholders (ROOM_1, QROOM, …).

**RNG pinning.**
- Ruby: the harness preloader `x/pre.rb` wraps `EventMachine.start_server`. It prepends a module to the handler class that calls `srand(N)` and then `super` in every `*_r` receive wrapper built by `Protocol::Command#init_receive`. No app source is changed.
- Rust: `UNLIGHT_KERNEL_SRAND=N` reseeds the process generator at each received command (net.rs `dispatch` → `rule::rng::kernel_reseed`).
- Duels use the shared process generator on both sides, because `UNLIGHT_DUEL_SEED` is unset.
- **Stream equality proof:**
  - rl1, rl2 and rl86 gave identical results for: the login bonus (the first draw after reseed, checked by matching three seeds against `srand(s); LOGIN_BONUS_ITEM.sample` with k=0 prior draws), cs_draw_lot reward, kind and id, the 3-card "blank" list, random combine success (weapon 9003/9004 and random params), and the clamps present.
  - Every seeded duel then matched frame for frame: dice strings, shuffles, AI choices.

**Time pinning.**
- No in-product clock hook exists on Ruby. Rust has `UNLIGHT_CLOCK_FILE`, but it does not cover the `chrono::Utc::now()` uses in matching.rs, game.rs or session.rs.
- I therefore used **libfaketime 0.9.10 for both sides**, installed with apt:
  - `LD_PRELOAD=libfaketimeMT.so.1`;
  - `FAKETIME_TIMESTAMP_FILE` set to a per-side file;
  - `FAKETIME_NO_CACHE=1` and `DONT_FAKE_MONOTONIC=1`, so EM and tokio timers keep running;
  - `TZ=Asia/Tokyo`.
- After all services are up, the file is rewritten (toggling a trailing space). That resets every process to the pinned instant. Later "jumps" rewrite it again.
- Checks:
  - Ruby `Time.now` and Rust logs both showed the pinned clock (Rust log lines stamped 2027-01-01T00:02Z or 2017-07-26T03:50Z).
  - A jump moves all processes together.
  - Clocks advance in real time after a pin or jump, so slower Ruby steps drift by seconds. All tested boundaries had at least 60 s of margin.

**Teardown.**
- All r56a servers and memcached 11275/11276 were stopped.
- Sibling r56b processes (ports 23302/23312/23342) were left alone.
- Logs are capped (Ruby Logger 2×20 MB, per-service stdout cut to 2 MB).
- r56a uses 628 MB. 46 GB is free.

## Coverage table (scenario → what ran → result)

| run | services / clients | flows exercised | pinning | frames rb/rs | streams | DB |
|---|---|---|---|---|---|---|
| lf1 lobby_friends | lobby, data / 5 (p14, p16, p15 lobby; p14, p16 data) | apply, confirm and delete with the friend online (both connections live); re-apply when already linked (60); block, then apply to a blocking player (60); third party applies and deletes; data friend lists types 0–3 before and after each change, read from the other online player's long-lived connection; cs_friend_invite; cs_send_comeback_friend | – | 75/75 | 5/5 same | 0 |
| md4, md5 match_duel | match, game, chat, watch / 9 | chat channel in/out, channel, all and duel messages; room create, list, friend-check, exit, join of a deleted room; second room; third player creates a room; join → sc_match_join_ok to the host; non-owner deletes the room; Game cs_match_start; full 1vs1 duel to the reward game (cs_result_cancel); watcher joins mid-duel (`cs_watch_start`, `get_start`), drains the replay, `cs_watch_finish`; audience chat in, message, out; cs_match_finish; achievement check | seed 4242 | 2674/2673 (md5) | **9/9 same** (md5) | 0 |
| qm1 quickmatch | match, game / 5 | radder channel; quick-match with a 1-card deck (rule error); duplicate add (cancel + error); create_room in a radder channel; pairing by the 5 s radder tick, `rand(STAGE_GATE)` stage 11 on both; sc_quickmatch_join_ok + sc_match_join_ok; 3-card duel to the reward game; cancel; re-queue | seed 777 | 2510/2512 | **5/5 same** | 0 |
| rc2 raid_coop | raid-data, raid, raid-chat, global-chat / 9 | global help (arguments swapped in this run); raid comments; notices; p14 boss duel (turn 2) and p15 boss duel on the same profound; boss AI on a timer; update_boss_hp; inventory refresh from both servers; cs_check_profound_reward; vanish check | seed 99, unpinned clock | 318/310 | 8/9 (Harden, see T3) | 0 |
| rcf30, rcf45, rcf45b raid_coop | same / 9 | as rc2, plus correct global help (owner id + hash): help delivered to the other two online players; a second key with an unknown hash (Ruby FATAL `is_finished?` on nil in the timer, Rust ERROR, same frames afterwards); duplicate key | seed 99 + faketime 15:30 (Harden off) and 15:45 ×2 (Harden on) | 321/321, 313/312, 327/327 | **9/9**, 8/9 (T4), **9/9** | 0 |
| rl1, rl2, rl86 rng_lobby | lobby / 2 | login bonus (login_at in the past); cs_draw_lot kinds 0–4 (A) and 0 (B); α and β vortex detectors; combines: 2 random-success combines with 5000, 4 failing 6000-series; clamps appear and click | seed 1, 2, 86 | 57/57 ×3 | **2/2 same** ×3 | profound_hash only (T1) |
| lt_ny2 lobby_time | lobby, data / 6 | at 2027-01-01 09:02 JST: same-day login (no bonus); login_at on the previous UTC day (bonus); login_at 365 days ago (bonus); login_at NULL (both fail in do_login after login_cert; Ruby NoMethodError `<`, Rust "login_at is nil"); energy recovery 3→5 and 0→5; sale rest time on a sale/expired/no-sale avatar; shop list; purchase during sale; +40 min jump: sale expired, purchase fails (20), recovery; next-day jump; relogin → daily bonus, daily records, free-duel reset; data rank kinds 0 and 2 | seed 5 + faketime | 120/120 | **6/6 same** | 0 |
| lt_ev2 lobby_time | lobby, data / 6 | as lt_ny2 at 2017-07-26 12:50 JST, inside the 2017-07-12..26 04:00 UTC achievement event window: event achievements 1195/1205 added, then the +40 min jump past the window end and the next day (1205 dropped and re-added the same way on both sides) | seed 5 + faketime | 121/121 | **6/6 same** | 0 |
| rt1 raid_time | raid-data, raid, raid-chat / 5 | profound 1 closing in +5 min; profound 2 already past close_at (in loss time); profound 3 long expired; inventory refresh; vanish checks; get_profound by hash of a closed profound; comments; +7 min jump past close (boss start on an expired profound, reward check); +200 min past loss time; third player's raid-data login | seed 7 + faketime | 34/34 | **5/5 same** | 0 |
| nt1 notices | lobby, raid-data, data / 6 | p14 sends a profound to friends while friend p15 is online in Lobby, RaidData and Data: notice delivered to the friend's RaidData (`cs_request_notice`); lobby notice clear; get profound; config change; resend | seed 3 | 54/54 | 5/6 (energy seconds, T6) | 0 |
| qf1 quest_find | quest / 2 | quest map info; get_quest immediately (random quest id), with timer 1, and on a locked map (32); invalid map (31); early check_find; +3 h jump: check_find of own and other's inventory (`sc_quest_state_update`; Ruby and Rust both raise `comparison of Time with nil` on the immediate quest); energy recovery | seed 11 + faketime | 23/23 | **2/2 same** | 0 |
| da1 duel_abort | match, game, watch / 6 | room duel; watcher joins; Game connection of B closed mid-duel; opponent-logout handling on A; match_finish; B's match connection closed; B relogs in, creates a room, quick-match from a normal channel (25) | seed 31 | 143/143 | 4/6 (room id, T1) | channels.count (T5) |

Commands exercised (74):
- Lobby: friend_apply, friend_confirm, friend_delete, block_apply, request_friend_info (undefined), avatar_update_check, draw_lot, avatar_use_item, request_combine, clamps_appear_check, clamps_click, request_avater_info (undefined), request_sale_limit_info, request_shop_info, avatar_buy_item, achievement_clear_check, request_achievement_info, notice_clear, profound_notice_clear, new_profound_inventory_check.
- Data: request_friend_list, friend_invite, send_comeback_friend, request_rank_info.
- Match: create_room, room_join, room_exit, room_delete, room_friend_check, request_match_list_info, request_matching_info (undefined), add_quickmatch_list, quickmatch_cancel, match_finish, achievement_clear_check.
- Game: match_start, start_ok, set_direction, move_card_add, init_done, move_done, attack_card_add, attack_done, deffence_card_add, deffence_done, chara_change, result_cancel.
- Chat: channel_in, channel_out, message, message_channel, message_duel, audience_channel_in, message_audience, audience_channel_out.
- Watch: watch_start, watch_command_get_start, watch_finish.
- GlobalChat: add_help_list.
- RaidData: request_update_inventory, request_notice, check_vanish_profound, check_profound_reward, get_profound, request_profound_hash, change_profound_config, send_profound_friend.
- Raid: boss_duel_start, the duel commands, request_notice, request_update_inventory, check_vanish_profound, check_profound_reward.
- RaidChat: set_comment, request_comment, update_boss_hp.
- Quest: request_quest_map_info, get_quest, quest_check_find, avatar_update_check.
- All services: keep_alive.

## Differences observed and their disposition (none is a port difference)

**T1. Wall-clock MD5 ids**
- What: Match room ids `MD5((Time.now.to_i+rand(1024)).to_s)[0..10]` (match.rb:19; matching.rs:771-772 uses the same formula) and profound hashes `MD5(Time.now.to_s+"profound"+rand(1024).to_s)` (profound.rb:74).
- Why they differ: the two sides run in different wall-clock seconds.
- Handling: substituted per side for the room ids used later. The unsubstituted third-player rooms (md4/md5 `ROOM_C`, da1 `b room`) differ only in the id. rl* `profounds.profound_hash` differs only here.
- Pinned-RNG artefact: with per-command srand, `rand(1024)` is the same in every command. In md3, two rooms created in the same second got **the same id on Ruby**, and the second room replaced the first in `room_list`. Rust uses the same formula and the same map insert. Rooms created ≥1.2 s apart removed this (md4/md5). No difference.

**T2. Watch replay cut-off timing**
- md4: the watcher's stream equalled Ruby's for 329 frames. Rust had sent 3 more frames by the time `cs_watch_finish` arrived.
- Cause: the watch replay runs on a 1 s `all_duel_update` tick (watch.rb:52), so the cut-off point is timer phase.
- With a 4 s drain before finish (md5), the full 9-client stream was identical.
- Per-step chunking of the watcher frames differs in every run for the same reason; the streams are equal.

**T3. Harden passive (rc2)**
- What: Ruby sent `sc_entrant_on_passive_event 0,11` / `off_passive 11`; Rust did not.
- Cause: `check_harden_passive` is on when `Time.now.min` is in 10–19 or 40–49 (chara_card.rb:1180-1186). Ruby ran in minute 40 and Rust in minute 39.
- Under faketime: minute 30 (rcf30) gave all streams identical with Harden off, and minute 45 (rcf45b) gave all identical with Harden on.

**T4. Raid boss dice in one Harden-on run (rcf45)**
- What: the boss's battle-result dice at stream #85 were `1,3,1,0,1,0,2,4` (Ruby) vs `2,3,5,4,4,1,1,1` (Rust).
- Ruby varies between runs here. Ruby rc2 had produced `2,3,5,4,4,1,1,1`, the same as Rust rcf45, and Ruby's rcf45 value is the first 8 dice of the freshly reseeded stream.
- Cause: the boss acts from a timer. Where the reseeded stream stands when the timer fires depends on whether the player's batch of commands arrived in one read or two, before or after an EM tick.
- Rerun rcf45b with the same clock and seed: all 9 streams identical. Classified as timer/RNG-position artefact.

**T5. `channels.count` (da1: rb 2, rs 0)**
- `update_login_count` runs on a 60 s timer from process start (matching.rb:63; matching.rs:586-622).
- The Ruby match process (started 07:04:45) ticked at about 07:05:45, inside its run. The Rust process (started 07:04:43) would have ticked at 07:05:43, after its run had ended at 07:05:32.
- md1 showed the opposite case (rb 0, rs 3). All md/qm runs longer than 60 s on both sides matched.

**T6. Energy remaining seconds in unpinned runs**
- What: `sc_energy_info` remaining seconds differed by up to 5 (lf1 ±2, nt1 1733/1738).
- Cause: `get_next_recovery_time` against Time.now, with last_recovery_at set at DB prep. Ruby's slower start shifts its login by a few seconds.
- In faketime runs the values are equal: 1797, 55/56, 59/60 on both sides.

**H. Harness artefacts found and removed**
- Ruby boot `SQLite3::BusyException` when services start at the same time: start them sequentially.
- Bot not fed the duel-start frames (md1/md2): fixed.
- Raid bot idle limit shorter than the boss AI delay (rc1): quiet raised to 3.5 s.
- GlobalChat arguments swapped (`key` is the owner player id, `help` is the profound hash): fixed in rcf30 and later.
- `cs_achievement_clear_check` arity: Lobby takes a Boolean, Match takes none.

**Log-only (not new)**
- An undefined command (cs_request_friend_info, cs_request_avater_info, cs_request_matching_info) logs `WARN … is Undefined` via `ULServer#method_missing` in Ruby, and `ERROR [docommand:] fatal error undefined method` in Rust. Both send nothing and keep the connection.
- r55 A recorded the same pair for cs_select_game_session.

## Findings (BRIEF format)

No new findings.

In the multi-client, RNG-pinned and time-pinned flows above, Ruby (production-equivalent harness) and Rust d89223e gave identical results for:
- decoded frames: per-client streams;
- full DB dumps;
- connection state.

The only exceptions are the wall-clock, timer-phase and pinning artefacts T1–T6. Each was explained and confirmed by a rerun or a pinned run.

Known items touched:
- **H4 (login-bonus table, 149 vs 148):** fixed at d89223e. lobby.rs:31 is `[[i64;4];148]`. Seed 86, where the first draw differs between `rand(148)` and `rand(149)`, gave the same bonus `[3,0,1,1]` on both sides.
- **M12 (GlobalChat send index past list):** not triggered; the recipient list was stable.
- **H3/N54-3 (Match/Game double login):** not exercised. Relogin happened only after the old connection closed (da1), and it matched.
- **M9 (achievement new-list cache):** the event-window add, drop and re-add sequence across the window end and the day boundary was identical in lt_ev2. With memcached flushed per run, the M9 staleness did not surface.

## Limits

- **Weekly ranking rebuild** (`WeeklyDuelRanking::update_ranking`, `Date.today - wday`) runs from operator scripts, not from any server, so it was not run. Only the server read path (Data `cs_request_rank_info` kinds 0 and 2 at pinned dates) was compared.
- **Profound "near the second" boundaries:** clocks advance in real time after a pin, and Ruby is slower, so I tested time boundaries with at least 60 s margin, not at the exact second.
- **Timer-driven RNG** (raid boss AI, watch replay, radder pairing) can only be compared where command arrival and timer ticks interleave the same way. One raid run (T4) did not, and its rerun matched.
- **No kick command exists:** Match has no kick. "Kick" was covered as a non-owner `cs_room_delete` (ignored on both) and the opponent's Game disconnect (da1).
- **Not run:** 3vs3 chara-change frames (the quick-match duel ended by time limit without a death), Raid with more than one card dead, and the Watch abort mid-replay.

## Coverage stats

- **Scenarios:** 9 kinds, 17 accepted runs (26 with shakedowns).
- **Steps:** 720 (accepted runs).
- **Frames:** 9,434 Ruby / 9,429 Rust decoded.
- **Services:** 11 of 13 (Auth and RaidRank were not in scope here; r55 covered RaidRank).
- **Client commands:** 74 distinct, plus negotiation/login on every connection.
- **Concurrency:** 2–9 clients online per run.
- **Pinning:**
  - RNG pinned in 16 of 17 runs;
  - clock pinned (libfaketime, both sides) in 7 runs: rcf30, rcf45, rcf45b, lt_ny2, lt_ev2, rt1, qf1;
  - clocks used: 2027-01-01 09:02 JST (UTC day/year boundary), 2017-07-26 12:50 JST (event window end), 2026-12-09 15:20/15:30/15:45 JST, 2026-12-10 12:00 JST.
- **Findings:** 0 new (0 high, 0 medium, 0 low). 1 known item confirmed fixed (H4).

## Files

All files are under `scratchpad/r56a/`:
- `x/mh.py` (side driver), `x/scen.py` (scenarios and duel bot), `x/cmp.py` (frame/stream/DB compare), `x/pre.rb` (Ruby srand preloader), `x/run.sh`, `x/batch*.sh`, `x/proto.json` (all 12 services' command tables dumped from Ruby);
- `out/<run>/{rb,rs}/res.json` (all frames per step and client, errors), `out/<run>/rb/rb.db`, `out/<run>/rs/rs.db`, `out/<run>/cmp.txt`.
