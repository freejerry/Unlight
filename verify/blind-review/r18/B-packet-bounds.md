# Round 18 B: packet and input boundaries

Theme: the whole receive path (EM chunk, `data2command`, length header, XOR, command-id lookup, generated `*_r` field readers, nil decoding, trailing bytes, error counting) and the whole send path (generated senders, `pack` of every field type, length prefixes, zlib, framing, encryption). Also covered: the next boundary that client bytes cross, which is the Sequel/SQLite literal and the memcached key.

Ruby: app/server/src/protocol/{ulserver.rb, command/command.rb, authserver.rb}, net/crypt.rb_orig, the controllers' String-field handlers, model/{player,avatar,chara_card_deck,quest_log,profound_comment,invite_log}.rb.
Rust: unlight-protocol/{build.rs, src/frame.rs, src/wire.rs, src/rawstr.rs}, unlight-server/src/{net.rs, session.rs, db/mod.rs, db/cache.rs, db/live_avatar.rs, db/model.rs, db/player.rs, db/regist.rs, db/social.rs, db/live_avatar_money.rs, db/profound.rs}, and services/*.rs `handle` (decode_nils gates).
Ruby facts were checked with ruby 2.7.8. Sequel 4.49.0 and sqlite3 1.3.13 came from scratchpad/gemhome, and the scripts are in scratchpad/review/r18/pb/{t1.rb, sq.rb, sq2.rb}. Blindness rules were kept. Nothing in the repo was modified.

## (A) Sites traced

| # | Ruby site | Rust site | Result |
|---|---|---|---|
| 1 | EM `ConnectionDescriptor::Read`: 16384-byte reads, up to 10 per turn, each one a `receive_data` | net.rs:741 `vec![0;16*1024]`, 793-821 loop of up to 10 reads | same |
| 2 | ulserver.rb:57 `receive_data` → `data2command` per chunk, with no reassembly | net.rs:647 `dispatch` → frame.rs:71 `data2command` per chunk | same (r1 F5 a/b/d are now FIXED: no cross-chunk buffering; `ClientFrameDecoder` is used only by tools) |
| 3 | `len = data[i,2].unpack("n*")[0]`; a nil length (1 byte left) or 0 becomes `d_size` | frame.rs:76-79 | same (Ruby: `'a'.unpack('n*')` = [], so nil) |
| 4 | `data[i+len+2] == "\n"` check; a bad frame is skipped by `len+3` | frame.rs:80, 91 | same |
| 5 | Decrypt with the crypt that was in force when the chunk arrived (the whole chunk is parsed before any command runs) | frame.rs:82 (the crypt is passed in before dispatch) | same |
| 6 | 1-byte payload → `[nil,nil]` → `nil > size` raises outside the rescue → EM.run exits | frame.rs:83 `None` → net.rs:649-655 `reactor_crash` | same (r1 F5c FIXED) |
| 7 | Zero-length or oversized frames, many commands in one chunk, a command split across chunks | same parser | same |
| 8 | `do_command`: `cmd[0] > @func_list.size` (off by one), `@error_count > 3` → `logout` with no rescue; id == size → `nil.call` rescued | net.rs:659-685; build.rs `UnknownCommand` → "[docommand:] fatal error" | same |
| 9 | Commands after a `close_connection` in the same chunk still run; their sends are dropped (EM `_SendRawOutboundData` returns early on `IsCloseScheduled`) | net.rs:244-249, 291-299; the dispatch loop keeps going | same (r1 F6 FIXED) |
| 10 | Generated `*_r`: int `data[p,4].unpack('N')[0]` (unsigned, nil when short), char `unpack('c')` (signed), Boolean `unpack('C')[0]==0 ? false : true` (empty → true), String with a u16 prefix (`data[p,nil]` → TypeError) | wire.rs:286-367 `Reader` + `nils` bitmask | same. A nil can only be the last field: after a short field the next offset is past the end, so `nil.unpack` raises. That makes the services' `last_nil` gates the right model |
| 11 | Trailing bytes after the last field | ignored by both | same |
| 12 | `negotiation(nil)` (cmd 0, body under 4 bytes, non-Auth): `Player[nil]` → nil, close | net.rs:671-676 + `negotiation_nil` | same (r1 F7b FIXED). Sequel 4.49 `Model.[]` returns nil for nil |
| 13 | services' decode gates: auth.rs:256, lobby.rs:501, data.rs:208, chat.rs:246, game.rs:1495, quest.rs:959, matching.rs:1672, raid.rs:1250, raid_data.rs:302, raid_chat.rs:162, raid_rank.rs:134 use `nils`. global_chat.rs:498 and watch.rs:1695 ignore it | — | same: GlobalChat and Watch have no int/char receive field other than `negotiation`, which net.rs handles, and Watch `cs_avatar_use_item` is undefined in Ruby anyway (watch.rs:1774) |
| 14 | `set_session_key` → `Crypt::XOR.new(key)` → `[key].pack('H*')` | frame.rs:22-54 `pack_hex` | same nibble rules (checked `zz`→`3`, `g1`→`\x01`, `!@`→`\x10`, odd length). Nil or empty key: **F2** |
| 15 | `send_data`: `[data.size].pack('N') + encrypt(data) + "\n"`; `data` is always ASCII-8BIT or 7-bit, so size equals bytesize | frame.rs:146 | same |
| 16 | Senders: `[id].pack('n')`; int `pack('N')` (low 32 bits, Float truncated, NaN/Inf raise); char `pack('c')`; Boolean `[v.to_i].pack('C')`; String with a u32 `bytesize` prefix, `force_encoding`, raw bytes; zlib default level on everything after the id | wire.rs:370-477, build.rs `send::*` | same for every reachable value (r5/r7 tables re-checked with 2.7.8: `[70000].pack('n')`=`\x11p`, `[-1].pack('N')`=FFFFFFFF, `[3.7].pack('N')`=3, `[-3.7]`=FFFFFFFD, `[2**64+5]`=5, `[nil].pack('N')` TypeError, `[300].pack('c')`=`,`). Floats at or above 2^63: **F3** (unreachable) |
| 17 | Lengths above 65535 or 255: the receive-side String prefix is u16 (the client limit); the send side is u32. Counts sent in `char` fields wrap mod 256 | same widths | same |
| 18 | NaN / Infinity into int or char fields | `float_to_i` panics → rescued (num.rs:323) | same (r5 B2 FIXED) |
| 19 | `rawstr::decode` on every sent String (r5 B1) | chat.rs:173 now encodes the client bytes first | B1 FIXED for Chat |
| 20 | Client String → Sequel SQL literal (NUL makes SQLite raise "unrecognized token"; ASCII-8BIT non-ASCII mixed with UTF-8 non-ASCII literals raises Encoding::CompatibilityError). Sites: Player.regist / `[:name]` / reregist, `cs_check_exist_player`, `cs_friend_invite`, `cs_send_comeback_friend`, `cs_find_avatar` (LIKE … ESCAPE '\'), `Avatar.name_check`, `Avatar.regist`, `EventSerial::check`, `InfectionCollaboSerial::check`, combine id lists, `cs_get_profound` hash (Data, RaidData, GlobalChat timer), `ProfoundComment.set_comment`, **`update_deck_name`** | `sql_literal_check` at lobby.rs:418, regist.rs:214, player.rs:166/269/363, social.rs:164/189, model.rs:67, live_avatar_money.rs:220/345, combine.rs:1334, profound.rs:378/1990 | all covered **except `update_deck_name`: F1**. CompatibilityError: none of these statements mixes a client binary string with a UTF-8 non-ASCII literal (`set_comment` forces UTF-8 first). No other site found |
| 21 | Client String → memcached key (Dalli 2.0.5 `validate_key`: blank or longer than 250 raises; binary protocol) | cache.rs:188-204 | same |
| 22 | `String#to_i` / `split(",")` of client lists | `ruby_to_i` (rb_cstr_to_inum rules, `_`, `0d`), `split_ints`, `ruby_split` | same. Bignums clamp to i64, but they only reach `WHERE id = …` lookups, which find no row in either version |
| 23 | Peer IP `get_peername[2,6].unpack("nC4")` | `addr.ip().to_string()`; both bind 0.0.0.0 | same for IPv4 |
| 24 | `login`: `@nego_crypt == crypted_sign` (a US-ASCII String compared with ASCII-8BIT) | session.rs:181 byte compare | same |

## (B) Findings (client-reachable first)

### F1. `cs_update_deck_name` with a NUL byte: Ruby's UPDATE fails and the DB keeps the old name; Rust stores the name with the NUL (low/medium, CONFIRMED)
- Ruby avatar.rb:1136-1140:
  ```ruby
  chara_card_decks[index].name = name
  self.chara_card_decks[index].save_changes
  ```
  `name` is the client's ASCII-8BIT bytes. Sequel writes it into the SQL as a literal (`UPDATE chara_card_decks SET name = 'ab<NUL>c' …`). SQLite stops tokenising at the NUL, and sqlite3-ruby raises `SQLite3::SQLException: unrecognized token: "'ab"`, which surfaces as `Sequel::DatabaseError`. `do_command`'s rescue logs it.
  Checked with Sequel 4.49 + sqlite3 1.3.13 (scratchpad r18/pb/sq2.rb). The row keeps its old name. The cached in-memory deck keeps the NUL name until the next `refresh`. `changed_columns` is cleared, so a later `save_changes` of that deck does not retry the write.
- Rust db/live_avatar.rs:396-407 has no `sql_literal_check`. lobby.rs:910 passes `text(&name)` through:
  ```rust
  sqlx::query("UPDATE chara_card_decks SET name = CAST(? AS TEXT), updated_at = ? WHERE id = ?")
      .bind(crate::db::raw(name))
  ```
  A bound parameter stores the NUL without complaint. Every other client-string SQL site does have the check (lobby.rs:418, regist.rs:214, player.rs, social.rs, model.rs:67, live_avatar_money.rs, combine.rs, profound.rs). This site was missed.
- Client view: a crafted client renames deck 2 to `"ab\0c"`. Both servers send nothing back. After a relogin, Ruby's avatar info and deck list show the old name, and the DB `updated_at` is unchanged. Rust shows `ab\0c` (with the NUL) and has bumped `updated_at`.
- Fix shape: call `crate::db::sql_literal_check(name)?` before the UPDATE, after the in-memory assignment, so the cached deck still holds the new name as Ruby's does.

### F2. Nil or empty `players.session_key`: the Rust comment's premise is wrong. `[nil].pack('H*')` does not raise in Ruby 2.7 (low, UNREACHABLE in normal play; CONFIRMED by running it)
- Rust session.rs:159-165:
  ```rust
  // `Crypt::XOR.new(nil)`: `[nil].pack('H*')` raises TypeError, which
  // the rescue logs; the crypt stays and no nego_cert is sent.
  let Some(key) = p.session_key.clone() else { ...; return Ok(None) };
  ctx.set_session_key(&key);
  ```
  frame.rs:30-34 `apply` treats an empty key as the identity.
- Ruby 2.7.8: `[nil].pack('H*')` => `""` (pack.c treats nil as an empty string for the a/A/Z/b/B/h/H directives). `[''].pack('H*')` => `""` too.
  So `Crypt::XOR.new(nil)` (crypt.rb_orig:18) succeeds with `@session_key = []`, and `set_session_key` **does** replace the crypt. Then `nego_cert` → `send_data` → `encrypt` → `a[i]^s[i % 0]` → **ZeroDivisionError**. The `begin/rescue` in `negotiation` logs it, and no `nego_cert` is sent (the same visible result as Rust so far).
  The connection is left with a zero-length XOR key. The client's next chunk then goes through `data2command` → `@crypt.decrypt(...)` → ZeroDivisionError **outside any rescue**, so the exception leaves `EM.run` and the whole server process exits.
  Rust keeps `Crypt::none()` and goes on parsing that connection's commands as plaintext.
- The empty-string key (`session_key = ''`) behaves the same in Ruby. In Rust it is worse than the nil case: `from_hex("")` gives an empty key, `apply` is the identity, and `nego_cert` is sent **in plaintext**.
- Reachability: `login?` requires ST_LOGIN, and `Player#login` (player.rb:155-160) always stores the 40-hex SHA1 strong key along with it. Only a hand-edited row can trigger this. The caveat is the same as r1 F16: the deployed `crypt.rb` is gitignored. Any `i % key.length` XOR, including the Flash client's, divides by zero on an empty key.
- Status: r1 F15 should read "Ruby: crypt replaced, then the process crashes on the next client data", not "TypeError, crypt unchanged".

### F3. A Float of magnitude 2^63 or more packed into an int field: Ruby sends its low 32 bits; Rust saturates (low, UNREACHABLE)
- Ruby: `[1e30].pack('N')` = `00000000`, and `[1e19].pack('N')` is the low 32 bits of 10000000000000000000. The Float is converted exactly to a Bignum, then reduced mod 2^32.
- Rust num.rs:323 `float_to_i` → `f as i64` saturates at i64::MAX, and then `as u32` gives `FFFFFFFF`.
- No game value comes anywhere near 9.2e18 (reward or exp products stay below 1e7), so this cannot be triggered. Listed only to complete the pack table.

### Status updates on earlier items (re-verified this round)
- r1 F5 (a) split command, (b) malformed length, (d) per-chunk crypt: **FIXED**. Rust now parses per 16 KiB chunk exactly like `data2command` (net.rs:647, frame.rs:71).
- r1 F5 (c) 1-byte payload crash: **FIXED** (net.rs:649-655).
- r1 F6 (commands after close in the same chunk): **FIXED** (the dispatch loop keeps going; sends after a close are dropped).
- r1 F7 (b) negotiation with a short body: **FIXED** (net.rs:671-676).
- r1 F7 (a)/(c) nil fields: the services' `last_nil` gates model it. The model is correct because only the last field can be nil (A10).
- r1 F8 accept error: **FIXED** (net.rs:403-409 logs and continues).
- r1 F15: corrected by F2 above.
- r5 B1 (U+10FF00..FF bytes relayed by Chat): **FIXED** in chat.rs:173-177. Matching (matching.rs:696 `name.to_vec()`) was not re-traced this round.
- r5 B2 / NaN-Infinity: **FIXED** (float_to_i panics like FloatDomainError).

## (C) Residual gaps
- The real `net/crypt.rb` is not in the repo. The XOR behaviour is assumed to be crypt.rb_orig's `pack('H*')` key with `i % slen` indexing. F2 depends on that assumption.
- Deflate byte-identity depends on the zlib that libz-sys links (system zlib via pkg-config, otherwise bundled) compared with the zlib Ruby's ext was built against. That is an environment matter, not a code difference. Not re-run this round (r5 compared the bytes).
- Whether TCP segmentation splits frames is non-deterministic on both sides. Both use the same 16384-byte read and the same drop-on-split rule, so the outcomes match for the same segmentation.
- The per-handler `last_nil` whitelists (which handlers run with a nil last field) were not re-derived handler by handler. They are per-service items from r2/r8.
- matching.rs room-name relay (r5 B1's second half) was not re-checked.

## Coverage stats
- Ruby defs on the theme path: ulserver.rb `post_init`, `receive_data`, `do_command`, `send_data`, `data2command`, `method_missing`, `negotiation`, `login`, `set_session_key`, `clear_session_key`; command.rb `init_receive`, `gen_receve_cmd`, `type_rec_res`, `init_send`, `gen_arg`, `gen_send_cmd`, `type_send_res`, plus the 3 `to_i` patches; crypt.rb_orig `XOR#initialize/encrypt`, `None#encrypt/decrypt`. That is 24 defs, all reviewed (100 %).
- Client-String → DB/cache boundary sites: 21 traced (table A20-A22). 1 gap found (F1).
- Ruby pack/unpack edge cases run on 2.7.8: 43 expressions (t1.rb). Sequel literal cases: 9 (sq.rb, sq2.rb).
- New findings: 3. F1 is low/medium and client-reachable with a crafted client. F2 is low and unreachable, and corrects r1 F15. F3 is low and unreachable. Status changes: 8 earlier items confirmed fixed, and r1 F15 corrected.
