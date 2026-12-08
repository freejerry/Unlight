# Round 2 review 02: small services (Chat, GlobalChat, RaidChat, RaidRank, RaidData, Data)

Repo at rust-backend 38c8a2a (`rb`), compared with Round 1 (c2403c8).

- Ruby: `controller/{chat,global_chat,raid_chat,raid_rank,raid_data,data}_controller.rb`, `protocol/{chat,globalchat,raidchat,raidrank,raiddata,data}server.rb`, `ulserver.rb` (login/logout/pushout glue), and the model helpers they call: FriendLink, InviteLog, ComebackLog, Channel, ProfoundComment, ProfoundLog#get_now_damage, TotalRanking / Total*Ranking#get_ranking, Avatar#get_rank / get_profound_rank / current_avatar, Dialogue / CharaCardStory `data_version`.
- Rust: `services/{chat,global_chat,raid_chat,raid_rank,raid_data,data}.rs`, `db/social.rs`, `db/ranking.rs`, `db/model.rs`, the comment and now-damage helpers in `db/profound.rs`, the `OnlineList` changes in `session.rs`, `unlight-protocol` `decode_nils` and `rawstr`, and a light pass over `db/ranking_update.rs`.

## (A) Round-1 finding status

| R1 # | Topic | Status | Notes |
|---|---|---|---|
| 1 | GlobalChat `sending_init`: `slice` past the end | **FIXED** | global_chat.rs:338-342: when `sending_idx > len` the list is set to empty and the tick bails. This matches Ruby: `@@sending_key_list=nil` and `nil.size` raises. The next tick does not pop the help, and `slice(len)` gives `[]` as in Ruby. |
| 2 | GlobalChat owner with no avatar | **FIXED** | global_chat.rs:377-389 falls back to `players.name` (`Avatar.new(:name=>player.name)`). A NULL name raises, as in Ruby. |
| 3 | Data `cs_request_rank_info` used the live DB point | **FIXED** | `DataConn.rank_points` is read in `do_login` and `cs_create_avatar_success` (data.rs:56-60, :104, :253). In Ruby, `@avatar` is not refreshed on the Data path (checked `get_profound_from_hash`, `get_profound(owner=false)` and `send_prf_info(…,false)`). |
| 4 | Friend list: player without an avatar | **FIXED** | social.rs:138 sends avatar id 0. |
| 5 | Friend list `count == 0` | **FIXED** | social.rs:103-110 raises like Sequel `limit`. A nil count (short packet) now means "no limit", which matches Sequel `limit(nil, o)` (`LIMIT -1 OFFSET o` on SQLite, per my memory of Sequel 4's `select_only_offset_sql`). |
| 6 | Raid* pushout logged out the new player instead of the old connection's `@player` | **FIXED** for RaidChat, RaidRank and RaidData | `Control::PushOut(ack)` runs `player.logout(true)` and `logout` on the old connection's own player (raid_chat.rs:241-250, raid_rank.rs, raid_data.rs:387-396). A nil player or a dead connection raises back into the login, which aborts as Ruby's `nil.logout` does. **Chat and GlobalChat have the same pattern and still differ: new finding N1.** |
| 7 | GlobalChat recipients snapshot at login | **FIXED** | `LivePlayer` is updated on every `negotiation` (global_chat.rs:481-483). The send loop raises on a nil player and uses the live id and server_type (global_chat.rs:405-417). |
| 8 | Chat: nil channel members not inserted | **FIXED** | `Member::Conn(Option<Peer>)` and `Room(Vec<(i64, Option<Peer>)>)`. Nil members are counted in the welcome line and in the room size, and skipped in the send loops. |
| 9 | Lossy UTF-8 of client bytes | **mostly FIXED** | GlobalChat, Data and RaidData now use `rawstr::encode` (lossless). For RaidChat comments Rust now raises on invalid UTF-8, like the sqlite3 `quote`/`gsub` on a string tagged UTF-8. Two residual gaps: a NUL in a RaidChat comment (new finding N2), and invalid-UTF-8 lookups in `find_by_name` / `cs_find_avatar` (new finding N4). |
| 10 | memcached state in process memory | **FIXED** (mostly) | GlobalChat helps, Data `oa#{id}` and `channel_list_info_#{st}`, `DialogueVersion` / `CharaCardStoryVersion`, and `CharaCardStory[id]` now all go through the shared `rs_cache` / model cache. Residual, still open and low: memcached's 1 MB item limit and eviction. In Ruby a dropped help makes `get_help_cache` nil and the queue sticks; the SQLite cache never drops an entry. |
| 11 | Negative-offset arrow index | **FIXED** | ranking.rs:233-236 uses `ruby_index`. |
| 12 | NULL/nil defaults | **FIXED** | Every listed site now raises where Ruby raises (`pk` / `pk_str` / explicit bails): raid_chat state and damage, raid_rank / raid_data `profound_id` and score, raid_data hash and copy_type, other-avatar name, level and point, GlobalChat `member_limit`, `server_type IS ?` everywhere, and Data `point` (ranking.rs:197). |
| 13 | Chat `do_login` with a NULL name kept the old `@avatar_name` | **FIXED** | chat.rs:272-276. |
| 14 | `ruby_to_i` | **FIXED** | ASCII whitespace and single `_` between digits are handled now. Overflow saturates instead of becoming a Bignum, but `Player[bignum]` and `Player[i64::MAX]` both find nothing, so there is no observable difference. |
| 15 | `@@check_list` duplicates | **FIXED** | session.rs `Check` keeps one entry per `<<`, and `delete` removes every copy in the current minute. Rust now also uses the local minute (`Time.now.min`). |
| 16 | Log-only differences | **partly FIXED** | The unbind lines now match: only Data logs. Still open: the `[keep alive go]` lines, "stack help num" in `cs_add_help_list`, the "idx/set_cnt" line in `sending_help_list`, the `help:Some("…")` formatting of the delete log, the `cs_keep_alive` timestamp, the Data `[LogOut]` uid/id choice, and the avatar inspect in the `cs_get_profound` logs. |
| 17 | `version_of` reads `updated_at` as UTC | **STILL OPEN** (LIKELY) | model.rs:12-16 still uses `and_utc()`. Sequel reads a DATETIME without a time zone as local time, so on a non-UTC host `sc_data_version_info` and `sc_story_info.version` differ. Rust's own `time::local_to_utc` / `local_today` helpers now treat other clock values as local time, so this one is inconsistent with the rest of the port. |
| 18 | Auto-vortex timers | UNREACHABLE (unchanged) | `PRF_AUTO_CREATE_EVENT_FLAG=false`. |
| 19 | Cross-connection effects are asynchronous | **partly FIXED** | A pushout now waits for the old connection's `ack`, so the old connection's logout finishes before `regist_connection`, as in Ruby. Chat `Control::Send` (messages written into other connections) is still queued. It is ordered behind the global reactor lock, so I found no visible reordering. |
| 20 | (checked, no difference) | n/a | |
| 21 | MySQL collation | UNREACHABLE (unchanged) | |

## (B) New findings

### N1. Chat and GlobalChat pushout act on the new login's player id, not on the old connection's `@player`
- Severity: low (needs an abnormal client). Confidence: CONFIRMED.
- Ruby:
  - chat_controller.rb:88-92: `online_list[@player.id].logout`.
  - global_chat_controller.rb:28-33: `online_list[@player.id].logout; @@recipient_list.delete(@player.id)`.
  - `ULServer#logout` (ulserver.rb:204-212) runs `delete_connection` and `do_logout` with the **old** connection's `@player`.
- Rust:
  - chat.rs:259-265: `self.online.delete_player(id); self.drop_player(old_conn, id);` with the new player `id`. Then `Control::PushOut` (chat.rs:443-449) only runs `online.delete(ctx, None)`.
  - global_chat.rs:500-505: `delete_player(id); delete_recipient(id)`, and `PushOut` (global_chat.rs:535-540) clears nothing else.
- Trigger: a connection is logged in as P1, then re-sends `negotiation(uid=P2)` (any existing uid; Ruby sets `@player = Player[P2]` whether or not P2 is logged in). P1 then logs in again on a new connection.
  - With P2 = the uid used in the re-sent `negotiation`:
    - Ruby, Chat: the old connection's `logout` runs `@@online_list.delete(P2)`, `channel_all_out` for P2 (P2's real channel memberships are removed) and `audience_channel_out` of the old connection's room for key P2. Rust removes P1 instead, so P2 stays in the online list and in its channels.
    - Ruby, GlobalChat: deletes `@@online_list[P2]` and `@@recipient_list[P2]`. If P2 is logged in on GlobalChat, P2 stops receiving raid helps and is no longer pushed out on its next login. Rust leaves P2 alone.
  - With a uid that does not exist (old `@player` nil): Ruby's old `logout` only closes the connection.
    - Chat: the old connection's audience room keeps `P1 => old connection`, so the room size counts it and the room is not deleted when the others leave. Rust's `drop_player(old_conn, P1)` removes it.
    - GlobalChat: Ruby leaves the old connection's `@@check_list` entry; Rust deletes it. This has no visible effect.

### N2. RaidChat `cs_set_comment` with a NUL byte: Ruby fails the INSERT; Rust stores and echoes the comment
- Severity: low (malicious client). Confidence: LIKELY. This follows the SQLite NUL-truncation model that Rust applies through `sql_literal_check` everywhere else.
- Ruby profound_comment.rb:48-56: `pc.comment = comment.force_encoding("UTF-8"); pc.save`. Sequel writes the comment into the INSERT as a literal, and SQLite stops reading the statement at the NUL (`unrecognized token`). Nothing is stored, the cache is not appended, and `sc_update_comment` is not sent.
- Rust raid_chat.rs:214-218 only checks `from_utf8`, and a NUL is valid UTF-8. `profound::set_comment` (profound.rs:1997) binds the comment as a parameter with no `sql_literal_check`. The row is inserted, appended to `prf_comment_#{prf_id}` and broadcast to later readers.

### N3. Data `cs_request_ranking_list` with a nil `server_type`: Ruby runs the query with `IS NULL`; Rust rejects the command
- Severity: low. Confidence: CONFIRMED in code; effectively UNREACHABLE.
- Ruby data_controller.rb:103-126 passes `server_type=nil` to `get_ranking_str`. That filters `server_type IS NULL` and writes the memcached keys `…_#{nil}`. It sends only if that string has more than one character.
- Rust data.rs:207-209: `last_nil` on any command other than Negotiation, CsRequestFriendList or CsRequestRankInfo returns `Truncated`.
- Packet and DB results differ only if ranking rows with a NULL `server_type` exist, which the ranking writers never create. Otherwise the difference is cache-key side effects and the log line.
- The same Rust guard also covers `cs_request_other_avatar_info` and `cs_request_story_info`. Both raise or do nothing in Ruby too, so they are the same.

### N4. Invalid-UTF-8 name lookups compare the rawstr-encoded string instead of the raw bytes
- Severity: low (needs non-UTF-8 names). Confidence: CONFIRMED in code.
- These lookups use the encoded string, not `raw()`:
  - `Player::find_by_name` (player.rs:164-170, used by `cs_check_exist_player`) binds `name`.
  - `Avatar::search_by_name_prefix` (model.rs:66-73, `cs_find_avatar`) builds the literal from the encoded string.
- Elsewhere the port stores client strings as raw bytes (`CAST(? AS TEXT)` with `raw(uid)` in `invite` / `comeback`). For input that is not UTF-8, the encoded form, with U+10FFxx code points, never equals the stored raw bytes. Ruby compares bytes.
- Trigger: a name registered with invalid UTF-8 bytes (abnormal client), then `cs_check_exist_player` or `cs_find_avatar` with those bytes. Ruby finds the player; Rust does not.

### N5. (Cross-area note, not in my core scope) `ranking_update.rs` weekly sort tie order
- ranking_update.rs:136-138 sorts with a stable `sort_by` and relies on "Ruby 2.7 sorts with a merge sort". Ruby's `Array#sort` with a block goes through `ruby_qsort`. That is glibc `qsort_r` where available: a merge sort that is stable on glibc < 2.37 and an introsort from glibc 2.37 on. Otherwise it is Ruby's own unstable mmkubo quicksort.
- Equal weekly points can therefore be ordered differently depending on the platform the original ran on. Same at ranking_update.rs:320.
- Reported for areas 09 and 18. Confidence: LIKELY, environment-dependent.

### Checked and matching (new code)
- Chat audience log `Encoding::CompatibilityError` emulation (chat.rs:374-379). Ruby interpolates the ASCII-8BIT room id after the UTF-8 name and message and raises only when both sides hold non-7-bit bytes. Rust raises before sending, as Ruby does.
- Chat nil `channel` handling for `cs_channel_in` and `cs_message_channel`: the log line is printed first with an empty value, then `nil <` raises.
- GlobalChat:
  - `member_limit` NULL raises after the pop; no `p_data` gives the minimum.
  - `Some(None)` pop when the help list is empty.
  - `server_type IS ?` in `is_blocked`.
  - The `gate` and reactor lock serialise `add_help_list` against `sending_init`.
- Raid* nil fields:
  - `get_now_damage_nil`: `profound_id IS NULL`, the cached last_id is kept when `now_dmg` is nil, and `nil + x` raises at the first log.
  - `get_comment`: `Integer > nil` raises before the cache write.
  - `request_ranking_list` raises only after `init_ranking`.
  - `cs_update_current_deck_index`: `0 < nil` raises.
  - `cs_change_profound_config` nil type: not reachable, because only the last field can be nil and that field is the Boolean.
- Data:
  - The `@avatar` from `cs_create_avatar_success` has no `@event`, so logout raises after `delete_connection` (`leave` / `unbind`). The exception is rescued in unbind and in `do_command`, so the connection stays for a `logout` command.
  - Achievement events of `cs_get_profound` on such an avatar: Ruby guards every event call except one with `if @event`. That one, `achievement_clear_event`, is not reached on the `owner=false` path, so there is no difference.
  - `rank_of` for TD/TQ with a nil point raises after `order_ranking_id` and `last_ranking`, as in Ruby's `get_ranking`.
  - Nil `server_type` for rank info uses `IS NULL` and the cache key `"…_"`.
  - The TV ranking time gate (`Time.now.utc < 2014-04-28`, dead today).
- Data pushout: `close_connection` with `player = nil` and no `delete_connection` matches Ruby (the check-list entry stays).

## (C) Changed code covered

- `services/chat.rs`: full diff and full current file, compared line by line with chat_controller.rb, chatserver.rb and ulserver.rb.
- `services/global_chat.rs`: full diff, plus the current `sending_init` / `sending_help_list` / `add_help_list` / pushout / logout / unbind, against global_chat_controller.rb and globalchatserver.rb.
- `services/raid_chat.rs`, `raid_rank.rs`, `raid_data.rs`: full diffs, plus current login, pushout and logout, against the three controllers and their server classes. Also `profound.rs` `get_now_damage_nil`, `set_comment` and `get_comment` against ProfoundLog and ProfoundComment.
- `services/data.rs`: full diff and the current handlers, against data_controller.rb and dataserver.rb.
- `db/social.rs`:
  - Reviewed: `friend_list`, `invite`, `comeback`, `other_avatar_info` / `OtherAvatar` json, and `channel_list_info`, against player.rb `get_friend_list_offset_str`, friend_link.rb, invite_log.rb, comeback_log.rb and channel.rb.
  - Not reviewed: the friend-link mutation functions (`create_friend_link`, `confirm_friend_link`, `delete_friend_link`, `create_block_link`, `is_friend`, `link_num`, `get_link_cache`). They are Lobby (area 03), and none of my six services reaches them, except `existing_links` from RaidData `cs_request_profound_hash`, which I checked.
- `db/ranking.rs`: full diff (nil server type plumbing, `get_ranking` nil point, arrow `ruby_index`, `ranking_str(use_cache)`, TV path), against total_ranking.rb, total_duel_ranking.rb, total_event_ranking.rb and Avatar#get_rank. Not checked: the `initialize` additions (EventCard / PERCENT_CASH), which belong to the model-cache area.
- `db/model.rs`: `cached_data_version`, `search_by_name_prefix` and `CharaCardStory::find`, against dialogue.rb and chara_card_story.rb.
- `session.rs`: `OnlineList` / `Check` against `regist_connection` / `delete_connection` and `check_connection`. `negotiation` and the session-key change are left to area 01.
- `db/ranking_update.rs`: read the diff and compared `update_weekly_duel_ranking` with weekly_duel_ranking.rb. The full save-all-columns `WeeklyRow::save` matches Sequel `save`. Only N5 is noted; the detailed review belongs to areas 09 and 18.
- `ticks.rs`: not used by these services.

Coverage: all 121 Ruby defs from Round 1 still map to the same Rust sites. Every changed Rust function in the six services was re-read (100%). No new Ruby-reachable def is missing.

Counts:
- Round 1: 21 findings. 13 FIXED (#1-8, 11-15), 4 partly fixed with residuals (#9, #10, #16, #19), 1 still open (#17), 3 unreachable or n/a.
- New: 5 findings (N1-N5), all low.
