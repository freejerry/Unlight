# Blind review 02: the small services (Chat, GlobalChat, RaidChat, RaidRank, RaidData, Data)

Ruby: `app/server/src/{chat,global_chat,raid_chat,raid_rank,raid_data,data_lobby}.rb` (process entry + timers),
`protocol/{chatserver,globalchatserver,dataserver,raidchatserver,raidrankserver,raiddataserver}.rb`,
`controller/{chat,global_chat,raid_chat,raid_rank,raid_data,data}_controller.rb`, plus the generated command
tables (`protocol/command/*command.rb`), the shared `ULServer` glue they rely on, and the small model helpers they call
that are not avatar/profound/achievement (Channel, FriendLink, InviteLog, ComebackLog, ProfoundComment, CharaCardStory/Dialogue
`data_version`, Player#get_friend_list_offset_str, Player#current_avatar, the ranking models used by DataController).

Rust: `server-rs/crates/unlight-server/src/services/{chat,global_chat,raid_chat,raid_rank,raid_data,data}.rs`, `session.rs`,
`net.rs` (only where it shapes these services' call sequence), `db/social.rs` (friend list, invite, comeback, other-avatar info,
channel list, TtlCache), `db/ranking.rs`, `db/model.rs` (data_version, story), `db/profound.rs` (comment helpers, get_now_damage),
`db/cache.rs`.

Constants checked for the shipped locale (`locale_constants.rb_sb`): `PRF_AUTO_CREATE_EVENT_FLAG=false`, `DB_CONNECT_CHECK=false`,
`ONE_DAY_SALE_FLAG=false`, `RAID_HELP_SEND_TIME=10`, CHAT_START_DLG_1..4, REGIST_PARTS/REGIST_CARDS, `CHARA_VOTE_RANKING_HIDE_TIME=2014-04-28`,
`RANK_CACHE_TTL`, `RANK_ARROW_TTL`, `RANKING_COUNT_NUM=1000`, `MODEL_CACHE_INT`, `TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG=true`. All match the Rust values.

## Scope and coverage table

Status legend: same / DIFF (see finding #) / dead (unreachable in Ruby) / n-a (no Rust counterpart needed).

### Process entry files and timers

| Ruby | Rust | Status |
|---|---|---|
| chat.rb: 60 s `check_connection` timer | chat.rs:138 `spawn_timers` | same (log `[keep alive go]` lines missing: #16) |
| chat.rb / all others: 7 h `check_db_connection` | none | dead (`DB_CONNECT_CHECK=false`) |
| global_chat.rb: `RAID_HELP_SEND_TIME` timer -> `sending_help_list` | global_chat.rs:140 | same timing; body DIFF #1 #2 #7 |
| global_chat.rb: 60 s `check_connection` | global_chat.rs:152 | same |
| global_chat.rb: `auto_create_prf` / `auto_prf_send_help` timers | global_chat.rs:112-139 | dead (flag false); see #18 |
| raid_chat.rb / raid_rank.rb / raid_data.rb / data_lobby.rb: 60 s `check_connection` | each `spawn_timers` | same |

### protocol/*server.rb

| Ruby def | Rust | Status |
|---|---|---|
| chatserver.rb:18 `self.setup` (10 channel hashes) | chat.rs:133 `new` (CHANNEL_NUM=10) | same |
| chatserver.rb:38 `self.channel_in_player` | none | dead (no caller) |
| chatserver.rb:43 `self.channel_out_player` | none | dead (no caller) |
| chatserver.rb:47 `online_list` / :51 `channel_list` | chat.rs `Lists` | same |
| chatserver.rb:57 `unbind` | chat.rs:431 | same (unbind log never prints in Ruby either) |
| globalchatserver.rb:18 `self.setup` (+`GlobalChatController::init`) | global_chat.rs:108 | same |
| globalchatserver.rb:26 `online_list` | OnlineList | same |
| globalchatserver.rb:30 `self::sending_help_list` | global_chat.rs:310 | DIFF #1 #2 #7 |
| globalchatserver.rb:35 `unbind` | global_chat.rs:491 | log-only DIFF #16 |
| dataserver.rb:17 `setup`, :24 `unbind`, :36 `online_list` | data.rs:57, :401 | same |
| raidchatserver.rb / raidrankserver.rb / raiddataserver.rb `setup`, `online_list`, `unbind` | raid_chat.rs:222, raid_rank.rs:217, raid_data.rs:381 | same (log-only #16) |

### controller/chat_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :18 `cs_message` | chat.rs:274 | same |
| :26 `cs_message_room` (ArgumentError: called with 2 args) | chat.rs:287 bail | same |
| :34 `cs_message_channel` | chat.rs:291 | same (Hash member raises NoMethodError, mirrored) |
| :44 `cs_message_duel` | chat.rs:318 | same |
| :58 `cs_message_audience` | chat.rs:348 | same except #8 (room existence after nil insert) |
| :68 `cs_channel_in` | chat.rs:372 | -> channel_in |
| :73 `cs_channel_out` | chat.rs:373 | same |
| :79 `cs_audience_channel_in` / :127 `audience_channel_in` | chat.rs:378 | DIFF #8 |
| :84 `cs_audience_channel_out` / :138 `audience_channel_out` | chat.rs:82, :396 | same |
| :88 `pushout` | chat.rs:241-253 | same (async, #19) |
| :94 `do_login` | chat.rs:257-261 | DIFF #13 (edge) |
| :104 `do_logout` | chat.rs:204 `drop_player` | same |
| :109 `channel_in` | chat.rs:176 | DIFF #8 |
| :118 `channel_out` | chat.rs:100 (inlined) | same |
| :149 `channel_all_out` (skips player keys of channel 4) | chat.rs:100 | same |

### controller/global_chat_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :20 `cs_add_help_list` | global_chat.rs:454 | DIFF #9 (lossy), log text #16 |
| :28 `pushout` | global_chat.rs:426-438 | same |
| :35 `do_login` | global_chat.rs:377 | DIFF #7 (server_type snapshot) |
| :41 `do_logout` | global_chat.rs:387 | same |
| :46 `sending_help` | Control::SendHelp global_chat.rs:475 | same |
| :51 `add_help_list` | global_chat.rs:245 | same (memcached -> in-memory #10) |
| :62 `get_now_help` | none | dead (no caller) |
| :72 `self::init` | HelpState default | same |
| :80 `recipient_list`, :83 `help_key_list` | none | dead (no caller) |
| :88 `self::sending_help_list` | global_chat.rs:310 | DIFF #2, #7, #12 |
| :135 `self::sending_init` | global_chat.rs:257 | DIFF #1, #12 |
| :185/:197 `get_help_cache`, :189/:201 `set_help_cache`, :193/:205 `delete_help_cache` | HelpState.cache | DIFF #10 (memcached vs process memory) |
| :210 `self::auto_create_prf` | global_chat.rs:179 | dead (flag false); #18 |
| :229 `self::auto_prf_send_help` | global_chat.rs:212 | dead (flag false); #18 |

### controller/raid_chat_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :10 `cs_set_comment` | raid_chat.rs:174 | DIFF #9 (comment bytes) |
| :24 `cs_request_comment` | raid_chat.rs:182, :102 | same |
| :35 `cs_update_boss_hp` | raid_chat.rs:45 `update_boss_hp` | same (state_update is always false in Ruby too: every log row has name_view=true); NULL edges #12 |
| :65 `pushout` | raid_chat.rs:146 | DIFF #6 (edge) |
| :70 `do_login` | raid_chat.rs:159 | same |
| :76 `do_logout` | raid_chat.rs:214 | same |

### controller/raid_rank_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :9 `cs_request_ranking_list` | raid_rank.rs:79 | same (NULL profound_id #12) |
| :19 `cs_request_rank_info` (Avatar#get_profound_rank) | raid_rank.rs:161 | same (NULL profound_id #12) |
| :26 `cs_get_profound_result_ranking` | raid_rank.rs:175 | same at controller level |
| :44 `pushout` | raid_rank.rs:127 | DIFF #6 (edge) |
| :49 `do_login` | raid_rank.rs:65 | same |
| :56 `do_logout` | raid_rank.rs:209 | same |

### controller/raid_data_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :14 `cs_avatar_use_item` | raid_data.rs:141 | same |
| :29 `cs_request_notice` | raid_data.rs:156 | same |
| :39 `cs_request_update_inventory` | raid_data.rs:164 | same (lossy text #9 only for invalid UTF-8) |
| :50 `cs_give_up_profound` | raid_data.rs:171 | same (`send_prf_info(inv)` default r=true matched) |
| :65 `cs_check_vanish_profound` | raid_data.rs:182 | same |
| :76 `cs_check_profound_reward` | raid_data.rs:187 | same |
| :89 `cs_update_current_deck_index` | raid_data.rs:196 | same |
| :97 `cs_update_boss_hp` | raid_data.rs:324 | same (shared fn) |
| :128 `cs_get_profound` | raid_data.rs:200 | same (log only when @avatar nil: #16) |
| :145 `cs_request_ranking_list` | raid_data.rs:318 | same |
| :154 `cs_request_rank_info` | raid_data.rs:249 | same (NULL #12) |
| :160 `cs_request_profound_hash` | raid_data.rs:214 | same; NULL edges #12 |
| :192 `cs_change_profound_config` (no @avatar check) | raid_data.rs:333 | same |
| :202 `cs_send_profound_friend` | raid_data.rs:243 | same |
| :210 `cs_profound_notice_clear` | raid_data.rs:248 | same |
| :220 `regist_avatar_event` + 8 handlers (:235-:273) | raid_data.rs:65 `flush` | same set of events, same field order |
| :275 `pushout` | raid_data.rs:293 | DIFF #6 (edge) |
| :280 `do_login` | raid_data.rs:113 | same |
| :289 `do_logout` | raid_data.rs:370 | same |

### controller/data_controller.rb

| Ruby def | Rust | Status |
|---|---|---|
| :15 `cs_create_avatar_success` | data.rs:219 | same |
| :25 `cs_request_other_avatar_info` | data.rs:244, social.rs:213 | same (cache scope #10, NULL #12) |
| :38 `cs_request_story_info` | data.rs:228 | same values; caching/time zone #10 #17 |
| :45 `cs_request_friends_info` | data.rs:243 | same (no-op) |
| :48 `cs_request_friend_list` (Player#get_friend_list_offset_str) | data.rs:262, social.rs:77 | DIFF #4, #5 |
| :57 `cs_friend_invite` (InviteLog::invite) | data.rs:284, social.rs:156 | same |
| :65 `cs_send_comeback_friend` (ComebackLog::comeback) | data.rs:291, social.rs:178 | same |
| :73 `cs_update_invited_users`, :82 `cs_update_comeback_send_users` | none | dead (not in Data RECEIVE_COMMANDS) |
| :91 `cs_check_exist_player` | data.rs:345 | same |
| :98 `cs_request_rank_info` (Avatar#get_rank) | data.rs:313, ranking.rs:339 | DIFF #3 |
| :103 `cs_request_ranking_list` | data.rs:327, ranking.rs:422 | same; negative offset #11 |
| :130 `cs_request_channel_list_info` (Channel.get_channel_list_info) | data.rs:298, social.rs:239 | same (cache scope #10) |
| :135 `cs_get_profound` | data.rs:366 | same |
| :152 `cs_find_avatar` | data.rs:353, model.rs:47 | same on SQLite (#21) |
| :170 `regist_avatar_event` + 4 handlers | data.rs:125 | same |
| :203 `pushout` | data.rs:192-202, :383 | same |
| :209 `do_login` | data.rs:85 | same at controller level (call order matches) |
| :246 `do_logout` | data.rs:160 | same |

## Findings

### 1. GlobalChat `sending_init`: Ruby raises (and stalls the help queue) when `@@sending_idx` is past the end of the recipient list; Rust wraps around and sends
- Severity: medium. Confidence: CONFIRMED.
- Ruby global_chat_controller.rb:172-174
  ```ruby
  @@sending_key_list = send_list_candidate.slice(@@sending_idx,@@sending_set_cnt)
  if @@sending_key_list.size < @@sending_set_cnt
  ```
  `Array#slice(start, len)` returns `nil` when `start > size`, so `nil.size` raises NoMethodError. The timer's rescue logs it. `@@sending_key_list` is now `nil`, so the next tick does not pop the help (`@@sending_key_list&&...` is false) and runs the same slice again. Nothing is sent until the online count rises above `@@sending_idx` again, or falls below `@@sending_set_cnt`.
- Rust global_chat.rs:285-297
  ```rust
  if from > candidates.len() { Vec::new() } else { ... }
  ...
  if st.sending_keys.len() < cnt { st.sending_idx = 0; let more = slice(0); st.sending_keys.extend(more); }
  ```
  Rust gets an empty list, resets the index to 0 and sends to the first `cnt` recipients.
- Trigger: 100 or more GlobalChat users are online, so the `else` branch runs and `@@sending_idx` can be non-zero (100, 200, ...). Between two 10 s ticks enough users log out that the recipient count drops below `@@sending_idx` while staying at or above `sending_set_cnt` (at least 100). For example the index is 200 and the online count drops from 250 to 150. Ruby sends no raid help at all while that lasts. Rust keeps sending.

### 2. GlobalChat `sending_help_list`: an owner with no avatar. Ruby sends the help under the player's login name; Rust aborts the tick
- Severity: low/medium. Confidence: CONFIRMED.
- Ruby global_chat_controller.rb:107 `name = owner.current_avatar.name.force_encoding("UTF-8")`. Player#current_avatar (player.rb:350-361) returns `Avatar.new(:name => self.name, :player_id => self.id)` when the player has no avatar, so `name` is the player's account name. The help is then sent and `@@sending_idx` advances.
- Rust global_chat.rs:330-335
  ```rust
  let Some((name,)) = name else { anyhow::bail!("owner {owner_id} has no avatar") };
  ```
  Rust sends nothing and leaves `sending_idx` unchanged. The help is still popped on the next tick, so it is simply never broadcast.
- Trigger: `cs_add_help_list` is sent with a key (a player id string chosen by the client) of an existing player who has no avatar. Ruby broadcasts `sc_send_help(key, <player name>, help)` to the same server_type. Rust broadcasts nothing.
- Related NULL case: an avatar with a NULL name raises NoMethodError in Ruby. Rust uses `unwrap_or_default()` (global_chat.rs:336) and sends "" (#12).

### 3. Data `cs_request_rank_info`: Ruby uses the point cached on `@avatar` at login; Rust reads the current DB value
- Severity: medium (wrong packet content in normal play). Confidence: CONFIRMED.
- Ruby data_controller.rb:99 `d = @avatar.get_rank(kind, server_type) if @avatar`. Avatar#get_rank (avatar.rb:4600-4617) passes `self.point` (TD) or `self.quest_point` (TQ) to `TotalXRanking.get_ranking`. That point decides the estimated rank and is returned as `:point`. `@avatar` is the object loaded in `do_login` (`@player.avatars[0]`, or in `cs_create_avatar_success`). No DataController path refreshes it: `get_avatar_info_set` only calls `save_changes`, and `send_prf_info(ret,false)` does not refresh. So Ruby answers with the duel or quest point the avatar had when it logged in to the Data server.
- Rust data.rs:315-321
  ```rust
  sqlx::query_as("SELECT point, quest_point FROM avatars WHERE id = ?") ...
  let d = ranking::rank_of(&self.pool, kind as i64, server_type as i64, a.id, point, qp).await?;
  ```
- Trigger: a player logs in, wins or loses duels (Game/Lobby servers update `avatars.point`), then opens the ranking screen, which sends `cs_request_rank_info(RANK_TYPE_TD, st)` on the same Data connection. Ruby: `sc_update_rank(1, rank(login-time point), login-time point)`. Rust: the rank and point come from the current point. They also differ when the avatar has left or entered the last-ranking/estimation band.

### 4. Data friend list: a friend player with no avatar. Ruby sends avatar id 0; Rust sends no `sc_friend_list` at all
- Severity: medium/low. Confidence: CONFIRMED.
- Ruby player.rb:438-447
  ```ruby
  av = (ava_cache[f.other_id(self.id)]) ? ava_cache[f.other_id(self.id)] : pl.current_avatar
  ...
  if av.id then av_set << av.id else av_set << 0 end
  ```
  `pl.current_avatar` is `Avatar.new(...)` (id nil) for a player without avatars, so Ruby lists that entry with avatar id 0 and still sends the packet.
- Rust social.rs:126-134
  ```rust
  let Some((av_id,)) = av else {
      tracing::error!("friend_list: player {other} has no avatar (NoMethodError in the original)");
      return Ok(None);
  };
  ```
  `data.rs:267` then sends nothing.
- Trigger: a friend, request or block link to a player who has no avatar row (for example the avatar was deleted, or the account registered and never finished avatar creation). Ruby shows the entry with avatar id 0. Rust gives the client no answer to `cs_request_friend_list`.

### 5. Data friend list with `count == 0`: Sequel raises; Rust answers
- Severity: low. Confidence: LIKELY (Sequel ~>4.0 `Dataset#limit` raises `Error, 'Limits must be greater than or equal to 1'`).
- Ruby friend_link.rb:84-102 `....order(Sequel.asc(:id)).limit(count,offset).all` for type FRIEND, CONFIRM or BLOCK. The exception leaves `get_friend_list_offset_str`, so no packet is sent.
- Rust social.rs:104-115 binds `LIMIT ? OFFSET ?` with 0 and returns an empty list, so `sc_friend_list("", "", "", "", type, offset, fl, bl, rq)` is sent.
- Trigger: the client sends `cs_request_friend_list(type=1, offset, count=0)`.

### 6. RaidChat/RaidRank/RaidData pushout: Ruby logs out the old connection's `@player` object; Rust logs out the new connection's
- Severity: low (needs an abnormal client). Confidence: CONFIRMED.
- Ruby raid_chat_controller.rb:66, raid_rank_controller.rb:127, raid_data_controller.rb:276: `online_list[@player.id].player.logout(true)`.
- Rust raid_chat.rs:146, raid_rank.rs:127, raid_data.rs:293: `conn.session.player.as_mut().unwrap().logout(pool, true)`.
- These are equivalent when the old connection's `@player` is the same player, because Player#logout refreshes first. They differ when the old connection re-sent `negotiation` after logging in:
  - With a uid that does not exist, the old connection's `@player` is `nil` (ULServer#negotiation sets `@player = Player[id]`) and it is closed, but its `unbind` skips `logout`, so `online_list[P1]` stays. Every later login of P1 on that server then raises `nil.logout` inside `pushout`, before `regist_connection`/`login_cert`. Ruby can no longer log P1 in on that Raid server until restart. Rust logs in normally.
  - With the uid of an existing player P2 who is not logged in, Ruby calls `P2.logout(true)`, which does nothing because P2 is not logged in. Rust calls `P1.logout(true)`, which writes `logout_at`, `total_time` and `login_at` for P1.

### 7. GlobalChat recipients: Ruby reads `recipient.player` live at send time; Rust stores id and server_type at login
- Severity: low (abnormal client). Confidence: CONFIRMED.
- Ruby global_chat_controller.rb:115-118 calls `recipient.player.server_type`, `recipient.player.id` and `FriendLink::is_blocked(key.to_i, recipient.player.id, ...)` on the connection object stored in `@@recipient_list`.
- Rust global_chat.rs:55-59 and :377-385 store `Recipient { player_id, server_type }` at `do_login`.
- Trigger: a logged-in GlobalChat connection re-sends `negotiation` with a uid that does not exist. Its `@player` becomes `nil` and the connection closes, but `unbind` skips `logout`, so the entry stays in `@@recipient_list`. Every tick whose `@@sending_key_list` contains that key then raises NoMethodError partway through the send loop, after part of the slice was sent and before `@@sending_idx` advances. This lasts until that player logs in again. Rust sends to the stale entry (its channel is dead, which is harmless) and carries on. With an existing but not-logged-in uid, Ruby uses the other player's server_type and id for the filters.

### 8. Chat: Ruby inserts `nil` members when `online_list[@player.id]` is missing; Rust inserts nothing
- Severity: low. Confidence: CONFIRMED (reachable only from a connection that negotiated but did not log in, or re-negotiated).
- Ruby chat_controller.rb:112 `channel_list[id][@player.id] = online_list[@player.id] if @player` and :133 `channel_list[CHAT_CHANNEL_WATCH][room_id][@player.id] = online_list[@player.id] if @player`. If the player is not in the online list, a `pid => nil` entry is still created.
- Rust chat.rs:182-187 and :390-392 skip the insert when the peer is not in `lists.online`.
- Observable effects:
  - (a) The welcome line built in channel_in counts `channel_list[id].size`. Ruby counts the nil entry, and keeps counting it in other players' welcome lines until it is removed, so the "参加人数" figure differs.
  - (b) An audience room that holds only such a nil entry is never emptied in Ruby. In Rust the room is an empty Vec, so another member's `audience_channel_out` removes it, and the next `cs_message_audience` from the first connection raises NoMethodError on `each_value` (log only).

### 9. Raw client bytes converted with `from_utf8_lossy` where Ruby keeps the bytes
- Severity: low. Confidence: CONFIRMED (only for non-UTF-8 input).
- raid_chat.rs:177 `String::from_utf8_lossy(&comment)` is stored in `profound_comments.comment` (DB write) and in the cached comment list. Ruby stores `comment.force_encoding("UTF-8")`, the original bytes.
- global_chat.rs:455: the key and help are made lossy before the `include?` duplicate check, the cache, `to_i` and the `sc_send_help` payload. Two different invalid keys can collide, and the echoed help bytes change.
- data.rs:285/292/346/354/367 (`text()`): the invite or comeback `uid` stored in `invite_logs.invited_user_id` / `comeback_logs.comebacked_player_id`, the `cs_check_exist_player` lookup and its echoed `uid`, the `cs_find_avatar` LIKE prefix, and the `cs_get_profound` hash.
- raid_data.rs:165/201: the inventory id list and the hash (no visible effect except for invalid bytes).

### 10. memcached-backed state moved into process memory or dropped
- Severity: low. Confidence: CONFIRMED (differs only across processes, restarts, memcached eviction or out-of-band DB edits).
- GlobalChat help payloads: memcached `global_chat_help_list:#{key}` with TTL 10 d in Ruby; `HelpState.cache` in Rust (global_chat.rs:75). In Ruby a help over memcached's 1 MB item limit, or one evicted, makes `get_help_cache` return nil. The queue then sticks on that key forever (`return if help == nil` with no pop). Rust always has the value.
- Data `oa#{id}` (300 s) and `channel_list_info_#{st}` (120 s): memcached in Ruby, shared by every Data process; per-process `TtlCache` in Rust (data.rs:42-44). Other caches in these services do use the shared `rs_cache` table.
- `Dialogue.data_version` / `CharaCardStory.data_version` (data.rs:86-87): Ruby caches them in memcached with no TTL and refreshes only from `after_save`. Rust recomputes from the DB on every login, so the results differ after out-of-band table edits. `CharaCardStory[id]` goes through Sequel `plugin :caching` (TTL 1200 s) in Ruby; Rust reads fresh (data.rs:230).

### 11. Ranking string with a negative offset: arrow index
- Severity: low (malicious client; `offset` is a signed `:char`). Confidence: CONFIRMED.
- Ruby total_ranking.rb:167 `ret << arrow_set[i+st_i]`: a negative index counts from the end.
- Rust ranking.rs:228 `arrow_set.get(i + st.max(0) as usize)`.
- Trigger: `cs_request_ranking_list(kind=TD, offset=-5, count=4, st)`. The rows are the same (both use the Ruby range rules) but the arrows differ.

### 12. NULL / nil defaults where Ruby raises (or sends something else)
- Severity: low. Confidence: CONFIRMED in code; reachable only with NULL columns, mostly UNREACHABLE with the schema defaults.
- raid_chat.rs:67/70: `prf.state` / `log.damage` NULL become 0. Ruby `[nil].pack('N')` raises TypeError mid-loop.
- raid_rank.rs:93/169 and live_avatar_profound.rs:661: `profound_id` NULL becomes 0, so nothing is sent. Ruby `nil != 0` is true and `sc_update_rank(nil, ...)` / `sc_update_ranking_list(nil, ...)` raises.
- raid_data.rs:235-237: `profound_hash` NULL is sent as "", `copy_type` NULL as 0, `set_defeat_reward` NULL as false. Ruby raises for the hash and copy_type (nil.to_i is patched only for the Boolean).
- social.rs:230-233: other-avatar name or level NULL sent as ""/0; Ruby raises.
- global_chat.rs:275: `member_limit` NULL gives `n()` 0, clamped to 100. Ruby `nil/10` raises in `sending_init` after the pop, which stalls the queue.
- global_chat.rs:329, :381, data.rs:265/300/357: player or avatar `server_type` NULL becomes 0. Ruby filters `IS NULL` and compares `nil == nil`.
- data.rs:320: `point` NULL becomes 0. Ruby `lr >= nil` raises ArgumentError.

### 13. Chat `do_login` with a NULL avatar name keeps the previous `@avatar_name`
- Severity: low. Confidence: CONFIRMED (re-login on the same connection plus a NULL name).
- Ruby chat_controller.rb:96-97 assigns `@avatar_name = nil` and then raises on `force_encoding`.
- Rust chat.rs:259 raises before assigning, so an earlier `conn.avatar_name` survives and later chat lines carry the old name. Ruby ignores later messages because `@avatar_name` is nil.

### 14. GlobalChat `key.to_i`
- Severity: low. Confidence: CONFIRMED for odd input.
- `ruby_to_i` (achievement.rs:162) differs from Ruby `String#to_i` in three ways:
  - Overflow: Ruby gives a Bignum, Rust gives 0.
  - Underscores: Ruby stops at `"1__2"` or a leading `"_1"`; Rust strips every underscore.
  - Leading whitespace: Ruby skips ASCII whitespace; Rust skips Unicode whitespace.
- These change which owner `sending_help_list` looks up for a malformed key (global_chat.rs:325).

### 15. Re-negotiation then second login on the same connection: `@@check_list` duplicates
- Severity: low (shared ULServer glue, abnormal client). Confidence: LIKELY.
- Ruby `regist_connection` appends `self` to `@@check_list[min]` each time. After a re-negotiation to another player the connection sits in two minute slots and gets two keep-alives an hour. `delete_connection` removes only the latest slot.
- Rust `OnlineList.check` is keyed by connection id (session.rs:68), so there is one entry.

### 16. Log-only differences
- Severity: low. Confidence: CONFIRMED.
- `check_connection` `[keep alive go]` lines are missing in every service.
- GlobalChat/Raid*/Data `unbind` always log "Connection unbind >> ip"; Ruby prints that line only for Data.
- `cs_add_help_list` success log lacks "stack help num".
- `sending_help_list` lacks the "idx/set_cnt" line; the `sending_init` delete log prints `Some(..)`.
- Data `[LogOut]` logs uid instead of player id.
- RaidData/Data `cs_get_profound` log omits the avatar inspect; RaidData logs nothing when `@avatar` is nil (Ruby logs first).
- `cs_keep_alive` log lacks the timestamp.

### 17. Version numbers derived from `updated_at`
- Severity: low. Confidence: LIKELY (depends on the Ruby process's TZ).
- model.rs:12-16 interprets the stored datetime as UTC (`and_utc().timestamp()`).
- Sequel's default `application_timezone` reads timezone-less DATETIME values as local time, so `updated_at.to_i % MODEL_CACHE_INT` differs by the UTC offset (for example 32400 s on a JST host).
- This affects `sc_data_version_info` (dialogue, story) and `sc_story_info.version`.
- This is a cross-cutting DB-time question; it is noted here because these two packets expose it.

### 18. GlobalChat auto-vortex timers (UNREACHABLE: `PRF_AUTO_CREATE_EVENT_FLAG=false`)
- The Rust port reproduces the 4-argument first call to `get_new_profound_for_group` and the `pr` NameError after the first `@@help_key_list <<`.
- Remaining difference: with no avatar on the prf_owner player, Ruby goes on with `Avatar.new` (id nil). `get_profound_inventory_list` is then probably empty, so the effect should be the same. Rust returns early (global_chat.rs:215).
- Ruby `Player.get_prf_owner_player` also caches the owner in memcached and creates a CPU avatar via `Avatar.regist` when it creates the player. The Rust `player.rs:169` was not compared in full because it cannot be reached.

### 19. Cross-connection effects are asynchronous in Rust
- Severity: low. Confidence: CONFIRMED (architecture).
- Ruby runs `pushout` / `logout` of the other connection and the other connection's `sc_*` writes synchronously inside the current handler.
- Rust posts `Control::PushOut` / `Control::Send` to the other task (chat.rs:155-161, data.rs:199-201, global_chat.rs:358). The old connection can therefore still process a command it already read before it closes, and cross-connection message order relative to that connection's own replies can interleave differently.
- In net.rs:283-285 Rust also stops processing the rest of a read chunk after a handler calls `close`. Ruby's `do_command` loop keeps executing the queued commands. This is shared infra, noted for completeness.

### 20. (Checked, no difference) Points that look suspicious but match
- RaidChat/RaidData `state_update` is always false in both (`get_now_damage` pushes `:name_view=>true` for every row).
- Chat `channel_all_out` never removes player keys of channel 4 in either implementation.
- GlobalChat wrap-around re-appends a full `sending_set_cnt` slice (duplicates) in both.
- `FriendLink::is_blocked`, `check_already_exist?` and the friend list counts and filters (block count is relating-only) match.
- `REGIST_*`, `CHAT_START_DLG_*` and the Data rank/ranking `case` (TV hidden since 2014) match.

### 21. `cs_find_avatar` / `cs_check_exist_player` collation (UNREACHABLE with the shipped `STORE_TYPE = :sqlite3`)
- On MySQL, Sequel emits `LIKE BINARY` (case-sensitive) and `=` uses a case-insensitive collation.
- Rust always runs SQLite semantics. The behaviour only differs if the Ruby side were run on MySQL.

## Coverage stats
- Ruby defs in scope: 121 (`def` lines in the 6 controllers and 6 server classes), plus 5 process entry files with 13 timer registrations and the ~15 small model helpers listed above.
- Reviewed: 121 of 121 defs (100%), all timers, and all of those helpers.
- Not found in Rust: 7 defs, all dead in Ruby:
  - ChatServer.channel_in_player and channel_out_player (no caller).
  - GlobalChatController#get_now_help, #recipient_list and #help_key_list (no caller).
  - DataController#cs_update_invited_users and #cs_update_comeback_send_users (not in Data RECEIVE_COMMANDS).
- The DB-check timers are dead (`DB_CONNECT_CHECK=false`). The auto-vortex timers are ported but unreachable.
- Findings: 0 high, 3 medium (#1, #3, #4; #2 is borderline low/medium), the rest low or unreachable.
