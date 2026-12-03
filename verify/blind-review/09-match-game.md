# 09 – Match / Game servers, Match & Channel models, MatchLog, rankings

Blind review per BRIEF.md. Ruby root `app/server/src`, Rust root `server-rs/crates/unlight-server/src`.
Constants checked in `constants/constants.rb`, `common_constants.rb`, `locale_constants.rb_sb`
(DUEL_IP_CHECK=false, DUEL_PENALTY=ABORT, DUEL_RADDER_MATCH_COST=true, CPU_POP_TABLE all false,
RADDER_CPU_POP_ENABLE=false, RADDER_CPU_CREATE_RAND=1, MATCHING_TIME_LIMIT=60..120,
HIGH_LOW_EVENT_REWARD_ENABLE=false, TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG only flag true). The Rust constant copies match these values.

## Scope and coverage table

Legend: same = no behaviour difference found; DIFF n = see finding n; dead = unreachable in Ruby (reason given); n/a = framework.

### controller/match_controller.rb -> services/matching.rs
| Ruby def | Rust | Status |
|---|---|---|
| method_missing (Date::Format::Bag, only Ruby 1.9.2) | – | dead |
| update_room / check_connection (empty) | – | dead |
| self.check_boot :35 | MatchServer::check_boot :522 | same (congestion uses Ruby integer `count/max*100` quirk via div_euclid) |
| self.init / radder_match_waiting_list | State.waiting | same |
| cs_request_match_list_info :70 | command CsRequestMatchListInfo :1409 | DIFF 6 (pre-login) |
| add_quickmatch_list :81 | cs_add_quickmatch_list :851-875 | same |
| cs_add_quickmatch_list :107 | cs_add_quickmatch_list :827 | same |
| cs_quickmatch_cancel :154 | :1427 | same |
| self.radder_matching_check :168 | radder_matching_check :1175 | same (ip check off) |
| self.radder_matching_start :225 | radder_matching_start :1224 | same |
| self.cpu_radder_matching_check :266 | – | dead (timer gated by RADDER_CPU_POP_ENABLE=false) |
| self.cpu_radder_matching_start :287 | cpu_radder_matching_start :1261 | same (module-level @match -> st.cpu_match) |
| self.radder_match_update :332 | radder_match_update :1150 | same |
| self.cpu_radder_match_update :344 | – | dead (same gate) |
| create_quickmatch_room :354 | :1091 | same |
| join_quickmatch_room :375 | :1105 | same (same-IP branch unreachable, DUEL_IP_CHECK=false) |
| cs_create_room :436 | :878 | DIFF 5 (name bytes) |
| self.cpu_room_update :495 | – | dead (CPU_POP_TABLE all false; timer in matching.rb not ported) |
| self.get_cpu_room :509 | get_cpu_room :1304 | DIFF 3 |
| self.check_condition :537 | inlined :1325 | DIFF 3 |
| normal_join :546 | :979 | same (cards_invalid? check missing but unreachable, see note A) |
| cpu_join :639 | :1039 | same (note A) |
| cpu_quickmatch_join :697 | :1067 | same (note A) |
| cs_room_join :759 | :1439 | same |
| cs_room_exit :794 | room_exit :763 | same |
| cs_match_finish :816 | :1462 | same |
| cs_room_delete :826 | :1452 | UNREACHABLE diff (finding 12) |
| cs_achievement_clear_check :843 | handle :1577 | same (sc_add_notice: Ruby method_missing warns, Rust bails – log only) |
| cs_room_friend_check :853 | :1473 | DIFF 6, DIFF 7 |
| regist_avatar_event + 4 handlers :859-888 | MatchConn.avatar + flush :1380 | same |
| pushout :892 | Login pushout :1547-1557 + control PushOut | DIFF 1 |
| do_login :896 | do_login :1346 | DIFF 1 (ordering) |
| do_logout :917 | logout :1614 | DIFF 1, DIFF 9 |
| opponent_duel_out (empty) | – | same |
| update_count (controller) :947 | – | dead (never called; update_login_count uses Channel#update_count) |

### protocol/matchserver.rb
| setup :19 | MatchServer::setup :418 | DIFF 8 |
| unbind :33 | unbind :1656 | same |
| online_list / self.match_list | OnlineList / st.conns | same |
| self.radder_match_update / self.check_boot | timers :439-457 | same |
| self.exit_server :61 | exit_server :1522 + net.rs | same |
| self.server_channel :67 / server_channel :75 | server_channel :462 | DIFF 8 |
| self.match_channel :79 | st.channel | same |
| self.update_login_count :83 | check_boot :555-560 | same |

### controller/game_controller.rb -> services/game.rs
| cs_match_start :16 | match_start :718 | same |
| cs_request_actioncard_info / ver_info :106/:112 | command :1136/:1148 | same (sc_actioncard_info undefined: Ruby method_missing warn, Rust bails; log only) |
| 5 achievement/drop handlers :118-144 | event_msgs :188 | same |
| duel_finish_handler :148 | duel_finish_handler :528 + finish_reward :619 | same |
| regist_avatar_event :284 | Login :1357-1386 (listening) | same |
| remove_avatar_event :299 | do_logout :1002-1005 | same (except error path, DIFF 9) |
| pushout :310 | Login :1343-1351 | DIFF 1 |
| do_login :314 | Login | same |
| do_logout :320 | do_logout :997 / logout_duel :1010 | DIFF 9 |
| check_zero_turn_cut :395 | :984 | same |
| oppnent_event_destructor :408 | :964 | same |
| opponent_duel_out :425 | inlined :1062-1068 | same |

### protocol/gameserver.rb
| setup / unbind / online_list / exit_server / player | GameServer::new, spawn_timers, unbind :1460, net.rs | same |

### model/match.rb -> matching.rs (Room / OrderHash)
| initialize :18 | create_room :655 | same |
| cpu? | Room::is_cpu | same |
| Match::create_room :40 | create_room | same (room_from_player_id always nil) |
| include_player? :53 | Room::include_player | same (only reachable via room_from_player_id, which never finds a room) |
| Match::room_join :63 | room_join :686 | same (IP-check branch unreachable) |
| Match::initialize (empty) | – | dead |
| delete_player :87 | Room::delete_player :148 | same |
| Match::exit_room :108 | exit_room :703 | same |
| Match::delete_room :123 (+ OrderHash#reject!) | OrderHash::reject_empty :187 | UNREACHABLE diff (12) |
| room_ai_join / get_players | – | dead (no caller) |
| room_from_player_id :153 | (always None) | same |
| room_size / room_list_info_str | CsRequestMatchListInfo | same |
| room_info :199 / room_info_str :244 | room_info_str :593 | DIFF 4, DIFF 11 |
| enter_player | room_join | same |

### model/channel.rb
| all_order, channel_list | social::channel_list_info ORDER BY, GameServer.channels | same |
| order_id, destroy_all_list, room_list_count, next_channel | – | dead (no caller) |
| boot :101 | server_channel :471 | same |
| shut_down :108 | exit_server / check_boot | same |
| room_list / player_list / join_player / exit_player | State.rooms / player_list | same |
| is_radder? | ChannelRow::is_radder | same |
| get_channel_list_info :141 | db/social.rs:239 + data.rs TtlCache | DIFF 13 |
| player_exist? | – | same (never finds, see room_from_player_id) |
| update_count :224 | check_boot :555 | same |
| congestion_rate :230 | ChannelRow::congestion_rate | same |
| before_channel :251 | check_boot :528-539 | same |
| cpu_matching_type? / cpu_matching_condition? | ChannelRow fields | same |

### model/match_log.rb -> db/match_log.rs
| create_room :88 / set_cache | MatchLog::create_room :85 | same |
| a_avatar / b_avatar | inline queries | same |
| other_avatar_id | (Avatar scope) | not reviewed here – used by avatar.rb only |
| get_cache / delete_cache | :127 / :135 | same |
| match_ok / abort | – | dead (no caller) |
| start_match :157 | start_match :167 | DIFF 10 (unreachable-ish) |
| set_finish :181 / finish_match / finish_aborted_match | set_finish :199 | DIFF 14 |
| abort_match (defined twice) | abort_match :250 | same |
| warn_same_ip | :157 | same |

### Rankings -> db/ranking.rs, db/ranking_update.rs, db/live_avatar_items.rs:623
| TotalRanking.included | – | dead (models use `extend`) |
| initialize_ranking | ranking::initialize :241 | same (load order duel, quest, chara_vote, event) |
| get_order_ranking / create_arrow / get_arrow_set / get_order_ranking_id / all_cache_delete / get_ranking_str | Total::order_ranking/create_arrow/arrow_set/order_ranking_id/all_cache_delete/ranking_str | same |
| update_ranking :104 | live_avatar_items::update_total_ranking :623 | DIFF 15 |
| last_ranking | ranking::last_ranking :277 | same |
| arrow_cache_delete | – | dead |
| TotalDuel/Quest/Event ranking_data, ranking_data_count, data_type | Total consts | same |
| TotalDuel/Quest/Event get_ranking | Total::get_ranking :192 | same |
| TotalDuelRanking::point_avatars | update_estimation_total_duel :294-301 | same |
| TotalDuelRanking::start_up, TotalQuestRanking::point_avatars | – | dead ("使ってない" / only from dead update_total_quest_ranking) |
| TotalEventRanking::start_up / start_up_prf_all_dmg | start_up_total_event :344 | same |
| start_up_friend/achievement/item_num/item_point, point_avatars* | – | dead (flags false / no caller) |
| TotalCharaVoteRanking (get_ranking, start_up, create_arrow_item_id, get_order_ranking_item_id, update_vote_ranking) | – (only initialize) | dead (TV list hidden since 2014-04-28, get_rank TV is constant) |
| Weekly*::get_ranking | rank_of :357 | same |
| Weekly*::get_order_ranking / get_ranking_str | weekly_order_ranking :388 / ranking_str :422 | same |
| WeeklyDuel create_arrow / get_order_ranking_id / update_ranking | ranking_update :41 / :63 | same |
| WeeklyQuest create_arrow / get_order_ranking_id / update_ranking | – | dead (script only runs duel) |
| Weekly* point_avatars / last_ranking | – | dead (no caller) |
| Estimation reset_table / is_reset_table? / get_ranking / update_total_duel_ranking / create_step / create_user_num / create_estimate_rank | ranking_update :222/:288/ranking::estimation :293/:287/:247/:264/:305 | same |
| Estimation update_total_quest_ranking / update_total_event_ranking | – | dead (no caller; event one would NameError) |

Note A: `cards_invalid?` is true only when `CharaCard[...]` raises inside `CharaCardDeck#cards` (rescue appends a possibly-nil element). Otherwise `cards` never contains nil, so the missing Rust check is unreachable in practice.

## Findings

### 1. Double-login pushout runs the old connection's logout after the new login (Match and Game) – HIGH, CONFIRMED (online-list part), LIKELY (Match room/channel part)
Ruby `ulserver.rb:184-195`, `match_controller.rb:892`, `game_controller.rb:310`:
```ruby
if @player&&@@online_list.include?(@player.id)
  pushout                      # online_list[@player.id].logout  (synchronous)
end
if @player
  regist_connection            # @@online_list[@player.id] = self
  ...; do_login
```
The old connection's whole `logout` (delete_connection, do_logout) finishes **before** the new one registers.
Rust `matching.rs:1549-1563`, `game.rs:1343-1354`:
```rust
if let Some((_, tx)) = self.online.get(...) { let _ = tx.send(Control::PushOut); }
...
self.online.regist(ctx, id);
self.do_login(conn, ctx).await?;
```
The old connection handles `PushOut` later, in its own task, and its `logout` (`matching.rs:1616`, `game.rs:1443`) calls `self.online.delete(ctx, Some(player.id))`. That removes whatever is registered under the player id, which is now the **new** connection. Unlike chat/quest/raid, nothing calls `online.delete_player(id)` before the send.
Effects:
- Game: the re-logged-in player is no longer in the online list. The opponent's `cs_match_start` then misses `online_list[b_avatar.player_id]` and sends `ERROR_DUEL_OPPONENT_LOGOUT` (55), so the duel never starts. The next login does not push out the live connection.
- Match: the new connection gets no `sc_delete_room_id`, because `room_exit` checks `self.online.get(p)` at :770. In addition, if the old logout takes the state lock after the new `do_login`, which is the usual order:
  - `st.player_list.retain(...)` removes the new login from the channel player list, so it gets no room broadcasts and `count` is one short.
  - `sc_channel_exit_success` goes to the new connection, because `deliver` looks up `st.conns[pid]`, the new entry.
  - The old connection's room is never exited: its `ConnShared` was overwritten, so the `conn_id` guard skips `room_exit`. In Ruby the old `do_logout` exits the room and also kicks the opponent out.
Trigger: a client reconnects (or logs in from a second window) while its old socket is still open.

### 2. (merged into 1)

### 3. CPU quick-match room selection parses `cpu_matching_condition` differently – LOW (config dependent), CONFIRMED
Ruby `match_controller.rb:515-521,537-542`:
```ruby
room_ids = cond[1].split("+").map{ |n| n.to_i }      # String#split drops trailing empty fields
...
if range[1] == 0 then range[0] < value else range[0] <= value && value <= range[1] end
```
Rust `matching.rs:1322-1325`:
```rust
let (lo, hi) = (range.next().unwrap_or(0), range.next().unwrap_or(0));
let ids: Vec<i64> = c[2].split('+').map(ruby_to_i).collect();   // keeps trailing ""
let ok = if hi == 0 { lo < cost } else { lo <= cost && cost <= hi };
```
(a) A condition such as `0~30:3+4+` (the regex `[\d+]+` captures the trailing `+`) gives Ruby `[3,4]`, but Rust `[3,4,0]`. A third of the time Rust picks `CpuRoomData[0]`, which is nil, and the tick errors. Ruby never picks it.
(b) A range without `~` (for example `10:3`): Ruby has `range[1] == nil`, so when `10 <= cost` it evaluates `cost <= nil` and raises ArgumentError (the tick is aborted). When `cost < 10` it returns false. Rust treats a missing upper bound as 0 and uses `10 < cost`, so `cost > 10` matches a room where Ruby raised, and `cost == 10` falls through where Ruby raised.

### 4. `CpuCardData#current_cards_ids` tokens are converted with to_i – LOW (data dependent), CONFIRMED
Ruby `cpu_card_data.rb:133-141`: `ids = chara_card_id.split(/\+/); ret[i] = ids[i]` keeps the raw strings (`"+5"` gives `"",5`; `"012"` stays `"012"`). A nil `chara_card_id` raises.
Rust `matching.rs:379-381`: `ruby_to_i(s).to_string()` gives `"0"` for an empty token and `"12"` for `"012"`. A NULL column is treated as `""` (no crash).
Effect: the CPU side's card ids in `sc_matching_info`/`sc_matching_info_update` differ for such data.

### 5. Room names with invalid UTF-8 are rewritten – LOW, CONFIRMED
Ruby keeps the client bytes (`name.force_encoding("UTF-8")`, `match.rb:202`) in the room info string and in `match_logs.match_name`.
Rust `matching.rs:1435`: `String::from_utf8_lossy(&name)` replaces invalid sequences with U+FFFD, so the broadcast and the DB column differ.

### 6. Commands before login – LOW, CONFIRMED
Ruby `cs_request_match_list_info` (:70) checks only `server_channel`, so a connection that has not logged in still gets `sc_matching_info`. Ruby `cs_room_friend_check(room, 0, 0)` (:853) replies `sc_room_friend_info(room,false,false)` without touching `@player`.
Rust `matching.rs:1397-1402` returns early for every command when there is no player (only CsRoomJoin gets an error). Nothing is sent.

### 7. `cs_room_friend_check` avatar ids ≥ 2^31 – LOW, CONFIRMED
Ruby decodes `:int` as `unpack('N')` (unsigned). An id of 0x80000000 or more is `> 0`, so `Avatar[id]` is nil and NoMethodError means no reply.
Rust `matching.rs:1488-1489` casts to `i32`. The value goes negative, so it returns `false` and replies.

### 8. `server_channel` lookup is not retried – LOW, CONFIRMED
Ruby `matchserver.rb:67-72` looks the channel up again (and boots it) on every call while `@@server_channel` is nil. This happens every 5 s and 60 s from the timers and on every command.
Rust `matching.rs:418-426,462-483` looks it up once in `setup`. If the `channels` row is missing at start, Rust never picks it up: every command and timer fails for the life of the process. Ruby recovers as soon as the row exists.

### 9. Logout continues after an exception (Match and Game) – LOW, CONFIRMED
Ruby `ulserver.rb:204-212`: when `do_logout` raises, `@player = nil` and `close_connection` are skipped. Called from a `Logout` command or from `check_connection_sec`'s `unbind`, the socket therefore stays open (already removed from the online and check lists), and Game's `remove_avatar_event` is skipped.
Rust (`matching.rs:1641-1653`, `game.rs:1445-1457`) logs the error, then always clears the player and closes.
A concrete Ruby raise in normal play: a CPU match (`@opponent_player == self`) in a channel with `penalty_type = DUEL_PENALTY_TYPE_ABORT`. In `game_controller.rb:340-341`, `@opponent_player.oppnent_event_destructor` sets `@duel = nil` on self, and then `@duel.exit_game` raises NoMethodError. Rust `game.rs:1043-1048` keeps the duel id and calls `duel_exit_game`, which is a no-op because the AI entrant has not exited, then finishes the logout and closes. DB effects (penalty, abort_match) are the same. Only connection lifetime and listeners differ.

### 10. `MatchLog#start_match` when b's player row is missing – LOW, UNREACHABLE in practice
Ruby `match_log.rb:170`: `self.b_avatar.player.id` raises when the player is nil. Rust `match_log.rs:189`: `b.1.unwrap_or(0)`, so `is_friend(a, 0)` returns false and the save goes ahead.

### 11. Room info when a player has no avatar row – LOW, LIKELY (only if the AI player id 1 has no avatar)
Ruby `match.rb:210`: `Player#current_avatar` (`player.rb:350-358`) returns `Avatar.new(name: player.name)` when the player has no avatars. Room info then carries id `""`, the player's name and the column defaults, and `@avatar_ids << nil`, so `match_logs.a_avatar_id` is NULL.
Rust `matching.rs:604-628`: `current_avatar_id` returns None, so it writes `-1` for all 7 fields and `avatar_ids` gets -1, so `a_avatar_id` is -1.
For a CPU room, the AI player's entry differs in `sc_matching_info(_update)` and in `match_logs`. Both later fail in `start_match`.

### 12. `OrderHash#reject!` on a stale key – UNREACHABLE (no trigger found)
Ruby `constants.rb:512-519` yields `self[k]`, which is nil for a key left behind by an earlier multi-removal, so the `delete_room` block raises before `Hash#reject!` runs.
Rust `matching.rs:187-201` silently skips missing entries and goes on to remove the rooms. In `exit_room` this changes which rooms survive when a stale key sits after the emptied room. `cs_room_delete` (:1459) would not error at all.
I found no path in Ruby that leaves two empty rooms in the hash at once (every empty room is rejected right away), so the stale key itself seems unreachable.

### 13. Channel list cache scope – LOW, CONFIRMED
Ruby `channel.rb:142,207` caches `channel_list_info_#{st}` in memcached for 120 s. It is shared by all processes, and `constants.rb:374` (`CACHE.flush_all`) wipes it whenever any server or script process starts.
Rust `data.rs:43,301-306` keeps a per-process `TtlCache`. Another process's restart does not invalidate it, so after a restart (for example a Match server booting a channel to state OK) a Data server can serve the old list for up to 120 s more.

### 14. `MatchLog#set_finish` writes unchanged columns – LOW (timestamp only), CONFIRMED
Ruby `match_log.rb:204` uses `save_changes`. The second handler's call in a player match (state already END, same winner and points) changes nothing, so there is no UPDATE and `updated_at` stays.
Rust `match_log.rs:228-245` always pushes `winner_avatar_id` and recomputed bp columns and runs an UPDATE, which bumps `updated_at`.

### 15. TotalRanking tail replacement on point ties – LOW, LIKELY
Ruby `total_ranking.rb:115`: `order(desc(:point)).limit(1000).all.last` takes the last row of the DB's descending order.
Rust `live_avatar_items.rs` (update_total_ranking_rows) uses `SELECT id FROM (… ORDER BY point DESC LIMIT 1000) ORDER BY point ASC LIMIT 1`. When several rows share the minimum point, SQLite may return a different one of them, so a different avatar gets evicted from a full (1000-row) ranking.

### Notes (not counted)
- Sort stability: the Rust `sort_by` calls (quick-match pairing, weekly duel ranking) are stable. Ruby `Array#sort` is stable only when Ruby's `ruby_qsort` delegates to glibc's merge-sort `qsort_r`. On a build where it does not, the order among equal bp/check_val or equal points can differ.
- Data server `cs_request_rank_info` (outside this scope): Ruby uses the in-memory `@avatar.point`/`quest_point`, while Rust (`data.rs:315-320`) re-reads the DB. These may disagree if the Data server's avatar object is stale. Worth checking in the data-server review.
- Unknown Ruby methods `sc_add_notice` (Match) and `sc_actioncard_info` (Game) only log a warning through `ULServer#method_missing`. Rust returns an error. Nothing observable differs beyond the log line.

## Coverage stats
- Defs in scope: 198 (match_controller 41, game_controller 17, matchserver 11, gameserver 5, match 17, channel 20, match_log 16, total_ranking 11, total_duel 6, total_quest 5, total_event 16, total_chara_vote 8, weekly_duel 8, weekly_quest 8, estimation 9).
- Reviewed: 198 (100%).
- Not found in Rust: 41, all classified dead or unreachable: Date::Format::Bag#method_missing, update_room, check_connection, cpu_radder_matching_check, cpu_radder_match_update, cpu_room_update, controller update_count, Match::initialize, room_ai_join, get_players, Channel order_id/destroy_all_list/room_list_count/next_channel, MatchLog match_ok/abort, TotalRanking.included/arrow_cache_delete, TotalDuel start_up, TotalQuest point_avatars, 9 TotalEvent flag-disabled variants, 5 TotalCharaVote methods, 6 Weekly (quest update path, point_avatars, last_ranking), 2 Estimation updaters. `MatchLog#other_avatar_id` is used only by avatar.rb (out of scope).
- Findings: 1 high, 0 medium, 13 low (#3-#15; #10 and #12 unreachable in practice, #11 and #15 LIKELY). #2 was merged into #1.
