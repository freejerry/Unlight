# Round 33 / A: string encoding of client and DB strings (blind sweep, Ruby 2.7.8 checks)

Scope: every String field the client sends (all 13 servers; I listed them from `RECEIVE_COMMANDS` in protocol/command/*command.rb), plus every place where a DB string is compared, assigned, measured, split, gsub'd or put into SQL or a memcache key.

Reference behaviour: I checked library and language behaviour by running Ruby 2.7.8 with sequel-4.49.0 and sqlite3-1.3.13 (scratchpad gemhome). The scripts are in `r33/enc/`:
- `t2.rb`: String ops on invalid UTF-8.
- `sq1.rb`, `sq2.rb`, `sq3.rb`: Sequel literal, change detection and `==`.
- `srp1.rb`, `srp2.rb`: SRP matcher.
- `gs.rb`: gsub replacement escapes.

Facts used below (all executed):
- Packet strings are ASCII-8BIT. They are slices of the decrypted buffer (command.rb:79-81).
- SQLite TEXT comes back tagged UTF-8 even when it holds invalid bytes. `valid_encoding?` is then false.
- `"ひみつ" == "ひみつ".b` is **false**. Two strings with the same non-ASCII bytes compare equal only when both are ASCII-only or both have the same encoding.
- A Sequel literal of a UTF-8-tagged invalid string raises `ArgumentError: invalid byte sequence in UTF-8`, which reaches the caller as `Sequel::DatabaseError` on save. A binary invalid string does not raise.
- If one statement literalizes a non-ASCII binary string together with a non-ASCII UTF-8 string, it raises `Encoding::CompatibilityError`.
- On a UTF-8 string with invalid bytes, these raise ArgumentError: `split` (string or regexp), `=~`, `gsub(regexp)`, `count`, `delete`, `scan`, `tr`, `squeeze`. These do not raise: `gsub(String, …)`, `+`, interpolation, `join`, `index`, `include?`, `length` (each invalid byte counts as one char).
- In `gsub(String, String)` the replacement is still parsed for `\0 \& \' \` \\ \1-\9 \k<name>`. `\k<…>` with an unknown name raises IndexError. A malformed `\k<x` raises RuntimeError.
- None of the server's log format literals contains non-ASCII (`grep -P` over controller/protocol/model/rule/constants). So interpolating a client string into a log raises only when another interpolated value is non-ASCII UTF-8.
- `#{@avatar}` in the Data/RaidData `cs_get_profound` logs is `Object#to_s`. Sequel defines only `inspect`, so no name is interpolated and no CompatibilityError can occur there.

## (A) Sites and verdicts

| # | Ruby site | What happens to the string | Rust | Verdict |
|---|---|---|---|---|
| 1 | authserver.rb:30 `register` → player.rb:85 `Player.regist` | new row; uniqueness literal of the binary name; `length_of :salt` counts bytes | auth.rs:265 (salt_len bytes), player.rs:258 | same. Invalid UTF-8 email/salt/verifier are still bound in mapped form (r2/r4 N4 family, known, open) |
| 2 | authserver.rb:45 `Player[:name=>name]` | binary literal, byte compare | player.rs:165 `CAST(raw AS TEXT)` | same |
| 3 | authserver.rb:60-65 `@salt = @player.salt; auth_return(@salt, …)` | the sender's `force_encoding("ASCII-8BIT")` turns `@salt` (and `@player.salt`) binary, so `get_matcher` later works on bytes, not chars | srp matcher hashes bytes | same. I checked that a UTF-8 non-ASCII salt *would* give a different char-wise matcher (srp1.rb), but the send mutation makes it binary first |
| 4 | srp.rb:55/75 `get_matcher`, `srp_compute_u`, `get_cert` with `@c_pub` | binary client key: concatenation and `hex2array` work on its bytes | auth.rs:275 `text(&client_pub_key)` → mapped String hashed | **DIFF B33A-4** (invalid UTF-8 only) |
| 5 | authserver.rb:84 `matcher == m` | ASCII | byte compare | same |
| 6 | player.rb:107 `Player.reregist` (`pl.salt = salt; save_changes`) | binary vs UTF-8 change detection | player.rs:347 text compare | r2/01 F4 residual: **STILL OPEN**, not re-reported |
| 7 | authserver.rb:151 / data_controller.rb:73 `users.split(",")`, `Player.filter(:name=>u)` | binary, byte literal | auth.rs:352, social.rs | same (r30 C log-only note stands) |
| 8 | chat `login` `@nego_crypt == crypted_sign` | US-ASCII vs ASCII-8BIT | session.rs byte compare | same |
| 9 | chat_controller.rb:18-53 `msg.force_encoding("UTF-8")`, `"#{@avatar_name}:#{msg}"` | both UTF-8, no raise even for invalid bytes | chat.rs:173 `line` raw bytes | same |
| 10 | chat_controller.rb:60 audience log `… #{msg} : #{@watch_room_id}` | CompatibilityError when (name or msg) and room id are both non-ASCII | chat.rs:378 emulates it | same |
| 11 | chat_controller.rb:128-145 `room_id != ""`, Hash keyed by binary room ids | binary keys only | chat.rs `Key::Room(Vec<u8>)` | same |
| 12 | data_controller.rb:57/65 `invite_friend(uid)`, `send_comeback_friend(uid)` | binary literal | social.rs:165-205 raw + CAST | same |
| 13 | data_controller.rb:91 `Player.filter(:name=>uid)` | binary literal | same pattern | same |
| 14 | data_controller.rb:156 `Sequel.like(:name,"#{avatar_name}%")` | binary pattern | search_by_name_prefix (X'..') | same |
| 15 | data/raid_data `cs_get_profound(hash)` | `profound_hash` literal; log `#{@avatar}` = Object#to_s | data.rs:421, raid_data.rs:212 | same |
| 16 | game_controller.rb:18 / watch_controller.rb:24 `MatchLog::get_cache(uid)`, `"watch_duel:#{key}"` | binary key bytes | same bytes | same |
| 17 | `cs_*_done(card_events, chara_events)` | unused | ignored | same |
| 18 | global_chat_controller.rb:50 `@@help_key_list.include?(key)`, `"global_chat_help_list:#{key}"`, `sc_send_help(key,name,help)` | all keys binary, so byte compares; Dalli `length` = bytes | global_chat.rs rawstr | same |
| 19 | avatar.rb:1136 `update_deck_name` (B30-2) | `[]=`: binary vs UTF-8 non-ASCII → changed | live_avatar.rs:415 `same = eq && (ascii \|\| name_bin)`, `name_bin` reset on reload | **FIXED, verified** |
| 20 | avatar.rb:165 `Avatar.regist(name, …)` | new row; binary literal | regist.rs:214-224 raw + CAST | same |
| 21 | avatar.rb:327 `name.match(/_rename$/)` | ASCII regexp on binary, no raise; `$` also matches before `\n` (checked) | lobby.rs:416 split on `\n` | same |
| 22 | lobby `cs_request_combine`, `cs_create_avatar` parts/cards `split(",")`/`to_i` | binary | ruby_split / split_ints | same |
| 23 | avatar.rb:4686/4714 `Hash[*args.split(",")]`, `arg_set[a.last]` | binary keys looked up with UTF-8 `a.last`. The hashes are equal because the keys are ASCII digits | lobby.rs check_pairs | same |
| 24 | event_serial.rb:67 `filter(:serial=>serial)` | binary literal | live_avatar_money.rs:222 | same for valid UTF-8 serials |
| 25 | event_serial.rb:71 `es.pass == pass` | UTF-8 (DB) vs binary (packet): false for non-ASCII | live_avatar_money.rs:229 text compare | **DIFF B33A-2** |
| 26 | infection_collabo_serial.rb:88-189 `gsub`, `length`, `[]`, `hex` | binary, so all in bytes | live_avatar_money.rs:317 works on raw bytes | same |
| 27 | match.rb:18/198-214 room `@name`; `room_info` forces UTF-8 before `join`; `MatchLog::create_room(@match.name)` | no mixed join | matching.rs:655 raw bytes, CAST | same |
| 28 | match_controller.rb:777/829 `room_list[room_id]` | server ids are ASCII hex | matching.rs map lookup | same |
| 29 | quest `cs_set_quest_log` | no handler (NoMethodError) | quest.rs:1141 bail | same |
| 30 | profound_comment.rb:53-55 `pc.name = a_name` (DB UTF-8), `pc.comment = comment.force_encoding("UTF-8")`; `pc.save` | literal of a UTF-8-tagged invalid comment **or name** raises | raid_chat.rs:219 checks the comment only | **DIFF B33A-3** |
| 31 | raid_controller.rb:468 `ProfoundLog::set_damage(…, @avatar.name, …, boss_name)` | literal of an invalid UTF-8 name raises | profound.rs:1811 binds the mapped `&str` | DIFF, same family as B33A-3 (LIKELY) |
| 32 | avatar.rb:1967, profound_inventory.rb:339-408, avatar.rb:4851 (notices that embed another avatar's name) | notice `save_changes` literal raises for an invalid UTF-8 name | live_avatar_profound.rs:223 → achievement.rs:2171 binds the mapped body | DIFF, same family (LIKELY, see B33A-3 notes) |
| 33 | duel_controller.rb:506/639/1187-1213/1313/1323, watch_controller.rb:930/940: `DUEL_NAME_WATCH.gsub("__NAME__", avatar_names[k].force_encoding("UTF-8"))` | replacement escapes parsed; `\k<…>` raises | duel_ctrl.rs:274, watch.rs:1221 `str::replace` | **DIFF B33A-1** |
| 34 | passive_skill.rb:99 `caption.gsub("__NAME__", name.delete("+"))`, feat.rb:202 `gsub("__CONDITION__", cap_str)` | same replacement-escape rule | not traced | operator data only; residual (C) |
| 35 | ranking `w.name = Avatar[..].name`, `r.name = a_name; r.save`; invite `InviteLog::invite(p_id, self.name)` | UTF-8 vs UTF-8; an invalid name raises at the literal | ranking_update.rs:165/173, regist.rs:89/103 utf8_literal_check | same |
| 36 | Avatar `uniqueness_of :name` on every save | literal raises for invalid UTF-8 | db/mod.rs:257 avatar_name_check | same |
| 37 | avatar_notice.rb:65-136 `self.body = …join("\|").force_encoding("UTF-8"); save_changes` | UTF-8 on both sides, so change detection is by bytes | live_avatar.rs:720 `old != body` | same |
| 38 | Sender `force_encoding("ASCII-8BIT")` on retained objects | r7 A3 table | — | not re-reported. I spot-checked the Raid boss names (`set_message_str_data` builds fresh strings) and `room_info_str` |
| 39 | Length/size: data_controller ranking `ret.size > 1`, raid_rank, `length_of :salt` on loaded rows | UTF-8 chars | data.rs:383/389, raid_rank.rs:100, player.rs:218 `chars().count()` | same. Neither side limits the length of client strings |
| 40 | memcache keys built from strings: `global_chat_help_list:`, `watch_duel(_command):`, `quickmatch_pair:` | binary or ASCII, so Dalli `length` equals bytes | cache.rs:188-204 | same |
| 41 | `String#split` on DB strings that hold invalid UTF-8 (notice bodies, scenario) | raises | notice body is read as `String` (decode error) | only reachable after #32 already differs; residual |

## (B) Findings (client-reachable first)

### B33A-1 (medium, CONFIRMED raise and text; normal client): an avatar name with a backslash sequence changes, or crashes, the watch/audience message. Rust copies the name literally.

- **Ruby**, duel_controller.rb:506 (and 639, 1187, 1190, 1193, 1207, 1210, 1213, 1313, 1323) and watch_controller.rb:930/940:
  ```ruby
  audience_str_data = [DUEL_MSGDLG_INITIATIVE,DUEL_NAME_WATCH.gsub("__NAME__",target.avatar_names[target.initi[0]].force_encoding("UTF-8"))] if target&&target.avatar_names
  ```
  - `DUEL_NAME_WATCH = "__NAME__さん"` (locale_constants.rb_sb:149).
  - In `gsub(String, String)`, Ruby still interprets backslash sequences in the *replacement* string.
- **Rust**, duel_ctrl.rs:272-275 and watch.rs:1221:
  ```rust
  js(DUEL_NAME_WATCH.replace("__NAME__", &w.duel.avatar_names[k]))
  ```
- **Results** (gs.rb, Ruby 2.7.8):

  | avatar name | Ruby | Rust |
  |---|---|---|
  | `ab\0c` | `ab__NAME__cさん` | `ab\0cさん` |
  | `x\&` | `x__NAME__さん` | `x\&さん` |
  | `\'end` | `さんendさん` | `\'endさん` |
  | `a\\b` | `a\bさん` | `a\\bさん` |
  | `名前\9` | `名前さん` | `名前\9さん` |
  | `\k<>` | **IndexError** (undefined group name reference) | `\k<>さん` |
  | `\k<x>` | **IndexError** | `\k<x>さん` |
  | `\k<x` | **RuntimeError** (invalid group name reference format) | `\k<xさん` |

- **Reachability.** The official client allows these names:
  - NameInput.as:129 is `restrict = "^ 　\","`. Only space, ideographic space, `"` and `,` are blocked, so `\`, `<`, `>`, `&`, `'` and digits can be typed.
  - The server's `Avatar.name_check` only rejects `_rename$`.
- **Scenario.** Avatar "Ken\k<>" plays a PvP duel on the Game server.
  - `avatar_names` is set in every PvP duel, and the audience string is built whether or not anyone is watching (r7 N1 established this).
  - Each time Ken wins initiative, `duel_determine_move_phase_handler` raises IndexError at line 506, after it has already sent `sc_duel_determine_move_phase` and the distance message.
  - The same happens in the battle-result handler (639), in Ken's trap handlers (1187-1213) and in the buff-on handlers (1313/1323).
  - event.rb's listener loop has no rescue. The exception therefore leaves the duel step: the remaining finish listeners (the opponent's controller, `set_cache_act_command`) and the rest of the step are skipped. The duel LIKELY stalls or desyncs.
  - Rust carries on normally.
- **Ordinary names.** With a name like `a\0`, the watch cache and every watcher see different text (`a__NAME__さん` in Ruby vs `a\0さん` in Rust).
- The same rule applies on the Watch server's replay (watch_controller.rb:930/940 vs watch.rs:1221).

### B33A-2 (low–medium, CONFIRMED; needs operator data, then the normal client is enough): `EventSerial::check` never accepts a non-ASCII password in Ruby; Rust accepts it

- **Ruby**, event_serial.rb:67-75:
  ```ruby
  es = ess.first if ess.size>0
  if es && es.state == STATE_OK  && (es.pass == pass || es.pass == "pass")
  ```
  - `es.pass` is UTF-8 (SQLite TEXT). `pass` is the ASCII-8BIT packet String.
  - sq3.rb: `[UTF-8, ASCII-8BIT, bytes_equal=true, es.pass == pass → false]`.
- **Rust**, live_avatar_money.rs:229:
  ```rust
  if state != Some(EVENT_SERIAL_STATE_OK) || !(p.as_deref() == Some(pass) || p.as_deref() == Some("pass")) {
  ```
  This is a text compare, so the bytes match.
- **Scenario.** An operator issues serial `ABCD` with `pass = 'ひみつ'`. The player types `ABCD` / `ひみつ` in the serial panel (the password TextInput in SerialInputPanel.as has no `restrict`).
  - **Ruby:** `sc_error_no(ERROR_EVENT_SERIAL_CODE)`, and `serial_error:<uid>` is incremented (set to 1 with a 120 s TTL). The serial stays STATE_OK.
  - **Rust:** `UPDATE event_serials SET state = 1`, the items are granted and `sc_serial_code_success(name)` is sent.
- ASCII passwords, and rows whose password is the default `"pass"`, behave the same.

### B33A-3 (low, CONFIRMED; modified client): `cs_set_comment` from an avatar whose stored name is not valid UTF-8. Ruby's INSERT raises; Rust stores the comment and answers

- **Ruby**, profound_comment.rb:48-56:
  ```ruby
  pc.name        = a_name            # @avatar.name, read from SQLite → UTF-8 tag
  pc.comment     = comment.force_encoding("UTF-8")
  pc.save
  ```
  - sq2.rb: an avatar row created from the binary name `"\xFF\xFEab"` (exactly what `Avatar.regist` does with the packet string) is read back as UTF-8 with `valid_encoding? == false`.
  - `pc.save` raises `Sequel::DatabaseError: ArgumentError: invalid byte sequence in UTF-8`, and `rows=0`.
  - Nothing is cached and `sc_update_comment` is not sent.
- **Rust**, raid_chat.rs:216-222 checks only the comment:
  ```rust
  std::str::from_utf8(&comment).map_err(|_| anyhow::anyhow!("invalid byte sequence in UTF-8"))?;
  ...
  profound::set_comment(pool, prf_id.map(i64::from), av.id, av.name.as_deref(), &comment).await?;
  ```
  - profound.rs:1989-2013 checks the name only for NUL, then INSERTs `CAST(raw(name) AS TEXT)`.
  - It appends to `prf_comment_<id>` and `send_comments` replies.
- **Scenario.**
  1. A modified client creates its avatar with the name bytes `FF FE 61 62`. Both versions store it (Ruby's later `rookie_present` save raises, but the row exists).
  2. It logs in to RaidChat (whose login saves no avatar) and sends `cs_set_comment(prf_id=5, "hi", 0)`.
  3. Ruby: no row and no packet. Rust: a `profound_comments` row, `sc_update_comment(5, "\xFF\xFEab:hi", id)` to the sender, and the comment is visible to everyone who later requests prf 5.
- **Same family**, with less certain reachability (LIKELY):
  - `ProfoundLog::set_damage(…, @avatar.name, …)` on the Raid server. Rust profound.rs:1811 binds the *mapped* name (U+10FFxx bytes), with no UTF-8 check.
  - Notices that embed another avatar's name:
    - `set_new_prf_inv_notice` (owner name; live_avatar_profound.rs:223 → write_notice binds the mapped body);
    - the profound reward and ranking notices;
    - `send_quest`.
  - In each case Ruby raises at the notice/log `save` and Rust writes a row holding the mapped characters. In Ruby, the earlier avatar saves of that flow (`uniqueness_of :name`, mirrored by Rust's `avatar_name_check`) usually raise first, so I did not establish a full path for these.
- **Fix shape:** call `crate::db::utf8_literal_check` on the avatar name before the comment INSERT, and likewise at the other INSERT/UPDATE sites that take a name loaded from the DB.

### B33A-4 (low, CONFIRMED; modified client): SRP with a client public key that holds invalid UTF-8. Ruby hashes the raw bytes; Rust hashes the rawstr-mapped bytes

- **Ruby**, srp.rb:55 and authserver.rb:62:
  ```ruby
  sha1_hash_hex(array2hex(@m)+Digest::SHA1.hexdigest(username)+salt+c_p_key+s_p_key+strong_key)
  ```
  - `c_p_key` is the binary packet String, so `hex2array` and `nlen - ahex.length` see each byte once.
- **Rust**, auth.rs:275 and unlight-srp lib.rs:189-226:
  - `c_pub = text(&client_pub_key)` maps each invalid byte to a 4-byte character (F4 8F BC..BF xx).
  - `compute_u`, `matcher` and `cert` then hash those 4 bytes and use `ahex.len()` = 4 per invalid byte.
- **Example** (srp2.rb): `client_pub_key = "\xFF"`.
  - `"\xFF".hex` = 0 in both, so A = 0 and S = "0" in both.
  - The matcher still differs: Ruby `ebdcf622…`, Rust `9d7c6298…`.
  - A client that answers with Ruby's matcher (computable from public values, since S = 0) gets `cert` → login on Ruby. On Rust it gets `pass_failed` + `sc_request_reregist`, and the reverse holds for a client that answers with Rust's matcher.
- Valid UTF-8 keys, including non-ASCII ones, give identical bytes. Only invalid sequences and U+10FF00..U+10FFFF characters differ.
- **Status:** this is the c_pub half of r1 F14 / r2 N4. Name hashing was fixed (raw name); the client key was not.

## (C) Residual gaps and notes

- Still open, not re-reported:
  - r2/01 F4 residual (`reregist` binary vs UTF-8 change detection; mapped binding);
  - r2/r4 N4 (Player email/salt/verifier stored mapped);
  - r6 D-10 (scenario `from_utf8_lossy`);
  - r5 B1 (valid U+10FFxx characters in plain `String` DB reads become single bytes on send).
- B30-2 (deck rename) re-verified as fixed, including NULL old names, binary-after-rename and the reset on reload.
- Operator data only, not traced on the Rust side: replacement escapes in `passive_skill.caption.gsub("__NAME__", name.delete("+"))` and `feat.orig_caption.gsub("__CONDITION__", cap_str)` (same rule as B33A-1). EventSerial / ranking rows stored as BLOB (binary in Ruby) would compare differently from TEXT.
- Invalid-UTF-8 avatar names that were turned ASCII-8BIT by a send:
  - In Ruby, after `sc_avatar_info` (Lobby create, Data login), `@avatar.name` is binary until the next `refresh`. During that window `uniqueness_of :name` and `r.save` in ranking do **not** raise for an invalid name, while Rust's `avatar_name_check` always raises.
  - r7 found that each later reader refreshes first. I did not re-trace every save in that window.
- Watch replay: watch.rs:97/124 index and measure cached strings in chars. In Ruby, cached strings that were sent before being cached are ASCII-8BIT (bytes). I did not find a replay path that indexes a non-ASCII string, but I did not trace all of them.
- The locale of the Ruby process was not checked. No finding depends on `Encoding.default_external` (no `inspect` of names reaches a log or packet).

## Coverage stats
- Client String receive fields: 71 across 13 servers (39 distinct handlers). All traced: 37 same, 2 DIFF (B33A-2 pass, B33A-3 comment), 1 DIFF (B33A-4 c_pub), 1 known open (reregist), 1 fixed (deck name).
- DB-string sites in the theme (gsub/compare/assign/literal/split/length/memcache key): 41 rows above. 4 new findings, plus 2 LIKELY extensions of B33A-3.
- Not found in Rust: none. `cs_set_quest_log` is undefined in both.
