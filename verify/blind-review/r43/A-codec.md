# Round 43 A: mechanical differential test of the wire codec (all 13 servers)

Theme: the generated `*_r` receive parsers, the generated `sc_*` send methods, the framing (`data2command`, `send_data`), the XOR crypt and `pack('H*')` key derivation, and zlib. Every case was run through **real Ruby code** (ruby 2.7.8, `app/server/src/protocol/command/command.rb` plus the 13 `*command.rb` tables, `Command.new(klass, type)` exactly as each `*server.rb` calls it, and `ulserver.rb` itself), and the bytes or values were compared with the **real Rust crate** (`unlight-protocol`, built with a separate CARGO_TARGET_DIR). Nothing in the repo was modified.

Harnesses (all in `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r43a/`):
- `rb_codec.rb SVC OUTDIR`: loads the real `Command` for one server into a stub class whose `send_data` captures the payload. It checks the table against `server-rs/protocol/commands.json`, then writes the receive and send vectors (`vec/recv_*.jsonl`, `vec/send_*.jsonl`).
- `rb_frame.rb`: `eval`s the real `ulserver.rb`. The only edits are that `require …constdata_keys.rb` is dropped (the file is generated and not in the repo) and `EventMachine::Connection#send_data` is stubbed to capture. It writes `vec/frame.jsonl`: `data2command` chunks, `send_data` frames, and `pack('H*')` keys.
- `stub/net/crypt.rb`: the XOR crypt. The deployed `crypt.rb` is gitignored. `crypt.rb_orig` returns an Array, so it cannot be the deployed file. The stub uses `crypt.rb_orig`'s key derivation (`[k].pack('H*')`) and its `a[i] ^ s[i % slen]` loop, then packs the result to a String. This is an ASSUMPTION, the same one r18 made.
- `gen_rs.py`: parses the crate's generated `generated.rs` and emits `rs/src/gen.rs`. That file has one match arm per send command calling the real `<svc>::send::<fn>` (623 arms), plus `Request::decode_nils` and `SEND_TABLE` per service.
- `rs/` (`r43a` binary): `r43a recv|send|frame <vectors>` re-runs each vector in Rust and prints every mismatch (`recv_diff.jsonl`, `send_diff.jsonl`, `frame_diff.jsonl`).
- zlib: Ruby `Zlib::ZLIB_VERSION` is 1.3. libz-sys links the system `-lz` (build output `cargo:rustc-link-lib=z`, include `/usr/include`), so both sides use the same deflate.

## Vectors

**Receive.** All 258 receive commands of the 13 servers. For each command:
- 6 random valid bodies. Random fields include special strings (empty, multibyte, invalid UTF-8, NUL, U+10FFxx bytes, newlines), ints 0, 2^31 and 2^32−1, char 0..255, and Boolean bytes 0/1/2/255.
- Every truncation of each valid body (byte offsets 0..len, which covers every field boundary).
- Each valid body with extra trailing bytes (over-long).
- For each variable-length field: prefix 0xFFFF with 3 bytes of data, prefix 7 with 2 bytes, prefix 0, and prefix 1. Each appears both mid-body and as the end of the body.
- 20 garbage bodies (0–23 random bytes) and the empty body.

That gives 14,076 bodies (at least 23 per command). Ruby's result is the argument list passed to the handler (type, value, nil) or the exception class. Ruby dispatches through `method(c)` from `method_list` the same way `do_command` does.

**Send.** All 623 send commands. For each command:
- 8 random typed calls.
- For every field, each edge value with random values in the other fields:
  - int: 0, 1, 127/128/255/256, 65535, 2^31−1, 2^31, 2^32−1, 2^32, 2^32+5, −1, −128, −129, −2^31, −2^31−1, 2^63−1, 2^63, 2^64−1, 2^64+7, −2^64−3, 2^70+9, 3.7, −3.7, ±0.5, 1e10, 1e19, 2.0^64, 4294967295.9, nil, "12", true, false.
  - char: 0, 1, 127, 128, 200, 255, 256, 300, −1, −128, −129, −300, 2^40+3, ±1.9, nil, true.
  - Boolean: true, false, nil, 0, 1, 2, 255, 256, −1, 1.5, "1", "abc", "300".
  - String: "", "a", UTF-8 and binary "名前テスト", `\xff\xfe` (binary and UTF-8-tagged), NUL, U+10FF41, "x U+10FFFF y", `ab F4 8F BC 80 cd`, 70,000 × "x", nil, 123, :sym, a frozen literal, ["a"].

That gives 45,642 calls. Each Ruby value is mapped to the value a correct Rust caller passes: Integer → mod 2^32 / mod 256, Float → truncate then mod, nil → false for Boolean, an Integer Boolean → `encode_named` with `Value::Int`. A Ruby value that has no Rust typed counterpart (nil/true/String into int, nil/Integer/Symbol/Array into String, "abc" into Boolean, …) is listed as "not representable" (6,558 calls: 5,230 Ruby raises, 1,328 Ruby `to_i` conversions). Every command had at least one compared call: 39,084 compared in all.

**Frame.** 7 session keys: none, 16-hex, 40-hex SHA1, odd `abc`, non-hex `zz!@G9`, non-UTF-8 bytes, empty. For each key:
- 1,500 chunks of 0–4 frames: payloads of 1 byte, 2 bytes, or 0–60 random bytes. Each frame has a 10 % chance of each mutation: header larger than the data, header smaller, missing `\n`, a zero-length header prepended, a dangling byte. Chunks also get random trailing bytes, and a third of them are split across two reads.
- 300 `send_data` frames.

Plus 3,000 random `pack('H*')` keys (raw bytes, hex-ish text, odd lengths). That gives 18,451 vectors. 2,203 vectors with the non-UTF-8 key could not be passed to `Crypt::from_hex(&str)`. That key is unreachable because session keys are 40-hex. `pack_hex` itself was still compared on those raw bytes.

## Results

| layer | Ruby code | Rust code | vectors | mismatches |
|---|---|---|---|---|
| command tables (names, ids, field name/type/size, compressed flag, order) | `RECEIVE_COMMANDS`/`SEND_COMMANDS` as loaded by `Command.new` | `protocol/commands.json` → build.rs | 13 × 2 tables, 881 commands | 0 |
| receive parsers | generated `*_r` (command.rb:49-104) | `Request::decode_nils` (wire.rs Reader) | 14,076 | **0** (values, nils→nil bit, Boolean nil→true, raise↔Err) |
| send encoders (incl. 19 zlib-compressed) | generated `sc_*` (command.rb:107-178) + `to_i` patches | `<svc>::send::*`, `wire::encode_named` | 39,084 | 6,567: 6,218 = rawstr (F1/known), 349 = frozen-String raise (not representable, call-site) |
| `data2command` | ulserver.rb:120-143 | frame.rs:71 + net.rs:957-967 crash rules | 12,647 ok + 704 ZeroDivisionError | **0** |
| `send_data` framing + XOR | ulserver.rb:107-112 | frame.rs `encode_server_frame` + net.rs:247-258 empty-key panic | 1,800 | **0** |
| `pack('H*')` key | `Crypt::XOR#initialize` | frame.rs `pack_hex` | 3,000 | **0** |
| `data.size` vs `bytesize` in the header | ulserver.rb:108 | `payload.len()` | every send vector | 0 (the sender's `force_encoding("ASCII-8BIT")` keeps `data` binary or 7-bit) |

Mechanical facts confirmed along the way (Ruby 2.7.8):
- Send `int` is always `pack('N')`, whatever the declared size, including `base_max` declared size 1 in `sc_update_combine_weapon_data` (Lobby, Quest, Raid). The low 32 bits are kept for any Integer, including 2^70+9, −2^64−3 and 1e19. A Float is truncated first. nil, true, false and String raise TypeError.
- Receive `int` declared size 1 (Quest `cs_select_game_session`) is always nil in Ruby and always sets the nil bit in Rust.
- No send command has a `char` or `Boolean` field of size 0. If one did, Ruby would call `Integer#bytesize` and raise. No command name is duplicated in any table, so the `method_list` lookup gives no aliasing. No receive command has more than 32 fields, so the `1 << i` nil mask cannot overflow. Two send commands have more than 32 fields, but the send side never sets nils.
- A 70,000-byte String uses the u32 length prefix on send in both versions.

## (A) Sites and verdicts

| # | Ruby site | Rust site | verdict |
|---|---|---|---|
| 1 | command.rb `initialize`/`init_receive`/`init_send` (method per table index, `[i].pack('n')` id) | build.rs `gen_enum`, `send` module, ids from json | same (table identity checked mechanically) |
| 2 | `gen_receve_cmd` + `type_rec_res` (u16 prefix, `unpack('N')`, `unpack('c')`, `unpack('C')[0]==0?false:true`, offsets summed from declared lengths) | wire.rs `Reader::{slice,field,int,char,boolean,string}` | same (14,076 vectors) |
| 3 | `gen_send_cmd` + `type_send_res` (u32 `bytesize` prefix, `force_encoding`, `pack('N'/'c')`, `[v.to_i].pack('C')`, `Zlib::Deflate.deflate` default level on all bytes after the id) | wire.rs `Writer`, build.rs `send::*` | same bytes for all typed values, **except `rawstr::decode` (F1)** |
| 4 | `TrueClass/FalseClass/NilClass#to_i` patches | `Value::Nil` → 0, `encode_named` Boolean from Int → low byte | same |
| 5 | ulserver.rb `data2command` (per-chunk, nil/0 length → rest of chunk, `\n` check, decrypt per frame with the chunk's crypt, 1-byte payload → `[nil,nil]`) | frame.rs `data2command`, net.rs `dispatch` (None → reactor crash; empty key + any frame → crash) | same (13,351 vectors incl. split reads, header > data, multi-frame) |
| 6 | ulserver.rb `send_data` (`[data.size].pack('N') + encrypt + "\n"`, key offset restarts per message) | frame.rs `encode_server_frame`; net.rs `ConnCtx::send` encrypts at call time | same |
| 7 | `Crypt::XOR.new` → `[k].pack('H*')` | frame.rs `pack_hex` | same |
| 8 | `do_command` id check `cmd[0] > @func_list.size` | net.rs:973 `cmd as usize > Request::COUNT`; id == COUNT → `UnknownCommand` (Ruby `nil.call` rescued) | same (all 13 services use their own module's `Request::COUNT`) |
| 9 | negotiation with a short body (cmd 0 on 12 servers; Auth's cmd 0 is `register`) | net.rs:985 `cmd == 0 && body < 4 && != "AuthServer"` | same |
| 10 | Watch `sc_*` called with Ruby values | watch.rs:206-238 own `enc` (`pack_int`, `pack_bool`) | same for every value in i64 range. A u64 above i64::MAX goes through f64 (see C) |
| 11 | duel controller `sc_*` shared by Game/Quest/Raid | duel_ctrl.rs:188 `send` + `encode_named` with each server's `SEND_TABLE` | same bytes. Nil in a String field: **F2** (log text only). The only name whose layout differs across the three tables (`sc_determine_session`) is not sent through this path |
| 12 | Data `sc_avatar_info`, Lobby `sc_avatar_info` | db/avatar.rs:1253/1258 via the generated `data::send`/`lobby::send` | same encoder |

## (B) Findings

### F1. `cs_room_friend_check` echoes the client's raw `room_id` to `sc_room_friend_info`. Rust's sender rewrites U+10FF00..U+10FFFF byte sequences in it (low, CONFIRMED; needs a modified client; client-reachable, also before login)
- Ruby match_controller.rb:853-856:
  ```ruby
  def cs_room_friend_check(room_id, host_avatar_id, guest_avatar_id)
    ...
    sc_room_friend_info(room_id, host_is_friend, guest_is_friend)
  ```
  `room_id` is the client's ASCII-8BIT slice, written back byte for byte.
- Rust matching.rs:1722-1723 (not logged in) and 1793/1819 (logged in) pass the decoded `Vec<u8>` `room_id` straight to `send::sc_room_friend_info(room_id, …)`. wire.rs `Writer::string` then runs `crate::rawstr::decode` on every String it sends:
  ```rust
  let d = if self.side == Side::Send { crate::rawstr::decode(v) } else { std::borrow::Cow::Borrowed(v) };
  ```
  For bytes that were never `rawstr::encode`d, every `F4 8F BC..BF 80..BF` sequence (valid UTF-8 for U+10FF00..U+10FFFF) collapses to one byte.
- Harness bytes (Match id 21; Ruby payload vs Rust payload, before framing):
  - `room_id = F4 8F BD 81` (U+10FF41), false, false → Ruby `0015 00000004 f48fbd81 00 00`, Rust `0015 00000001 41 00 00`.
  - `room_id = 78 F4 8F BF BF 79` ("x U+10FFFF y"), true, false → Ruby `0015 00000006 78f48fbfbf79 01 00`, Rust `0015 00000003 78ff79 01 00`.
- Scenario: a client sends `cs_room_friend_check("x\u{10FFFF}y", 0, 0)` on the Match server. Ruby answers with the same 6-byte string. Rust answers with 3 bytes, `x\xFFy`.
- This is the r5 B1 / r2 N9 family (rawstr on send). r5 B1 named only the Chat and Match room-name relays, and both now `rawstr::encode` first (chat.rs:177, matching.rs:678). This is the one remaining raw relay found. Every other client String field that reaches a sender goes through `db::player::text` (= `rawstr::encode`) first. I checked all 64 client String fields of the 13 receive tables against their handlers: auth.rs 265-360, lobby.rs 602-1170, data.rs 362-462, game.rs 1328, global_chat.rs 542, matching.rs 1753-1780, raid_data.rs 212, chat.rs 417, watch.rs CsWatchStart.
- Fix shape: `send::sc_room_friend_info(rawstr::encode(&room_id), …)` at both sites.

### F2. Duel controller: a nil in a String field raises with the wrong message (low, CONFIRMED; log text only)
- Ruby: the generated sender writes `data << [x.bytesize].pack('N')` first, so nil raises NoMethodError "undefined method `bytesize' for nil:NilClass". This was confirmed by the harness on every String field, for example Chat `sc_send_message(nil, 0)`.
- Rust duel_ctrl.rs:196-199 raises for nil in every non-Boolean field with the int message:
  ```rust
  if matches!(v, Value::Nil) && !matches!(f.ty, FieldType::Boolean) {
      panic!("no implicit conversion of nil into Integer ({name}.{})", f.name);
  ```
- Both raise at the same point and send nothing. Only the `[docommand:] fatal error` log line differs. Watch's own encoder (watch.rs:230) uses the right message.

### Known, re-confirmed mechanically (not new)
- **r5 B1 / r2 N9 (rawstr on every sent String).** 6,218 send vectors over all 202 commands that have a String field differ only where a String argument contains `F4 8F BC..BF xx` that was not produced by `rawstr::encode`. That is the design contract: callers must pass rawstr-encoded text, so the difference shows up only at call sites that pass raw bytes. F1 is such a site. Valid U+10FFxx characters read from the DB as a plain `String` are r2 N9.
- **r7 A3 (`force_encoding("ASCII-8BIT")` mutates the caller's String).** The harness also shows that a frozen String argument raises FrozenError in every String field of all 202 commands (349 vectors). The Rust typed API cannot raise this, so it is a call-site question (which Ruby call sites pass frozen strings). Not re-traced here.
- **r18 F2 (empty session key).** Re-confirmed by the frame harness under the crypt assumption: Ruby raises ZeroDivisionError in `data2command`/`send_data` exactly when Rust net.rs crashes or panics (704 + 300 vectors).

## (C) Residual gaps
- The real `net/crypt.rb` is not in the repo. The frame results hold for the assumed XOR (crypt.rb_orig key derivation with a String result).
- `ulserver.rb` needs `script/constdata_keys.rb`, which is generated and not in the repo. That `require` line was stripped. Nothing else in ulserver.rb was changed.
- Ruby values with no Rust typed counterpart (nil/true/"12" into int, nil/Integer/Symbol/Array/frozen into String, "abc"/"300"/1.5 into Boolean) can only differ at call sites. Their Ruby results (TypeError, NoMethodError, FrozenError, `to_i` low byte) are recorded in `vec/send_*.jsonl` for later call-site sweeps. r7 send-fields covered the call sites.
- Watch `pack_int` (watch.rs:188): a JSON integer above i64::MAX is converted through f64, so 2^63+5 sends `00000000` where Ruby sends `00000005`. This is unreachable because replayed duel values are small, and serde_json without arbitrary_precision cannot hold bignums anyway. Not counted.
- The per-handler nil whitelists (how each service reacts to the `nils` mask) are r18 and per-service material, not re-derived. Codec-level `decode_nils` is identical to Ruby.
- TCP segmentation is non-deterministic. Both sides parse each 16 KiB read on its own, and the harness shows identical results for any given split.

## Coverage stats
- Ruby codec defs: command.rb `initialize`, `init_receive`, `gen_receve_cmd`, `type_rec_res`, `init_send`, `gen_arg`, `gen_send_cmd`, `type_send_res`, and 3 `to_i` patches. ulserver.rb `receive_data`, `do_command`, `send_data`, `data2command`, `set_session_key`, `clear_session_key`. Crypt `XOR#initialize/encrypt/decrypt`, `None#encrypt/decrypt`. That is 22 defs, all exercised mechanically or reviewed (100 %).
- Commands: 258/258 receive and 623/623 send (13 servers), all with compared vectors. Totals: 14,076 receive bodies, 39,084 compared send calls (6,558 more recorded as Ruby-only), and 18,451 frame/key vectors.
- Mismatches: receive 0, frame 0, key 0. Send 6,567, all explained by rawstr (known family) or by frozen strings, which the Rust API cannot represent.
- New findings: 2. F1 is low, client-reachable with a modified client. F2 is low, log text only.
