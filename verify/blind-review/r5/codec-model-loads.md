# Round 5: wire codec and model loading

Scope: (1) `unlight-protocol` (build.rs, wire.rs, frame.rs, rawstr.rs, lib.rs) against `protocol/command/command.rb` and `protocol/ulserver.rb`. (2) Every Rust load of a row or association of a model that has `plugin :caching`, mapped to the Ruby access.
Repository on branch rb (checked with `git rev-parse`), read from the working tree. Blindness rules were kept: tests.rs, tests/, fixtures, tools/compare, tools/legacy, READMEs and commit messages were not read.

## (A) What was covered

### A1. Codec: Ruby defs → Rust

| Ruby | Rust | Status |
|---|---|---|
| command.rb `initialize` (per-server require), `init_receive`, `gen_receve_cmd`, `type_rec_res` | build.rs `gen_enum` decode/decode_nils, wire.rs `Reader::{slice,field,int,char,boolean,string}` | same (table below) |
| command.rb `init_send`, `gen_arg`, `gen_send_cmd`, `type_send_res`, Zlib::Deflate | build.rs `send::*`, `encode`, wire.rs `Writer`, `encode_named`, flate2 with the `zlib` backend (Cargo.lock: libz-sys, no miniz_oxide) | same, except B1 and B2 |
| command.rb `TrueClass/FalseClass/NilClass#to_i` | Rust callers pass `bool` (duel_ctrl `val`: V::B only) | B2 |
| ulserver.rb `data2command` | frame.rs `data2command` | same (already confirmed r2) |
| ulserver.rb `send_data` | frame.rs `encode_server_frame` | same |
| ulserver.rb `do_command` (`>` off-by-one, nil cmd crash) | net.rs:684-716 | same (known r1/r2 items) |
| crypt.rb_orig `XOR`, `None` | frame.rs `Crypt`, `pack_hex` | known r1 F15/F16, not re-reported |
| — | rawstr.rs `encode`/`decode`, `Writer::string` decode | B1 (extends r2 N9) |
| — | frame.rs `ClientFrameDecoder`, `ServerFrameDecoder`, `encode_client_frame` | tools only; net.rs does not use them |
| tools/dump_protocol.rb → protocol/commands.json | build.rs | **re-dumped with Ruby 2.7.8: byte-identical after a key-sorted compare.** No duplicate command names in any table (so Ruby's "last class_eval wins" cannot matter). No duplicate field names. |

Table shapes in commands.json: receive = String/0 (101), int/4 (143), int/1 (1: Quest `cs_select_game_session.id`), char/1 (61), Boolean/1 (14). Send = String/0 (466), int/4 (727), int/1 (3: `sc_update_combine_weapon_data.base_max`), char/1 (223), Boolean/1 (332). So Ruby's send branch `[x.bytesize].pack('N')` for a size-0 char or Boolean (Integer#bytesize would raise) never occurs. Rust's `prefix(1)` for them is dead code. Max fields: receive 5, send 70, so the `nils` u32 mask cannot overflow.

### A2. Codec edge values (Ruby run with `ruby 2.7.8`, scratchpad r5/packtest.rb; Rust read from wire.rs)

**Send (server → client)**

| Type | Value | Ruby (`command.rb` generated code) | Rust (`Writer`) | Same? |
|---|---|---|---|---|
| int (`pack('N')`, no prefix even for size 0/1) | 0 / 2^31-1 / 2^32-1 | 4 bytes BE | `u32` 4 bytes BE | yes |
| int | -1, -2^31 | FF FF FF FF, 80 00 00 00 (two's complement) | callers `as u32` from i64 | yes |
| int | 2^32, 2^40+5, -(2^40) | low 32 bits: 00000000, 00000005, 00000000 | `as u32` = low 32 bits | yes |
| int | 1.5 / -1.5 / -0.9 / 1e10 | truncated: 1 / FFFFFFFF / 0 / 0x540BE400 | duel engine: `Num::to_i` = `f as i64` then `as u32` (same); services: `.trunc() as i64 as u32` (game.rs:677, quest.rs:681, raid.rs:907) | yes |
| int | NaN / Infinity | FloatDomainError raised, nothing sent | `as i64` gives 0 / saturates, sent | no; unreachable (no Float division by 0 reaches a send) |
| int | nil, "5", true | TypeError, nothing sent, handler aborted | typed `u32`: callers decide (`pk()` raises, `unwrap_or(0)` sends 0); engine `val(V::Nil)` panics | per call site (earlier rounds checked them per service) |
| char (`pack('c')`) | -1 / 127 / 128 / 255 / 256 / -129 / 1000 | FF / 7F / 80 / FF / 00 / 7F / E8 (mod 256) | `as i8` from i64 (mod 256) | yes |
| char | 1.9 / -1.9 / 300.7 | 01 / FF / 2C (truncate, then mod 256) | engine: F → `as i64` → `Value::Int(as u32)` → `as i8` = 2C | yes |
| char | nil, "1", true | TypeError | typed | per call site |
| Boolean (`[v.to_i].pack('C')`) | true / false / nil | 01 / 00 / 00 (`NilClass#to_i` is 0, no error) | `bool` | yes when the caller maps nil to false (e.g. raid_data.rs:245 `set_defeat_reward.unwrap_or(false)`) |
| Boolean | 2 / 255 / 256 / -1 / 1.9 / "1" / "abc" | 02 / FF / 00 / FF / 01 / 01 / 00 | `bool` only (1 or 0); engine `val(V::I/F/Nil)` into a Boolean field panics | **B2** |
| Boolean | :sym | NoMethodError | — | n/a |
| String (u32 `bytesize` prefix, then `force_encoding("ASCII-8BIT")` **on the caller's object**, then the bytes) | "" / "abc" | 00000000 / 00000003 616263 | same | yes |
| String | "名前" (UTF-8) | prefix 6 + 6 UTF-8 bytes | same | yes |
| String | invalid UTF-8 `\xFF\xFE` | prefix 2 + FF FE | same (rawstr: invalid bytes come in as U+10FFxx and are decoded back) | yes |
| String | valid U+10FF00..U+10FFFF character | prefix 4 + F4 8F BC..BF xx | `rawstr::decode` turns the 4 bytes into **one byte** | **B1** (r2 N9 for DB strings; new here for client-relayed bytes) |
| String | nil / 123 / :sym | NoMethodError `bytesize`, nothing sent | `pk_str` raises the same message; other sites per service | same where checked |
| String | frozen String (`nil.to_s`, `true.to_s`, `false.to_s` are frozen in 2.7; Hash string keys) | **FrozenError** from `force_encoding`, nothing sent | sent | residual C2: no reachable call site found |
| String fixed size>0 (none on send) | — | appended as is, no pad or truncate | `Writer::string` appends as is | same (unused) |
| compressed command | any | `Zlib::Deflate.deflate(data2)` (default level) of everything after the id; deflate("") = 78 9C 03 00 00 00 00 01 | flate2 ZlibEncoder `Compression::default()` (6) on the system libz | same bytes |
| frame | — | `[data.size].pack('N')` (size = bytesize: the buffer is ASCII-8BIT or 7-bit UTF-8, checked), XOR, "\n" | `payload.len() as u32`, `Crypt::apply`, `\n` | same |

**Receive (client → server)**

| Case | Ruby generated reader | Rust `Reader` (Side::Receive) | Same? |
|---|---|---|---|
| int/4, ≥4 bytes left | `unpack('N')`: **unsigned** (FFFFFFFF = 4294967295) | `u32`; services never `as i32` a request field (grep: 0 hits) | yes |
| int/4, 0..3 bytes left (pos ≤ size) | `"".unpack('N')[0]`/short → nil, handler gets nil | value 0 with nil bit set; each service's `decode_nils` gate decides | yes (mechanism; per-handler use checked in r2) |
| int, pos > size | `nil.unpack` NoMethodError, handler not called | `slice` → `Truncated` error, logged | yes |
| int/1 (Quest `cs_select_game_session`) | always nil (1 byte) | always nil bit | yes (Ruby has no such method: method_missing; Rust quest.rs:1080 same branch) |
| char/1 | `unpack('c')` signed: 80 → -128 | `v as i8` | yes |
| char, empty | nil | 0 + nil bit | yes |
| Boolean/1 | `unpack('C')[0]==0 ? false : true`: 02 → true, empty → **true** (nil != 0) | `is_none_or(v != 0)`: empty → true | yes |
| String/0, u16 prefix | `data[pos,2].unpack('n*')[0]`; 0/1 byte left → nil → `data[x, nil]` TypeError | `p.len() < 2` → error | yes |
| String/0, declared length past end | short String (`data[pos,len]` truncates) | `min(len)` slice, `pos += len` | yes |
| later field after an over-long String | offset past the end → nil → raise for int/char/Boolean/next prefix | `pos > len` → error | yes |
| String content | ASCII-8BIT bytes, no validation | `Vec<u8>` | yes |
| frame len 0, 1 byte left, no "\n", 1-byte payload | rest of chunk / skip / skip / nil cmd → crash | same in `data2command` (net.rs crash path) | yes |

### A3. Model loading: cached models and their many_to_one associations

Ruby: 46 models use `plugin :caching` (model_cache.rs list matches: names, tables, TTL 3600 or 1200 for CharaCardStory and TotalCharaVoteRanking, `ignore_exceptions` false only for MatchLog). Sequel 4.49 (scratchpad gems/src/sequel-4.49.0) facts used:
- `Model[pk]` and `Model.with_pk` → `primary_key_lookup` → cached. `Model[hash]` → `first(hash)` → **not** cached. `Dataset#with_pk`, `filter`, `first`, `all` → not cached.
- many_to_one loads use `primary_key_lookup` (cached) unless the association has `:dataset/:conditions/:block/:select` or `key: nil` (associations.rb:2080, 2465). None of the 15 cached-target many_to_one associations has those options, so all of them are cached.
- one_to_many/one_to_one: plain dataset `SELECT * … WHERE fk = ?` with **no ORDER BY** (no association in app/server has `:order`). The result is cached on the owning instance until `refresh`/`reload`.
- SQLite with `primary_key :id` (rowid alias) returns those rows in id order (rowid scan or fk index then rowid), so Rust's added `ORDER BY id` gives the same order.
- Booleans: Sequel 4.49 sqlite `integer_booleans` defaults to true (shared/sqlite.rb:101), so `Option<bool>`/integer decoding is correct. The only Boolean column of a cached model is `event_cards.filler`, which `live::ec_of` reads from Bool/Number/String.

| Ruby access (cached target) | Ruby site(s) | Rust load | Cache use | Status |
|---|---|---|---|---|
| `AchievementInventory#achievement` | avatar.rb:4201-4463, achievement_inventory.rb:70-116 | achievement.rs:690-711 `ach()` (once per inventory object) → `lookup_opt(ACHIEVEMENT)` | yes, and also per-instance caching | same |
| `Achievement.all` (get_new_list) | achievement.rb | achievement.rs:616 `select_rows("SELECT * FROM achievements")` | dataset, uncached in both | same |
| `AvatarQuestInventory#quest` | avatar.rb:3041-4842, quest_clear_log.rb:91-99, quest_controller.rb:160-661, achievement.rb:1556 | `Quest::load` lAQ:258 → `lookup(QUEST)`; achievement.rs:1464 `lookup_opt(QUEST)` | yes | same |
| `QuestLand[...]`, `QuestMap[...]` | quest.rb | lAQ:295, 400, 592 | yes | same |
| `CardInventory#chara_card`, `CharaCard[i.chara_card_id]` in `CharaCardDeck#cards`/`current_cost` | avatar.rb:2182, chara_card_deck.rb:87, 398-404 | live_avatar_profound.rs:446, avatar.rs:256 `deck_cards_of`, duel_load `deck_cards` | yes | same |
| same, via `cards.size` / `cards[0]` | quest_controller.rb:127, quest_clear_log.rb:88 | **lAQ:996 (`deck_has_chara`), lAQ:1265 (`create_clear_log`): `JOIN chara_cards`** | **no** | **B3** |
| `CharaCardDeck#current_level` (`i.chara_card.level`) | chara_card_deck.rb:476 | not ported | — | dead: only when `DUEL_RADDER_MATCH_COST` is false; it is true (locale_constants.rb_sb:127) |
| `duel_deck.card_inventories.size > 0` (uncached rows) | avatar.rb:2174 | live_avatar_profound.rs:438 `deck_card_ids(...).is_empty()` (existing chara cards only) | — | **B4** |
| `CharaCard#charactor` (`parent_id`, name) | chara_card.rb:196-199 | avatar.rs:209, live.rs:233-254 `lookup(CHARACTOR)` | yes | same |
| `FeatInventory#feat`, `PassiveSkillInventory#passive_skill` | chara_card.rb:297, 593-598, 998, 21811-21894 | duel_load.rs:196, 208 (`cc_row`); live.rs:127-165 | yes | same |
| `ItemInventory#avatar_item` | item_inventory.rb:61, 69 | live_avatar_items.rs:388 | yes | same |
| `PartInventory#avatar_part` | avatar.rb:839-854, part_inventory.rb:70-91 | avatar.rs:648, 745; live_avatar_parts.rs:58 | yes | same |
| `ScenarioInventory#scenario` | avatar.rb:4945 | scenario.rs:289 | yes | same |
| `PaymentLog#real_money_item` | avatar.rb:2587 | live_avatar_money.rs:247 | yes | same |
| `DialogueWeight#dialogue`, `Dialogue[...]` | dialogue_weight.rb:74, 82 | dialogue.rs:23, 81, 232 | yes | same |
| `Profound#p_data` | profound.rb (26 uses) | profound.rs:211 `ProfoundData::get` | yes | same |
| `MonsterTreasureInventory#treasure_data`, `CpuCardData[id]` (Reward `@wild_items`) | reward.rb:62-64 | runtime: live.rs:258-305 (cached). duel_load.rs:646-690 `wild_items` reads directly but is only the fallback when no pool is set (reward.rs:191-197) | yes at runtime | S7 part fixed (see C1) |
| `ActionCard[id]`, `EventCard[id]`, `Feat[id]`, `RewardData[step]`, `PassiveSkill[id]`, `CharaCard[20011]` (engine) | rule/*, model/* | live.rs:66-165, 310; Master only when there is no pool | yes | same |
| `ActionCard#refresh` | action_card.rb | live.rs:87-109 direct SELECT | refresh reads the DB in Ruby too | same |
| `MatchLog::get_cache` → `MatchLog[id]` | match_log.rb:130 | match_log.rs:129 `lookup(MATCH_LOG)`; `refresh` → match_log.rs:73 direct | yes / refresh | same |
| `QuestLog[id]` | quest_controller.rb:73-83 | lAQ:485-490 | yes | same |
| `EstimationRanking[n]` | estimation_ranking.rb:66-115 | ranking_update.rs:247; ranking.rs:328 | yes | same |
| `CpuRoomData[id]`, `CpuRoomData.filter(level 1..99).all` | match_controller.rb:521-531 | matching.rs:1361 cached; matching.rs:1400 dataset (column subset, BETWEEN vs >=/<=, same no-ORDER scan) | yes / dataset | same |
| `AvatarItem.filter(cond:).first` | avatar.rb:4918 | lobby.rs:427 | dataset in both | same |
| `QuestMap.filter(region:)` behind the `region:` key | quest_map.rb:140-150 | quest.rs:1018-1044 | dataset + memcached in both | same |
| `CharaCard#chara_card_requirements` (one_to_many) | chara_card.rb:21 | live_avatar_items.rs:1060 `ORDER BY id` | dataset in both | same order |
| `avatar.avatar_notice` / `avatar_apology` (one_to_one, `LIMIT 1` without ORDER) | avatar.rb:27, 31 | live_avatar.rs:664, achievement.rs:1867, 2337 (`ORDER BY id LIMIT 1`) | dataset in both | same order |
| `CardInventory.graph(CharaCard)` (get_rare_card_check, LEFT JOIN + WHERE on chara_cards) | achievement.rb:1906 | achievement.rs:1674 inner JOIN | dataset in both; the WHERE drops the NULL rows, so the results are equal | same |
| Instance saves of cached models (`before_update` cache delete) | avatar_notice, avatar_apology, event_serial, clear_code, match_log, weekly_duel_ranking, estimation_ranking, total_* rankings (total_ranking.rb:121/126) | live_avatar.rs:686, achievement.rs:1004/1878/2400, live_avatar_money.rs:218, match_log.rs:189, ranking_update.rs:80/367, live_avatar_items.rs:734 (`delete_table`), scripts.rs:521 | yes | same. WeeklyQuestRanking/TotalCharaVoteRanking saves are only in operator `update_ranking`/`start_up` paths, and no `Model[pk]` reader exists for them. |
| `WeaponCard[val]` (operator script) | script ranking reward | scripts.rs:413 direct | no | known r4 D (S7 pattern), not re-reported |
| boot: `CharaCard[...]` in `cards_id` during CPU deck initialisation | chara_card_deck.rb | duel_load.rs:476 direct | no | C1 residual (boot only, after `CACHE.flush_all`) |

Model-cache mechanics checked again (model_cache.rs): key `Unlight::<Class>:<pk text>` (so `"05"` and `5` are separate entries, as with `Array(pk).join`); `SELECT * … WHERE id = ? LIMIT 1` with the same integer-vs-text literal rule; only found rows are cached; `set` is unguarded, while `get`/`delete` are guarded by `ignore_exceptions`; TTLs match. The value is a JSON image of the raw SQLite row instead of a Marshal of a typecast model. That is only visible across a shared memcached (r3 S6).

## (B) New findings

### B1. Bytes a client sends that form a U+10FF00–U+10FFFF character are changed when Chat or Match relays them (low, CONFIRMED by code)
- Ruby: `command.rb` gen_send_cmd: `x.force_encoding("ASCII-8BIT"); data << x`, so the client's bytes go out unchanged. chat_controller.rb:21-62 builds `"#{@avatar_name}:#{msg.force_encoding("UTF-8")}"`. match.rb `room_info_str` includes the room name exactly as the client sent it.
- Rust: wire.rs:188-196 runs every sent string through `rawstr::decode`:
  ```rust
  let d = if self.side == Side::Send { crate::rawstr::decode(v) } else { std::borrow::Cow::Borrowed(v) };
  ```
  `decode` turns any `F4 8F BC..BF 80..BF` sequence into one byte. These bytes are the valid UTF-8 for U+10FF00..U+10FFFF. Chat passes the client's raw `msg` bytes, not `rawstr::encode`d text: chat.rs:171-176 `line(name, msg)` → `sc_send_message`/`sc_send_channel_message`/`sc_send_duel_message`/`sc_send_audience_message` (chat.rs:300, 337, 364-367, 398). Match does the same: matching.rs:684 `name: name.to_vec()` → `room_info_str` matching.rs:593 → `sc_matching_info(_update)`. The paths that do use `text()` (data.rs:391/399, global_chat.rs:518, lobby.rs:893) are correct.
- Python model of `decode`: `F4 8F BC 80` → `00`, `F4 8F BC 8A` → `0A`, `61 F4 8F BF BF 62` → `61 FF 62`.
- Scenario: a player types or pastes a Supplementary Private Use Area-B character in that range (for example U+10FFFD) in chat or in a room name. A crafted client can also send the 4 bytes. Ruby recipients get the 4 bytes. Rust recipients get 1 byte, which is invalid UTF-8 or a control character such as `\n` or NUL.
- r2 N9 said strings from the client round-trip correctly. That holds only for strings that went through `rawstr::encode`, so N9's status changes: it also covers client text relayed directly.

### B2. A non-boolean value in a Boolean send field: Ruby sends `v.to_i & 0xFF`, Rust's duel controller panics (low, CONFIRMED in code; UNREACHABLE with shipped data)
- Ruby: command.rb `type_send_res` `"[#{v}.to_i].pack('C')"` together with `NilClass#to_i` → 0. So nil sends 00, 2 sends 02, 1.9 sends 01, and nothing raises.
- Rust: duel_ctrl.rs:121-129 `val()` maps V::I/V::F to `Value::Int` and panics on V::Nil (`"cannot send"`). wire.rs:256-263 `encode_named` then panics on `(Boolean, Int)`. Boolean fields filled by `val(...)`: `sc_entrant_card_rotate_action.dir`/event-card rotate (duel_ctrl.rs:1176 `at(ret,3)`), `sc_entrant_damaged_event.is_not_hostile` (1199), `sc_entrant_party_damaged_event.is_not_hostile` (1229), `sc_entrant_update_card_value_event.reset`, `sc_entrant_trap_update_event.visible` (1292/1356), `sc_cat_state_update_event.value` (1439), `sc_high_low_result.win` (962). `at()` gives `V::Nil` for a missing array element.
- In the Ruby sources these values are always true/false: chara_card.rb:3703 `update_cat_state_event(true,…,true)`, entrant.rb:747/814 return `is_not_hostile` (IS_NOT_HOSTILE_DAMAGE or a default false), reward.rb:524-527 `[true,…]`/`[false,…]`, trap status visibility flags. So I found no trigger. It would become a crash in Rust only if a feat passed an Integer or nil there.
- Related, also unreachable: a NaN/Infinity Float into an int or char field raises FloatDomainError in Ruby, while Rust's `as i64` sends 0 or a saturated value.

### B3. `cards.size` / `cards[0]` in the Quest server bypass the CharaCard model cache (low, CONFIRMED by code)
- Ruby: quest_controller.rb:127 `ret = ERROR_NOT_EXIST_CHARA if @avatar.chara_card_decks[deck_index].cards.size <1 || …cards[0]==nil`, and quest_clear_log.rb:88 `num = i.avatar.chara_card_decks[aqi.deck_index].cards.size` (feeds `VALUE[num]` quest points). `CharaCardDeck#cards` (chara_card_deck.rb:64-90) resolves each inventory through `Unlight::CharaCard[i.chara_card_id]`, the caching plugin with 1 h TTL, and keeps `c if c`.
- Rust: live_avatar_quest.rs:995-1005
  ```rust
  "SELECT c.id FROM card_inventories i JOIN chara_cards c ON c.id = i.chara_card_id WHERE i.chara_card_deck_id = ? ORDER BY i.position, i.id"
  ```
  and live_avatar_quest.rs:1264-1266 `SELECT COUNT(*) FROM card_inventories ci JOIN chara_cards c ON …`. Both read the live table. The other `cards` ports (duel_load::deck_cards, avatar.rs `deck_cards_of`) do use the cache.
- Scenario: an operator deletes a chara_cards row that was read in the last hour, and a player in a quest owns that card. Ruby still counts it (cached row): `next_land` passes and `create_clear_log` uses the old `num` for `VALUE[num]`, which can give a different quest_point. Rust drops it at once: ERROR_NOT_EXIST_CHARA, or a smaller `num`. An INSERTed row is a cache miss in Ruby, so it is seen at once in both.
- Not re-reported: the `positon` typo raise of `cards` for NULL positions (r4 C 07-F7b family) also applies to these two sites, because neither raises in Rust.

### B4. `profound_start_set_up` checks for existing chara cards, while Ruby counts the deck's inventory rows (low, CONFIRMED by code; needs dangling data)
- Ruby avatar.rb:2173-2176: `unless self.duel_deck.card_inventories.size > 0; ret = ERROR_NOT_EXIST_CHARA`. `duel_deck` refreshes first, so this is a fresh dataset count of inventory rows. It does not look at whether the chara card exists or at positions.
- Rust live_avatar_profound.rs:437-440: `if crate::db::duel_load::deck_card_ids(&pool, avatar_deck).await?.is_empty() { return Ok(Err(ERROR_NOT_EXIST_CHARA)); }`. This counts only inventories whose `CharaCard[...]` exists.
- Scenario: the player's current deck has inventories, but each of them points to a chara_card id with no row (or none cached and none in the table). Ruby goes on with the AP and set-up path. Rust replies ERROR_NOT_EXIST_CHARA and uses no AP. This cannot happen with consistent data.

## (C) Residual gaps and status changes

- **C1, S7 status (r3, r4 "still open") → mostly FIXED.** At runtime the engine reads ActionCard, EventCard, Feat, PassiveSkill, RewardData, Charactor, CharaCard and CpuCardData/TreasureData through `rule/live.rs` (cached). duel_load.rs:137 (`chara_card`) now serves only `load_master` and offline tools. duel_load.rs:646-690 (`wild_items`) is the fallback when no pool is set (reward.rs:191-197). combine.rs:1249 sits inside the env-gated fixture hook (reported in earlier rounds). live.rs:91, live_avatar.rs:676 and achievement.rs:2398 are `refresh` reads, where Ruby also reads the DB. Still direct: duel_load.rs:476 (`deck_cards_id`, CPU deck initialisation at boot, right after `CACHE.flush_all`, so it only fails to populate the cache), scripts.rs:413 (known), and the new B3 sites.
- **C2, FrozenError/force_encoding side effects (Ruby only).** In Ruby 2.7, `nil.to_s`, `true.to_s`, `false.to_s` and Hash string keys are frozen, so `force_encoding` in a sender raises FrozenError and nothing is sent. The sender also changes the caller's String to ASCII-8BIT, which can later make concatenation with non-ASCII UTF-8 text fail (Encoding::CompatibilityError) or `==` against a UTF-8 copy return false. I listed all 1448 typed send arguments (scratchpad r5/calls.py, calls.txt). None passes `x.to_s` of a possibly nil/boolean value or a Hash key straight in, and the only inline `.to_s` (chat_controller.rb:113) is on an Integer. The mutation side effect touches GlobalChat `@@help_key_list` entries (`sc_send_help(key,…)`, global_chat_controller.rb:46-47). Those keys are already ASCII-8BIT from the client, or ASCII-only `owner.id.to_s`, so no comparison changes. No reachable difference found, but this is not a full data-flow proof.
- Sending nil or the wrong Ruby type in a typed field depends on each call site. Rust's typed signatures move the decision to the caller (`pk`, `pk_str`, `unwrap_or`). I spot-checked raid_data.rs:241-246 (correct). The per-service sites are the job of the service reviews and were not all re-traced here.
- The arity scan found one `sc_login_bonus(b[0],b[1],b[2])` call with 3 args where the command has 4 (lobby_controller.rb:899, ArgumentError). It is dead because `TOWER_LOGIN_BONUS_FLAG = false` (common_constants.rb:1022), and Rust (lobby.rs:377) treats it as off. The other mismatches the parser flagged were splats or interpolated commas.
- Per-instance association caching (Avatar → decks → card_inventories, achievement_inventories → achievement, profound_inventories → profound) is emulated in LiveAvatar/Achievements/ProfoundInventory with `refresh` dropping it. I checked this only where a load site above needed it, not every mutation path.
- A column holding a value of the wrong storage class (text in an INTEGER column) raises in Rust's typed decode and `Row::get`, while Ruby returns the String. This needs corrupted data and was not traced.

## Coverage stats
- Codec: 12 Ruby defs or blocks (command.rb 8, ulserver.rb 3 relevant, crypt 1) and 5 Rust files, all reviewed. commands.json re-dumped and identical. 1448 send call sites scanned by type.
- Model loading: 46 cached models; 15 many_to_one associations with a cached target (all mapped, 1 dead); 77 Rust `model_cache` call sites and 64 direct SELECT/JOIN sites on cached tables, all classified.
- New findings: 4 (B1–B4), all low. Status changes: r2 N9 widened (B1); r3/r4 S7 mostly fixed (C1).
