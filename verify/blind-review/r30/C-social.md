# Round 30 / C: social features, end to end (rust-backend 63cad72)

Scope: friend search, friend apply/confirm/delete/block, friend lists and online status, invites (invite codes, invite presents), the notice system (write, read, reorder, clear, `sc_add_notice`), Chat channels, GlobalChat raid help, RaidChat comments/boss HP, other-avatar profile, favourite chara. Achievements, raid rewards and shop internals are excluded (round 27); they are only traced up to the point where the social flow hands off.

Method: for each client command I followed Ruby controller -> model -> DB/cache/packets and the Rust handler -> db module, side by side, and re-read both sides for every candidate. I also checked the earlier reports so that I don't report known items again. I ran Ruby 2.7.8 to confirm `Hash[*odd]`, `nil & 1`, and the `split` semantics.

## (A) Sites traced

| # | Ruby site | Rust site | Status |
|---|---|---|---|
| **Lobby** | | | |
| 1 | lobby_controller.rb:235 `cs_friend_apply` -> player.rb:455 `create_friend_link` -> friend_link.rb `get_link` x2, `create_link`, `check_already_exist?` | lobby.rs:609-631, social.rs:483 `create_friend_link`, :466 `link_num`, :456 `get_link_cache`, :396 `existing_links` | same. Own capacity = memoised `@player.current_avatar` (live `@avatar` only between `do_login` start and `login_bonus_set`'s refresh, or after `cs_create_avatar`; otherwise a snapshot taken at the first apply) = `friend_capacity_live` / `friend_apply_capacity` (lobby.rs:358/379/614/858). Other's capacity defaults to 10 for a missing player or avatar, and so does the nil-id path (insert, then raise on `sc_friend_apply_success(nil)`) |
| 2 | :249 `cs_block_apply` -> friend_link.rb `create_block_link` (+`delete_link`) | lobby.rs:633, social.rs:530 | same (blocked-by check, then `>= MAX_BLOCK_NUM`, delete links either way, insert BLOCK, cache deletes; `false[0]` NoMethodError without avatar; self-block allowed) |
| 3 | :263 `cs_friend_confirm` -> `change_link_type` -> `change_type` (save_changes only if changed) | lobby.rs:646, social.rs:504 | same (either side can confirm; no UPDATE when it is already FRIEND; result true when links exist) |
| 4 | :277 `cs_friend_delete` -> `delete_link` (destroy each) | lobby.rs:658, social.rs:525 | same |
| 5 | :352 `cs_achievement_clear_check` -> `get_notice` (cached `avatar_notice.body`) -> `sc_add_notice` | lobby.rs:930, live_avatar.rs:686/729 | same (association cache, `notice_seen` for a notice created through write_notice = cached nil) |
| 6 | :366 `cs_notice_clear` -> `Hash[*args.split]`, `get_other_type_message`, `clear_body`, SALE_START / INVITE_SUCC handling | lobby.rs:951 `check_pairs`, live_avatar.rs:785, :736 `type_message`, :753 `clear_body` | same (odd argument count raises first; `""` entries are type 0; save only on change; huge n emulated) |
| 7 | :417 `cs_new_profound_inventory_check` -> `get_profound_notice` -> `sc_add_notice` | lobby.rs:1169, live_avatar.rs:812 | same |
| 8 | :426 `cs_change_favorite_chara_id` -> avatar.rb:4908 `set_favorite_chara_id` -> event -> `sc_change_favorite_chara_id` | lobby.rs:968, live_avatar.rs:672 | same (save_changes only on change, event always, lobby script list reset; nil id saves NULL, then the pack raises) |
| 9 | :604 `cs_get_notice_selectable_item` (notice part) | live_avatar_money.rs:566 | same (nil notice raises, odd args raise, reorder then clear cnt) |
| 10 | :612 `cs_profound_notice_clear` | lobby.rs:981, live_avatar.rs:818 | same (nil n: refresh + split only) |
| 11 | :86 `cs_create_avatar` (invite part) -> `invite_friend(name,false)` -> avatar.rb `regist` -> `pl.invited?` -> player.rb:515 `invite_succeed` + own INVITED_SUCC / SELECTABLE(695) notices | lobby.rs:820-828, regist.rs:86 `invite`, :97 `invited`, :116 `invite_succeed`, :255-271 | same. Old F3 (inviter without an avatar) is fixed: Rust now inserts the orphan item rows and raises like Ruby. INVITE_MAX counter, notice text `name,k_n`, `invited=1`, INVITE_RECORD_IDS check with no events, self-invite gives the presents to the new avatar |
| 12 | :688 `update_friend_max_event_handler` | lobby.rs:273 | same |
| 13 | lobby `cs_request_friend_list` / `cs_request_friend_info` / `cs_request_avater_info` (no method) | lobby.rs:745/1121 | same (raise) |
| **Data** | | | |
| 14 | data_controller.rb:48 `cs_request_friend_list` -> player.rb:405 `get_friend_list_offset_str` -> `get_link_num` / `get_black_link_num` / `get_request_list_num` / `get_*_offset` / `status` / `other_id` / `login?` | data.rs:304, social.rs:77 | **DIFF #1** (NULL state). Otherwise same: counts first, then Sequel limit errors for count 0 (nothing sent), `LIMIT -1` for a nil count, unknown type sends empty lists with counts, missing player skipped, a player without an avatar gives 0 (old M7/F4 fixed), last avatar per player, nil status as "" |
| 15 | :25 `cs_request_other_avatar_info` -> `oa#{id}` cache 300 s -> `get_other_avatar_info_set` / `setted_parts_list_str` | data.rs:286, social.rs:232 | same (missing avatar raises without caching; expired parts still listed in both; nil level/point raise in pack) |
| 16 | :57 `cs_friend_invite` -> `InviteLog::invite(check=true)` | data.rs:325, social.rs:157 | same (player name exists or duplicate log -> nothing) |
| 17 | :65 `cs_send_comeback_friend` -> `ComebackLog::comeback` | data.rs:332, social.rs:180 | same |
| 18 | :73/:82 `cs_update_invited_users`, `cs_update_comeback_send_users` | – | dead (not in Data RECEIVE_COMMANDS) |
| 19 | :91 `cs_check_exist_player` (no login check) | data.rs:388 | same |
| 20 | :130 `cs_request_channel_list_info` -> channel.rb:141 (cache 120 s, `order(:order)`, Ruby-side server_type filter) | data.rs:343, social.rs:255 | same (tie order on equal `order`, see C) |
| 21 | :152 `cs_find_avatar` (LIKE prefix, `player_id > 0`, server_type, self filtered, always answers) | data.rs:396, model.rs:66 | same |
| 22 | :15 `cs_create_avatar_success` (refresh, `@avatar` without events) | data.rs:256 | same |
| 23 | :45 `cs_request_friends_info` | data.rs:284 | same (no-op) |
| **Chat** | | | |
| 24 | chat_controller.rb:18 `cs_message` (online_list each_value, insertion order) | chat.rs:293 | same |
| 25 | :26 `cs_message_room` (arity error) | chat.rs:306 | same |
| 26 | :34 `cs_message_channel` (channel 4 room hashes raise mid-loop) | chat.rs:310 | same |
| 27 | :44 `cs_message_duel` (target, self, channel 3) | chat.rs:342 | same |
| 28 | :58 `cs_message_audience` (log encoding raise, nil room raise) | chat.rs:372 | same |
| 29 | :68/:73 `cs_channel_in` / `cs_channel_out` -> `channel_in`, `channel_out`, `channel_all_out` | chat.rs:176, :101, :423-433 | same (`:int` is unpacked unsigned, so there are no negative ids; the welcome line is only for id < 3; player keys in channel 4 are never removed) |
| 30 | :79/:84 `audience_channel_in` / `audience_channel_out` | chat.rs:434-456, :83 | same |
| 31 | :88 `pushout`, :94 `do_login` (`avatars[0].name` raise), :104 `do_logout`, chatserver.rb `unbind`, ULServer `login`/`logout` | chat.rs:251-281, :459-470 | same |
| 32 | chatserver.rb `channel_in_player` / `channel_out_player` | – | dead |
| **GlobalChat** | | | |
| 33 | global_chat_controller.rb:20 `cs_add_help_list` / :51 `add_help_list` / cache helpers (10-day TTL) | global_chat.rs:268, :86-93 | same (no login needed; keys compared by raw bytes, and `rawstr::encode` is lossless) |
| 34 | :135 `sending_init` (shift on non-empty key list, member_limit/10 clamp, slice, concat with duplicates, `nil.size` raise keeps `@@sending_key_list` nil ~ empty) | global_chat.rs:281 | same |
| 35 | :88 `sending_help_list` (prf nil raise, finished/vanished, owner, `current_avatar.name` = player name without avatar, per-recipient `is_blocked`, skip owner, cnt, index+1 raise) | global_chat.rs:357 | same |
| 36 | :28 `pushout`, :35 `do_login`, :41 `do_logout` (hash position kept on re-set) | global_chat.rs:519-541, :454-468 | same |
| 37 | :210 `auto_create_prf`, :229 `auto_prf_send_help` (flag false) | global_chat.rs:207/239 | same (off) |
| 38 | :62 `get_now_help`, :46 `sending_help` | Control::SendHelp | same / dead (`get_now_help` has no caller) |
| **RaidChat** | | | |
| 39 | raid_chat_controller.rb:10 `cs_set_comment` -> profound_comment.rb `set_comment` (append to the cache only when it exists) -> `get_comment` | raid_chat.rs:213, profound.rs:1989/2020 | same |
| 40 | :24 `cs_request_comment` | raid_chat.rs:224 | same (nil last_id raises only with a non-empty list) |
| 41 | :35 `cs_update_boss_hp` | raid_chat.rs:45 | same (REPAIR and DAMAGE message fields, nil prf raise before send) |
| 42 | :65 `pushout` (`player.logout(true)`), :70 `do_login`, :76 `do_logout` | raid_chat.rs:177-200, :245 | same |
| **Raid / RaidData / Match / Auth notice and friend sites** | | | |
| 43 | raid_data_controller.rb:29 `cs_request_notice`; raid_controller.rb:116 `cs_request_notice` | raid_data.rs:164, raid.rs:1086 | same |
| 44 | raid_data_controller.rb:202 `cs_send_profound_friend` -> avatar.rb:2069 `send_profound_friends` (`get_friend_prf:` key) | live_avatar_profound.rs:357 | same |
| 45 | raid_data_controller.rb:210 `cs_profound_notice_clear` | raid_data.rs | same |
| 46 | match_controller.rb:843 `cs_achievement_clear_check` (`sc_add_notice` undefined in Match) | matching.rs:1836 | same (raise only with a non-empty notice) |
| 47 | match_controller.rb:852 `cs_room_friend_check` -> `friend?` | matching.rs:1685, social.rs:551 | **DIFF #2** (NULL player_id only) |
| 48 | avatar.rb:2088 `get_friend_avatar_ids` | profound.rs:779 | same |
| 49 | authserver.rb:151 `cs_update_invited_user` -> `check_already_invited?` + `update_invited_users` | auth.rs:352 | same in state and packets (see C for log-only) |
| **Models** | | | |
| 50 | player.rb:349 `current_avatar` (memo, `Avatar.new` fallback) | modelled per caller (lobby.rs flags, `map_or(0)`, `player_name` fallback, regist.rs orphan path) | same |
| 51 | player.rb:365 `get_friend_list_str` | – | dead (no caller) |
| 52 | player.rb:490/495 `invite_friend`, `send_comeback_friend`; :511 `invited?` | regist.rs:86/97, social.rs:157/180 | same |
| 53 | player.rb:556/567 `comebacked?`, `comeback_succeed`; :171-212 login comeback/random sale | player.rs | same (COMEBACK_EVENT, RANDOM_SALE_FLAG false) |
| 54 | player.rb:595 `friend?`, :611 `confirmed_friend_num` | social.rs:551, achievement.rs:2122 | same |
| 55 | player.rb:607 `friend_num`, :634 `update_comebacked_users` | – | dead |
| 56 | player.rb:293 `login?` | player.rs `Rb` (elsewhere); social.rs:139 | DIFF #1 |
| 57 | friend_link.rb: `get_link` (no cache because of the `unless` parse), `get_black_list`, `is_blocked`, the six `*_offset`/`*_num`, `create_link`, `create_block_link`, `change_link_type`, `delete_link`, `change_type`, `check_already_exist?`, `status`, `other_id` | social.rs, live_avatar_profound.rs:244, global_chat.rs:430 | same (F14 status refresh race still open, see C) |
| 58 | friend_link.rb `get_all_link`, `get_request_list`, `cache_delete`, `cache_update`, `==` | – | dead, or memory-only (`cache_delete` writes to a Ruby Array) |
| 59 | invite_log.rb `invite`, `check_invited?`, `check_already_invited?`, `check_already_exist?`; `invite_after_update` | social.rs:157, regist.rs:86/97 / – | same / dead |
| 60 | comeback_log.rb `comeback`, `check_already_exist?`; `check_comebacked?`, `check_already_comebacked?` | social.rs:180 / – | same / dead |
| 61 | avatar_notice.rb `clear_body`, `write_notice`, `get_type_message`, `get_other_type_message`; `get_massage_notice` | live_avatar.rs:736/753, achievement.rs:2154 / – | same / dead |
| 62 | avatar.rb:4677 `get_notice`, :4685 `clear_notice`, :4713 `get_notice_selectable_item`, :4737 `write_notice` (refresh first), :4742 `get_profound_notice`, :4750 `profound_notice_clear` | live_avatar.rs:729/785/812/818, live_avatar_money.rs:566, live_avatar_profound.rs:117, achievement.rs:2154 | same |
| 63 | avatar.rb:3855 `get_other_avatar_info_set`, :904 `setted_parts_list_str` | social.rs:232 | same |
| 64 | avatar.rb:4908 `set_favorite_chara_id`, :5393 `change_favorite_chara_id` event | live_avatar.rs:672, lobby.rs:265 | same |
| 65 | avatar.rb:250-275 regist invited presents; :284 `rookie_present` notice | regist.rs:255-271, :277 | same |
| 66 | channel.rb:82 `all_order`, :141 `get_channel_list_info` | social.rs:255 | same |

Counted at method level, this covers 158 Ruby defs or call sites: 139 ported and traced, 19 dead or flag-off (listed above). Every reachable client command in this flow was traced to its DB writes, cache keys and packets.

## (B) Findings

None of the findings can be triggered from a client. Both need a NULL in a column that no client path can make NULL, so both are low severity.

### 1. (low, UNREACHABLE in shipped data) Friend list online status for a friend whose `players.state` is NULL
- Ruby player.rb:293 `def login?; self.state & Unlight::ST_LOGIN != 0; end`. Called from player.rb:439 `st_set[-1] = FR_ST_LOGIN if (st_set.last == FR_ST_FRIEND) && pl.login?`. With `state` nil this evaluates `nil & 1` -> `false`, and `false != 0` -> `true` (confirmed with Ruby 2.7.8). The friend is therefore shown as logged in (status 6).
- Rust social.rs:139-141:
  ```rust
  if st == Some(FR_ST_FRIEND) && state.unwrap_or(0) & ST_LOGIN != 0 {
      st = Some(FR_ST_LOGIN);
  }
  ```
  NULL becomes 0, so the status stays 2 (FR_ST_FRIEND).
- Rust already models this Ruby quirk in `db/player.rs` (`Rb::Nil`: "the `login?` checks are then true for nil, true and false alike"). This site does not use it, so it is also an inconsistency inside Rust.
- Trigger: `cs_request_friend_list(1, 0, n)` on the Data server when a confirmed friend's player row has `state = NULL`. Ruby sends status 6 for that friend and Rust sends 2. `players.state` has `:default => 0`, and no Ruby or Rust write path stores NULL, so only hand-edited or imported data reaches this.
- Confidence: CONFIRMED as a code difference. UNREACHABLE with data written by the servers.

### 2. (low, UNREACHABLE) `cs_room_friend_check` against an avatar whose `player_id` is NULL
- Ruby match_controller.rb:853 `@player.friend?(Avatar[host_avatar_id].player_id)` passes `nil`. player.rb:598 `f.other_id(self.id) == f_id` is then true for a FRIEND link whose other side is NULL.
- Rust matching.rs:1694 `crate::db::social::is_friend(&pool, me, p.unwrap_or(0), stp)` compares `other_id == Some(0)` (social.rs:567), so it is never true for a NULL side.
- A FRIEND link with a NULL related id can be created from a client: a truncated `cs_friend_apply` inserts the link and then raises in both implementations, and a truncated `cs_friend_confirm` turns it into FRIEND. The trigger also needs an avatar row with `player_id` NULL, and no client or server path creates one. Ruby would answer `host_is_friend = true` and Rust would answer false.
- Confidence: CONFIRMED as a code difference. UNREACHABLE without hand-made data.

No high or medium findings in this flow.

## (C) Residual gaps and notes (not counted)
- F14 (05-items-misc), still open: Ruby `FriendLink#status` refreshes each link and returns 0 if it was deleted between the list query and the status call. Rust uses the row it already read. This only happens in a race.
- `Channel.all_order` is `ORDER BY order` only, while Rust adds `, id`. When two channels share the same `order` value, Ruby's tie order is whatever the SQLite sorter yields (in practice rowid order on a full scan). Not proven to differ.
- Auth `cs_update_invited_user`: Ruby runs `InviteLog::check_already_invited?(@player.name)` and `Player.filter(:name => u)` per user. With a stored player name that is invalid UTF-8, the sqlite3 literal `gsub` raises (exception and log only). Rust only logs. No state or packet difference: Ruby never inserts, because `Player[:name=>self.name]` always exists.
- The Lobby own-capacity emulation (`friend_capacity_live`, `friend_memo_live`, `friend_apply_capacity`) depends on Sequel `refresh` clearing `@associations` and leaving `@current_avatar` alone. I re-derived this for login, re-negotiation, double login (self pushout closes the connection) and avatar creation, and found no divergent sequence.
- Log-only (not counted): `invite_succeed` logs `<UID:?>` where Ruby logs the new player's id (regist.rs:179); Ruby's `cs_profound_notice_clear` uses the "RaidDataServer" tag (already reproduced).
- Earlier social findings re-checked as fixed: M7/F4 (friend without an avatar -> 0), 03-F3 (inviter without an avatar), M12 (GlobalChat slice past the end now raises), state F4 (GlobalChat sending-key `nil + 1`).

## Coverage stats
- Sites traced: 66 rows, covering 158 Ruby defs or call sites.
- Reviewed: 158 (100%). Ported and reachable: 139. Dead or flag-off: 19 (get_friend_list_str, friend_num, update_comebacked_users, get_all_link, get_request_list, cache_update, FriendLink#==, invite_after_update, check_comebacked?, check_already_comebacked?, get_massage_notice, cs_update_invited_users, cs_update_comeback_send_users, channel_in_player, channel_out_player, get_now_help, auto_create_prf, auto_prf_send_help, comeback_succeed).
- Findings: 0 high, 0 medium, 2 low (both unreachable with data written by the servers).
