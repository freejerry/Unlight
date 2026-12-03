# 01 – Network layer, protocol tables, SRP and Auth (blind review)

Ruby: `app/server/src/{protocol/ulserver.rb, protocol/*server.rb, protocol/command/*.rb, net/srp.rb, net/crypt.rb_orig, unlight.rb, constants/constants.rb, *.rb entry files}`, `script/Perl_xinetd`, plus the model code that the Auth server calls (`model/player.rb` auth part, `model/invite_log.rb`, `Avatar.regist`/`rookie_present`, `PartInventory#equip`).
Rust: `crates/unlight-protocol/{build.rs,src/frame.rs,src/wire.rs,src/lib.rs}`, `crates/unlight-srp/src/lib.rs`, `unlight-server/src/{net.rs,session.rs,main.rs,client.rs,constants.rs,time.rs,lib.rs}`, `services/auth.rs`, `db/{mod.rs,model.rs,cache.rs,regist.rs,player.rs}`, `bin/unlight-flashpolicy.rs`.

I did not read any excluded files. I re-ran `tools/dump_protocol.rb` (it is read-only and prints to stdout). Its output is identical to `protocol/commands.json` once both are put in canonical JSON. I also checked that the JSON has no duplicate command names and no duplicate, keyword or shadowing field names.

---

## 1. Coverage table

Status values: same / DIFF (see the finding number) / dead (not reachable in Ruby) / n/a (Rust-only).

### protocol/ulserver.rb (ULServer)
| Ruby def | Rust | Status |
|---|---|---|
| `self.setup` (l.22) | `net.rs::serve` 191, `spawn_signal_watch` 44 | same, but see F8 (accept error) |
| `post_init` (l.36) | `net.rs::run_conn` 226-258 | same (IP comes from `SocketAddr`; Ruby falls back to "0.0.0.0" on error) |
| `receive_data` (l.57) | `run_conn` 264-287 | DIFF F5, F6 |
| `unbind` (l.64) | `Service::unbind` per service | same |
| `set_session_key` / `clear_session_key` (l.69/74) | `ConnCtx::set_session_key` 107 / `clear_session_key` 111, `frame.rs::Crypt::from_hex` 22 | same pack('H*') logic; DIFF F15 (nil or empty key) |
| `do_command` (l.79) | `run_conn` 269-286 | off-by-one (`>`) is reproduced; error counting is the same; DIFF F5c (nil cmd crash), F6 (keeps going after close), F12 (unrescued logout) |
| `init_revceive_command` (l.101) | – | dead (never called; it refers to an undefined `@command_method`) |
| `send_data` (l.107) | `frame.rs::encode_server_frame` 113 | same (`data.size` equals bytesize here because Strings are forced to ASCII-8BIT) |
| `data2command` (l.124) | `frame.rs::ClientFrameDecoder::next` 84 | DIFF F5 |
| `method_missing` (l.146) | services `bail!("undefined method …")` (for example quest.rs 955-960) | DIFF F7 (log only) |
| `negotiation` (l.153) | `session.rs::Session::negotiation` 121 | DIFF F7b, F13, F15 |
| `login` (l.184) | `session.rs::Session::login` 143 plus each service's `Request::Login` arm | DIFF F9 (pushout timing) |
| `logout` (l.204) | `Service::logout` per service (auth.rs 337) | same |
| `delete_connection` / `regist_connection` (l.214/219) | `session.rs::OnlineList::delete/regist` 66-77, auth.rs 101-115 | DIFF F11 (check_list bookkeeping) |
| `self::exit_server` (l.229) | `serve` 213-222 plus `run_conn` 302-309 | DIFF F22 (minor) |
| `cs_keep_alive` (l.236) | `Request::CsKeepAlive` arm in every service | same |
| `self::set_check_split_list` (l.243) | inlined in `game.rs` 304 and `matching.rs` 566 | same grouping (6-second slices) |
| `self::check_connection` (l.254) | auth.rs 73, `OnlineList::due_this_minute` 93 | same, apart from F11 |
| `self::check_connection_sec` (l.264) | game.rs 304 / 1418-1435, matching.rs 566 / 1604 | same comparison (`<` vs `elapsed() >`); F11 |
| `self::check_db_connection` (l.289) | – | dead (`DB_CONNECT_CHECK = false` in locale_constants.rb_sb) |
| `Date::Format::Bag` patch (l.302-399, 22 defs) | – | dead (only applies on Ruby 1.9.2) |

### protocol/authserver.rb
| Ruby def | Rust (services/auth.rs) | Status |
|---|---|---|
| `self.setup` | `with_user_limit` 63 (`Player::auth_off_all`) | same; F3 (unconditional write) |
| `register` | `Request::Register` 225 | DIFF F14 (lossy text, salt length) |
| `auth_start` | 231 plus `begin_auth` 118 | **DIFF F1** (NULL verifier or salt), F14 |
| `auth_get_matcher` | 248-275 | DIFF F1 (follow-on) |
| `cs_open_social_auth` | 277 plus `begin_auth` | same as auth_start; F1 |
| `cs_open_social_register` | 289 | same as register |
| `cs_reregister` | 300, `Player::reregist` | DIFF F4 |
| `cs_update_invited_user` | 305 (no-op) | same in practice (Ruby's `InviteLog.invite` always returns false because `Player[:name=>self.name]` exists); UNREACHABLE difference |
| `cs_update_tuto_play` | 312 | DIFF F3 (always writes), F7b (empty body) |
| `cert` | `cert` 156 | DIFF F10 (pushout into a dead entry) |
| `pushout` | `push_out` 183 via `Control::PushOut` | same order of sends and DB writes (asynchronous, but it still runs after the new login) |
| `unbind` | `unbind` 345 | DIFF F3, F12 |
| `self::exit_server` | `exit_server` 203, `exit_logs_out=false` | same |

### Other protocol/*server.rb
| Ruby | Rust | Status |
|---|---|---|
| Lobby/Data/Chat/GlobalChat/RaidChat/RaidData/RaidRank `setup`, `unbind`, `online_list` | each service's `new`/`unbind` (lobby.rs 632, data.rs 401, chat.rs 431, global_chat.rs 491, raid_chat.rs 222, raid_data.rs 381, raid_rank.rs 217) | same structure. The extra `online.delete(ctx,None)` when there is no player is F11 |
| Quest/Raid `unbind` (delete_connection, do_logout, `@player=nil`, no close) | quest.rs 1057 / raid.rs 1315 call `logout` (which adds a close and a log line) | same effect |
| Game/Watch/Match `unbind` (delete_connection, logout) | game.rs 1460, watch.rs 1770, matching.rs 1656 | same |
| GameServer `setup` (initialize_CPU_deck, set_check_split_list) | main.rs 120-130 | same |
| MatchServer `setup`, `server_channel`, `exit_server`, `update_login_count`, `check_boot`, `radder_match_update` | matching.rs 418, 462, 1522, 522 | DIFF F21 (exit_server does not look the channel up again); the rest belongs to the matching reviewer |
| ChatServer `channel_in_player/out`, GlobalChat `sending_help_list`, Watch `all_duel_update` | chat.rs / global_chat.rs / watch.rs | delegated to the service reviewers |

### protocol/command/command.rb and the command tables
| Ruby | Rust | Status |
|---|---|---|
| `Command#initialize/init_receive/gen_receve_cmd/type_rec_res` (generated `*_r` readers) | build.rs `gen_enum` decode, wire.rs `Reader` | DIFF F7b (nil field values), F5c |
| `init_send/gen_arg/gen_send_cmd/type_send_res` (generated senders, zlib) | build.rs `send::*`, wire.rs `Writer` (flate2 with the system zlib, default level) | same: u32 prefix for variable-length fields; `int` is always 4 bytes, even when size is 0 or 1; deflate covers everything after the command id |
| `TrueClass/FalseClass/NilClass#to_i` | `Writer::boolean(bool)` | same for bool. Ruby callers that pass an Integer to a Boolean field send the low byte, while Rust can only send 0 or 1 (a call-site issue for the service reviewers) |
| 13 command tables (auth … globalchat) | `protocol/commands.json` → build.rs | same (dump matches the JSON; receive field counts and order match) |

### net/srp.rb (unlight-srp/src/lib.rs)
| Ruby | Rust | Status |
|---|---|---|
| `initialize` (N, g, k, @m) | `Srp::new` 117 | same |
| `get_server_public_key` / `srp_compute_B` | `server_public_key` 182 | same; F1 (a nil verifier is 0 in Rust) |
| `get_session_key` / `srp_compute_server_S` / `srp_compute_u` | `session_key` 201, `compute_u` 188 | same (padding, floor-mod, hex2array quirks) |
| `get_strong_key` / `get_matcher` / `get_cert` / `sha1_hash_hex` / `hex2array` / `array2hex` / `nzero` / `power_modulo` / `srp_compute_k` | 218-230, 97, 71, 92, 112, 106, 136 | same (String#hex emulation checked: sign, 0x, underscores, whitespace) |
| `rand_hex` | `rand_hex` 157 plus `UNLIGHT_SRP_RAND` override in auth.rs 141 | DIFF F13 |
| `get_private_key/get_verifier/srp_compute_x/srp_compute_A/srp_compute_client_S/srp_compute_v` | `private_key/verifier/client_*` | client-side only; not called by the server |
| `power_modulo_old/srp_validate_g/srp_validate_N/bitarray/miller_rabin/witness/prime?` | – | dead (validate_g only runs when g is given; N is never validated) |
| `Array#^` | inline in `Srp::new` 127 | same |

### net/crypt.rb_orig
| `XOR#initialize/encrypt/decrypt`, `None` | `frame.rs::Crypt` | DIFF F16 (the shipped file does not work; Rust implements the Flash client's byte XOR). `encrypt2/encrypt3` are dead |

### model code the Auth server reaches (player.rb, invite_log.rb, avatar.rb)
| Ruby | Rust (db/player.rs, regist.rs) | Status |
|---|---|---|
| `Player.regist` | `regist` 128 | DIFF F14 |
| `Player.reregist` | `reregist` 196 | DIFF F4 |
| `Player#login` | `login` 341 | same (the comeback and random-sale branches are off in the shipped constants; `current_avatar` has no side effects) |
| `Player#logout` / `count_total_time` | `logout` 432 | **DIFF F2** |
| `auth_on / auth_off / pass_failed / update_played_tutorial` | 212/217/250/255 | DIFF F3 |
| `Player.auth_off_all` / `Player.logout_all` | 223 / 237 | same filters (`state >= 2`, `state = 1`) |
| `login? / auth? / penalty?` | 67/71/76 | same, apart from the nil state or penalty case (Ruby raises; defaults make it unreachable) |
| `Player.get_prf_owner_player` | `get_prf_owner_player` 169 | same insert; memcached copy not kept (F20); feeds F1 |
| `InviteLog::invite / check_already_exist? / check_invited?` | regist.rs `invite` 84, `invited` 97 | same where reachable |
| `Player#invite_succeed` | regist.rs `invite_succeed` 116 | DIFF F19 |
| `Avatar.regist` / after_create / `PartInventory#equip/activate` | regist.rs `regist` 150 / `insert_equipped_part` 57 | same with shipped data (starter parts have power_type=0 and duration=0, so `attach` has no effect) |
| `Avatar#rookie_present` | regist.rs `rookie_present` 232 | same with shipped constants (every REGIST_CARD has a ROOKIE chara key) |
| `Model::data_version / version` (Dialogue, CharaCardStory) | db/model.rs 20/12 | same value; DIFF F20 (memcached caching) |

### Entry files, constants, scripts
| Ruby | Rust | Status |
|---|---|---|
| `authentication.rb … watch.rb` (ports, `SV_IP`, timers) | main.rs, constants.rs `ports` | DIFF F17 (ports/startup); timers are the same (60 s, 6 s, 0.3 s, 1 s, with the first tick after one period) |
| constants.rb (ST_*, RG_NG, PN_*, COMMAND_ERROR_MAX, GAME_CHECK_*, AI_PLAYER_ID, MODEL_CACHE_INT, `CACHE.flush_all`, `Sequel.default_timezone=:utc`) | constants.rs, db/cache.rs `flush_all`, time.rs (UTC) | same |
| unlight.rb `puts_obj_count/debug_memory_leak` | – | dead |
| script/Perl_xinetd (`in.flashpolicyd.pl`, xinetd config) | bin/unlight-flashpolicy.rs | DIFF F18 (low) |

---

## 2. Findings

### F1 – HIGH (security, auth): a player row with NULL `verifier` (or NULL `salt`) can be authenticated in Rust without a password. Ruby raises an exception. CONFIRMED
- Ruby `authserver.rb:59-65`:
  ```ruby
  @player.auth_on
  @salt = @player.salt
  @rnd =@@srp.rand_hex
  @c_pub = client_pub_key
  @pub = @@srp.get_server_public_key(@rnd, @player.verifier )   # nil.hex -> NoMethodError
  auth_return(@salt, @pub)
  ```
  `srp.rb:40` `verifier.hex` raises on nil. Nothing is sent and `@pub` stays nil. A later `auth_get_matcher` then raises too (`srp_compute_u(c, nil)` → `nil.length`). Login is impossible.
- Rust `services/auth.rs:138-144`:
  ```rust
  let salt = player.salt.clone().unwrap_or_default();
  let s_pub = self.srp.server_public_key(&rnd, player.verifier.as_deref().unwrap_or(""));
  ctx.send(send::auth_return(&salt, &s_pub));
  ```
  `ruby_hex("")` = 0, so v = 0. Then `session_key` gives S = (A·0^u)^b mod N = 0, so S = "0" and `strong_key = sha1_hash_hex("0")`. A client can work out the matcher from public values only (A, B, name, salt), so `cert` → `player.login` succeeds.
- Scenario: `Player.get_prf_owner_player` (Rust `db/player.rs:176-178` inserts `name='prf_owner', role=ROLE_ADMIN` with **no verifier**) and Ruby's `get_cpu_player` ("CPU" row) create rows with NULL verifier. In Rust anyone can send `auth_start("prf_owner", A)` followed by the computed matcher and get logged in as an admin (for example, the Quest `cs_debug_code` admin path). In Ruby the same request raises and nothing is sent. A NULL `salt` likewise makes Ruby raise inside `auth_return` (`nil.bytesize`), while Rust sends "".
- Confidence: high.

### F2 – MEDIUM: `Player#logout` `total_time` is truncated to an integer in Rust; Ruby keeps the Float. CONFIRMED (value); the decode failure is LIKELY
- Ruby `player.rb:269-273`: `self.total_time += (self.logout_at-self.login_at)`. Time − Time is a Float with microseconds, and `save_changes` stores it. In SQLite (STORE_TYPE :sqlite3) a non-integral value in an INTEGER-affinity column is stored as REAL, so the fractions accumulate.
- Rust `db/player.rs:446-447`:
  ```rust
  let secs = (now - login_at).num_microseconds().unwrap_or(0) as f64 / 1e6;
  self.total_time = Some((self.total_time.unwrap_or(0) as f64 + secs) as i64);
  ```
- Scenario: every logout. The DB value differs (`1234.567891` vs `1234`), and truncation compounds over many sessions. Also, `Player.total_time: Option<i64>` decoded by sqlx-sqlite from a REAL cell (any row last written by Ruby) is very likely a type-mismatch error. Every `Player::find`/`find_by_name` for that player would then fail, so auth and negotiation fail.

### F3 – MEDIUM: Sequel `save_changes` no-op semantics are not reproduced. `auth_off`, `auth_on`, `pass_failed`, `update_played_tutorial` and `reregist` always write the in-memory column plus `updated_at`. CONFIRMED (code); the scenario is LIKELY
- Ruby `player.rb:275-283`: `self.state &= ~ST_AUTH; self.save_changes`. If the value did not change, Sequel does not mark the column, `save_changes` does nothing, and neither `state` nor `updated_at` is written.
- Rust `db/player.rs:103-114, 217-220`: `save_ints` always runs `UPDATE players SET state = ?, updated_at = ?` with the possibly stale in-memory state. (`same_ip_check` at 117 does emulate the no-op, which shows the gap is not deliberate.)
- Scenario (Auth `unbind`, `auth.rs:345-350`): after a successful login the in-memory state is 1. Suppose another Auth connection has meanwhile run `auth_start` for the same player and then dropped, so its unbind logged the player out (DB state 0). When the first connection now closes, Ruby's `auth_off` is a no-op and `logout` refreshes, sees `login?` is false and does nothing. Rust writes `state=1`, then `logout` refreshes, sees the player logged in, adds `total_time += now - login_at` again and overwrites `logout_at`. The same pattern applies to repeated wrong passwords (`pass_failed` bumps `updated_at` each time) and to an unchanged tutorial value.

### F4 – MEDIUM: `Player.reregist` (`cs_reregister`) skips Sequel validations. CONFIRMED (code)
- Ruby `player.rb:107-117`: `pl.salt = salt; … pl.save_changes`. The save runs the `validates` block (`length_of :salt, :minimum=>8`, `uniqueness_of :name`). With a salt under 8 characters, `Sequel::ValidationFailed` is raised (raise_on_save_failure defaults to true) and nothing is stored.
- Rust `db/player.rs:196-210`: plain `UPDATE players SET email, salt, verifier, updated_at`.
- Scenario: `cs_reregister("user", "abc", verifier, 0)`. Ruby leaves the row unchanged; Rust stores salt "abc". In Ruby, any row with a salt shorter than 8 would also make every later `auth_on`/`auth_off`/`pass_failed`/`login` save raise (validations run on every save), so that player could never authenticate. In Rust they can.

### F5 – MEDIUM: client frame parsing differs from `data2command`. CONFIRMED (code)
- Ruby `ulserver.rb:57-60, 124-144` parses each `receive_data` chunk on its own, with no reassembly:
  ```ruby
  len = data[i,2].unpack("n*")[0]
  len = d_size if len == 0||len ==nil
  if data[i+len+2] == "\n"
    d = @crypt.decrypt(data[i+2,len])
    a << [d[0,2].unpack('n')[0], d[2..-1]]
  end
  i += (len+3)
  ```
- Rust `frame.rs:84-109` buffers across reads (`ClientFrameDecoder` keeps leftovers) and decrypts one command at a time with the current crypt (`net.rs:269`).
- Differences:
  - (a) A command split across two TCP reads is dropped by Ruby, and the next chunk is misparsed from the middle of the frame. Rust accepts it.
  - (b) A malformed length makes Ruby lose only the rest of that chunk and resynchronise at the next read. Rust waits for `len+3` bytes and swallows the following valid commands.
  - (c) **A 1-byte payload** (`"\x00\x01X\n"`) gives Ruby `cmd[0] = nil`, and `nil > @func_list.size` (`ulserver.rb:81`) raises outside the `begin/rescue`. There is no `EM.error_handler` in any entry file, so the exception leaves `EM.run` and the whole server process exits. Rust silently skips the frame (`payload.len() < 2 → continue`).
  - (d) Ruby decrypts every frame of a chunk with the crypt in force when the chunk arrived. Rust applies a key set by `negotiation` to later commands in the same chunk.
- Severity: (a) is medium (normal play with large client messages or segmenting networks); (c) is medium (any client can crash a Ruby server, which Rust does not reproduce); (b) and (d) are low.

### F6 – LOW: behaviour after `close_connection` within one chunk. LIKELY
- Ruby: `do_command` keeps shifting `@command_list` after `logout`, the `negotiation` failure or `login_fail` closes the connection (`ulserver.rb:80-97`). Later commands of the same chunk still run, for example a `login` after a failed `negotiation` with `@player` set to a non-logged-in player would `regist_connection` and `do_login`. EventMachine's `close_connection` (not after-writing) also discards everything queued during that callback, including replies to earlier commands of the same chunk.
- Rust `net.rs:282-285`: `ctx.flush()` after each command, then `if ctx.closing { break 'conn; }`. Replies to earlier commands in the chunk are delivered and later commands are dropped.

### F7 – LOW: truncated or undersized fields. Ruby calls the handler with nil; Rust drops the command
- Ruby generated reader (`command.rb:81, 98-102`): `x = data[pos,4].unpack('N')[0]` gives **nil** (not an exception) when 0–3 bytes remain; `char` on "" gives nil; `Boolean` on "" gives true.
- Rust `wire.rs:121-135`: `if b.len() < 4 { return Err(DecodeError::Truncated) }`, and `char` likewise.
- Concrete cases:
  - (a) Quest `cs_select_game_session` has `["id", :int, 1]`. Ruby always passes nil, `method_missing` logs a WARN and nothing else happens. Rust logs a decode/"undefined method" error at error level (log-only difference).
  - (b) **F7b:** `negotiation` with a body under 4 bytes. Ruby runs `Player[nil]` → nil → `close_connection`. Rust gets a decode error and **leaves the connection open**.
  - (c) `register` / `cs_update_tuto_play` without the trailing int or char: Ruby stores `server_type`/`tutorial = NULL`; Rust ignores the command.
- Undefined handler methods: Ruby `method_missing` (`ulserver.rb:146`) logs WARN and returns nil, while Rust `bail!`s (error log). This is log-only here, but Ruby's `method_missing` also silently swallows any call to an undefined method on the connection object inside controllers. Service reviewers should watch for that.

### F8 – MEDIUM: an accept error stops the Rust server process. CONFIRMED (code)
- Rust `net.rs:199-200`: `accepted = listener.accept() => { let (stream, addr) = accepted?;` → `serve` returns `Err` → `main` exits (`main.rs` `serve(...).await?`).
- Ruby: EventMachine handles accept failures internally and keeps serving (`EM.set_descriptor_table_size(10000)`).
- Scenario: the fd limit is reached (ulimit 1024 with many clients) or `ECONNABORTED`. Rust stops the service; Ruby only fails that single connection.

### F9 – MEDIUM: the pushout from `ULServer#login` runs synchronously in Ruby and asynchronously in Rust. LIKELY
- Ruby `ulserver.rb:187-195`: `pushout` (for example `quest_controller.rb:509-511`: `online_list[id].player.logout(true); online_list[id].logout` → the old connection's `do_logout` with its DB writes) completes **before** `regist_connection`, `login_cert` and the new `do_login`.
- Rust (`quest.rs:895-906`, `lobby.rs:440-449`, and the same pattern elsewhere): `self.online.delete_player(id); let _ = tx.send(Control::PushOut);`, then it immediately registers and runs `do_login`. The old connection's logout runs later in its own task.
- Scenario: double login on Quest or Lobby. The old session's `do_logout` (quest state reset, avatar saves) can land after the new session loaded and sent its avatar/quest state, so stale data reaches the client or the DB. This needs per-service confirmation.

### F10 – LOW: Auth `cert` when `@@online_list[id]` is a dead or player-less connection
- Ruby `authserver.rb:177-183, 187-191`: `@@online_list[@player.id].player.logout(true)` raises NoMethodError if that entry's `@player` is nil (left over after a same-connection re-auth self-pushout). The exception aborts `cert` before `regist_connection`, so the new connection is never registered and gets no keep-alive.
- Rust `auth.rs:168-178`: sends `PushOut` to that sender (it is ignored if the connection is dead) and always registers.

### F11 – LOW: `@@check_list` / `@@online_list` bookkeeping
- Ruby never removes a connection whose `@player` is nil at unbind (all `unbind`s are guarded by `if @player`, and Auth's pushout sets `player = nil`). A connection that registers twice in different minutes sits in two minute lists. Ruby keeps sending `sc_keep_alive` to such entries, including Game/Match `check_connection_sec`, where `s.unbind` does nothing for player-less connections.
- Rust's `OnlineList::regist` overwrites per connection id, and every `unbind` calls `online.delete(ctx, None)` (for example `lobby.rs:636`, `auth.rs:361`).
- The visible effect is fewer keep-alive packets and log lines in Rust.

### F12 – LOW: exception scope on unbind and logout
- Ruby Auth `unbind` (`authserver.rb:198-207`): if `auth_off` raises, `logout` **and** `delete_connection` are skipped. Rust `auth.rs:347-358` still runs `delete_connection`.
- Ruby `do_command` calls `logout` on ErrorMAX outside `rescue` (`ulserver.rb:84-87`), so an exception in `do_logout` would crash the reactor. Rust swallows it.

### F13 – LOW: different randomness sources
- Ruby `srp.rb:63-70`: `rand_hex = SHA1(Time.now.to_s + rand(1000).to_s + "takuramakuran")`. Ruby `negotiation` uses `rand(10000).to_s` (`ulserver.rb:162`). Both draw from the global Kernel#rand (MT) stream that game code also uses.
- Rust: `rand::thread_rng` 20 random bytes (`unlight-srp/src/lib.rs:157-161`), `gen_range(0..10000)` (`session.rs:127`), and an env override `UNLIGHT_SRP_RAND` that fixes the SRP secret (`auth.rs:141`). If that variable is set in production, every auth reuses the same b.
- In Rust, connections do not advance any Ruby-equivalent RNG stream.

### F14 – LOW: received strings go through lossy UTF-8 (`player.rs:54` `text()`); character vs byte counts
- Ruby works on raw ASCII-8BIT bytes: names in `Player[:name=>name]`, `salt` length validation (`v.size` on a binary string counts bytes), and SRP padding (`nlen - ahex.length`).
- Rust replaces invalid sequences with U+FFFD (3 bytes) and validates `salt.chars().count() < 8` (`player.rs:141`).
- Scenarios: `register` with the salt "あいう" (9 bytes, 3 characters) is accepted by Ruby and rejected by Rust with RG_NG_SALT. A name containing invalid UTF-8 is stored and looked up differently. A client public key containing invalid bytes changes the SRP `u` padding.

### F15 – LOW: NULL or empty session key
- Ruby `negotiation` → `Crypt::XOR.new(nil)` → `[nil].pack('H*')` raises TypeError (rescued). No `nego_cert` is sent, `@nego_crypt` stays set and the crypt does not change. With an empty key, Ruby XOR would raise ZeroDivisionError (`i % 0`).
- Rust `session.rs:128` `unwrap_or("")` → `Crypt` with an empty key, which `apply` treats as identity (`frame.rs:32`), so `nego_cert` is sent unencrypted.

### F16 – LOW/INFO: `net/crypt.rb_orig` as shipped does not work
- `encrypt` returns an Array (`des_a`). `send_data` does `d << @crypt.encrypt(data)` (String << Array raises TypeError), and `data2command` calls `d[0,2].unpack` on an Array (NoMethodError).
- The deployed `crypt.rb` is gitignored. Rust implements a byte-wise XOR identical to the Flash client's `Crypt.as`. This is only a difference if the shipped `_orig` file is taken as the reference.

### F17 – LOW: ports and startup
- Ruby: most entry files only define `SV_PORT` inside `opt.on('-p')`, so starting without `-p` raises NameError. `quest.rb`/`raid.rb`'s `SV_PORT = 12005 unless SV_PORT` raises too. `quest.rb`, `raid.rb` and `authentication.rb` also use OptionParser without `require 'optparse'`.
- The bin/ scripts pass data 12032, game 12008, chat 12012, match 12018; Rust's defaults (`constants.rs:256-270`) are 12003, 12004, 12010, 12016.
- Ruby Auth/Chat/GlobalChat/RaidChat/RaidData/RaidRank shell out to `wget ipcheck.ieserver.net` at startup (log only). Rust does not.
- `login_cert` keys: Ruby reads `script/constdata_keys.rb`; Rust reads env vars and defaults to "".

### F18 – LOW: flash policy server
- xinetd runs `in.flashpolicyd.pl` per connection: it re-reads and re-validates the file for each request, the xinetd config has `cps = 100 3`, and the service is IPv4 only.
- Rust (`bin/unlight-flashpolicy.rs:29-31`) reads the file once at startup and has no rate limit. Request handling (read up to NUL, exact match, close) is the same.

### F19 – LOW: `Player#invite_succeed` and inviters without an avatar. LIKELY
- Ruby `player.rb:526-547`: `if pl&&pl.current_avatar&&i.invited == false`. `current_avatar` returns an unsaved `Avatar.new` when the inviter has no avatar, so Ruby goes ahead. It runs `get_item` and `write_notice` on that unsaved avatar, which inserts owner-less items and then raises. The raise aborts the rest of `Avatar.regist`, including the new avatar's own invite presents and notices.
- Rust `regist.rs:120`: `let Some(avatar_id) = first_avatar(pool, inviter).await? else { continue };` skips that inviter and does not mark the log invited.

### F20 – LOW: memcached and Sequel caching not reproduced
- `Dialogue/CharaCardStory.data_version` stay cached forever in `CACHE` until a model save (Ruby `model/dialogue.rb:52`). The models use `plugin :caching` (CharaCardStory TTL 1200 s). `Player.get_prf_owner_player` is cached forever.
- Rust (`db/model.rs:20`, `player.rs:169`) always reads the DB. This differs only when rows change outside the Sequel models while a server runs.

### F21 – LOW: `MatchServer.exit_server`
- Ruby `matchserver.rb:62-66`: `self::server_channel.shut_down` looks the channel up again (and boots it) if it was nil at startup.
- Rust `matching.rs:1524` bails with "undefined method `shut_down'" when the channel was not loaded. This only matters if the channel row was added after startup.

### F22 – LOW: SIGTERM logout set
- Ruby `ulserver.rb:230` logs out only `@@online_list` values. Rust `net.rs:304-306` calls `service.logout` on **every** connection when `exit_logs_out()` is true. Connections that negotiated but were not registered get `do_logout` through `logout` rather than through `unbind`. The effect is mostly the same.

### Checked and found identical
Wire framing lengths. The u16 receive prefix vs u32 send prefix. `int` always 4 bytes on send. Zlib default level with the system libz. `pack('H*')` nibble rules. The XOR offset restarts for each message. Command ids and field order for all 13 tables, verified by re-dumping. SRP k, @m, u padding, hex2array odd-nibble quirk, floor-mod with negatives. RG_NG/ST/PN constants. `auth_off_all` and `logout_all` filters. `Player#login` column set. `logout` refresh, pushout flag and `login_at ← created_at`. Timezone handling: `Sequel.default_timezone=:utc` matches Rust UTC. Keep-alive slice math. `COMMAND_ERROR_MAX` counting, including the `>` off-by-one.

---

## 3. Coverage stats
- Ruby defs in scope: 202 in total.
  - ulserver.rb: 21 live + 22 dead (Date patch).
  - authserver.rb: 13.
  - other *server.rb: 50.
  - command.rb: 13 (plus generated readers/senders for 13 tables × (receive+send) commands, verified through the dump).
  - srp.rb: 31 (30 + Array#^).
  - crypt.rb_orig: 7.
  - unlight.rb: 2.
  - Model code reached from Auth: player.rb 17, invite_log.rb 3, avatar.rb 2 (regist, rookie_present), part_inventory.rb 2 (equip, activate), dialogue/chara_card_story `data_version`/`version` 4.
  - Entry files and Perl script: no defs, reviewed as top-level code.
- Reviewed: 202/202 (100 %). Service-specific controller methods reached through `pushout`/`do_login` were only checked at the ULServer boundary.
- Not found in Rust: 39, all dead or client-only:
  - 22 Date patch, `init_revceive_command`, `check_db_connection`, `debug_memory_leak`, `puts_obj_count`, `crypt#encrypt2/encrypt3`.
  - SRP primality and validation helpers (7) and client-side SRP (6), which Rust has only as test helpers.
- Reachable defs with no Rust counterpart: none.
- Findings: 1 high (F1), 6 medium (F2, F3, F4, F5 (which includes the F5c server-crash case), F8, F9), and 15 low (F6, F7, F10-F22).
