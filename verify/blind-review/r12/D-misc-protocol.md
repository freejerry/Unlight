# Round 12, area D: profound/duel avatar methods, dialogue, watch recording, startup, session, protocol, SRP, flash policy, admin

Tree: local branch `rb` (c0c9197), which is HEAD. Ruby: app/server. I read every assigned Rust file in full, top to bottom, with its Ruby counterpart next to it.
Excluded under the blindness rules: `src/tests.rs` in both crates, bin/unlight-probe.rs, bin/quest-sim.rs, bin/duel-trace.rs and rule/trace.rs.
Known findings from rounds 1-11 are not reported again unless their status changed.

## (A) Coverage

### db/live_avatar_profound.rs (676 lines) vs model/avatar.rb 1868-2247, 2668-2760, 4594-4760; avatar_item.rb 890-926; profound_inventory.rb `get_reward`/`set_btl_result_notice`/`check_get_reward`

| Rust fn (line) | Ruby | Status |
|---|---|---|
| `check` 111 | `achievement_check(ids)` default args (false/nil/0/true/false) | same |
| `write_notice` 117 | avatar.rb:4737 `write_notice(type, body, r=true)` | same (refresh first) |
| `send_prf_info` 124 | avatar.rb:1868 | same order (refresh if r, close_at/created_at `%Z`=UTC, now_damage, deck status from `chara_card_decks[deck_idx]` including negative index, FINISH resets the deck to CDS_NONE, finder). **N1**: the NULL-status bail ignores listener registration. Known: n() of nil fields (r9 C-1b) |
| `is_vanished_profound` 182 | :1927 | same evaluation order (is_not_end, is_defeat, p_data.id, score). A nil score gives 0 in Rust where Ruby raises; this is the known NULL class |
| `get_prf_inv_num` 194 | :1942 | same |
| `set_new_prf_inv_notice` 209 | :1959 | same (name/boss_name force_encoding raises, body join, inprogress) |
| `new_profound_inventory_check` 226 | :1974 | same |
| `get_profound_from_hash` 238 | :1982 + FriendLink.is_blocked/get_black_list | same. The unused `get_black_list(found.player_id, found.server_type)` query is dropped; it is a read only. `IS ?` matches the nil semantics of the Sequel hash filter |
| `get_profound` 274 | :2007 | same checks and order (have_prf, finished, max, friend list incl. nil, member_limit evaluated after num, start_score, create, init_ranking, owner: resend(nil,false), FIND_PROFOUND_01/02, playing_prf_hash reset to nil because nothing ever CACHE.sets it) |
| `find_profound_item` 337 | avatar_item.rb:890/909 | same (0 / -1 / DATA_NOT_EXIST / HAVE_MAX_OVER) |
| `send_profound_friends` 352 | :2069 | Ruby writes `get_friend_prf:` (nil id) for a friend player with no avatar (`current_avatar` returns Avatar.new). No code reads that key, so the difference is unobservable |
| `profound_vanish_check` 372 | :2102 | same (FAILED notice vs send_prf_info(r=true), then send_prf_info(r=true)) |
| `profound_start_set_up` 396 | :2124 | same order (ERROR_PRF_INV_IS_NONE NameError, NOT_EXIST, vanished, finished, DATA_NOT_EXIST, AI deck incl. `rand(4)` for 0, BOSS_NOT_EXIST, AP, duel deck inventory rows, boss names through the cache, current_deck, duel_deck, stage) |
| `profound_duel_start` 459 | :2199 | same (btl_count nil raises, RAID_BTL_CNT records, update_battle_count, init_ranking, score==0, energy_use, send_prf_info(false)) |
| `check_raid_btl_cnt_record` 481 | :2217 | same constants and order |
| `profound_duel_finish` 493 | :2232 | same |
| `new_profound_check` 504 | :2668 | same (class-level hash built only when nil, max_ttl read before the empty-friends return, nil other_id joined as "", login_at border UTC, delete list moot because CACHE.get returns nil, get_profound(false) and `ret << id` whatever it returns) |
| `resend_profound_inventory` 568 | :2732 | same (`check_list.index` truthiness equals contains) |
| `check_profound_reward` 585 | :2745 + profound_inventory.rb:380 | same. Each avatar's rank suffix piles up in the cached notice params, as in Ruby |
| `prf_get_reward` 602 | profound_inventory.rb:396 | same (boss "Boss" default, finder `!= 0`, rank lookup raise, avatar.name nil raise, 4 reward parts, WIN then REWARD notices, reward_already). A NULL profound_id gives "0" in Rust where Ruby joins nil as "" (NULL class) |
| `get_profound_tresure` 650 | avatar.rb:4648 | same arg order (type, id, sct_type, num) and string |
| `get_profound_rank` 663 | :4625 | same (None stands for `{prf_id:0, ret:nil}`) |

### db/live_avatar_duel.rs (289) vs avatar.rb 1496-1590, 3799, 4215-4235, 4511; chara_card_deck.rb 516-536; rule/reward.rb `cancel` 188-260

| Rust fn | Ruby | Status |
|---|---|---|
| `set_exp` 27 | `set_exp` 1496 | same (Integer() truncation of a Float) |
| `check_level_up` 41 | 1505 | same. INVITE_SUCC_LEVEL residual is known (r9 F2) |
| `set_gems_f` 77 | `set_gems` 1533 | same |
| `set_duel_deck_exp` 90 | `set_duel_deck_exp`/`set_deck_exp` 1520-1530, CharaCardDeck `set_deck_exp`/`check_deck_level_up` | same except **N2** (negative deck level) |
| `set_result` 147 | 1551 | same (`.to_i` truncation, point clamp, the no-op point write skipped like save_changes, ranking, EVENT_DUEL_01 [[0,1,2],[1205]], [356,361]) |
| `duel_energy_use` 210 | 3799 | same |
| `set_special_result` 225 | 1584, EVENT_CPU_DUEL_01 [[0],[232,233,234]] | same |
| `week_record_clear_check` 233 | 4215, DAILY_ACHIEVEMENT_CLEAR_IDS [925] | same. The `concat` constant mutation is known |
| `failed_achievement` 246 | 4511 | delegated (achievement area) |
| `apply_reward_effects` 252 | reward.rb `cancel` | same. `get_item(nil)`/`get_slot_card(_, nil)` do nothing in Ruby either. The `get_card_level_record_check([])` that Ruby runs when cc[2]==0 is a no-op |

### db/dialogue.rs (240) vs dialogue_weight.rb, dialogue.rb, chara_card.rb:136-160, 195

| Rust fn | Ruby | Status |
|---|---|---|
| `chara_card_parent_id` 13 | `CharaCard#parent_id` | same |
| `content` 21 | `Dialogue[id].content` (caching) | same (nil id / missing row raise) |
| `quest_start_dialogue` 34 | `DialogueWeight::quest_start_dialogue` | same (`level IS ?` matches the nil hash filter; `first` without order = LIMIT 1) |
| `quest_clear_dialogue` 68 | `quest_clear_dialogue` | same |
| `select_dialogue_id` 94 | `select_dialogue_id` | same for weights ≥ 0 (rand(0) float maps to index 0 equivalently). **N3**: negative total weight |
| `default_dialogue` 119 | `default_dialogue` | same (Array.new negative raises, index growth with nil, negative index, IndexError, second pass fills zeros only, nil element raises) |
| `duel_start_dialogue` 172 | `CharaCard::duel_start_dialogue`, `get_dialogue`, `get_dialogue_id` | same (string pk lookup, rarity/level rules, nil level raises, IN lists with nil, CAST(level AS varchar) text comparison, ORDER BY chara_id, other_chara_id) |

### db/model.rs (119) vs dialogue.rb/chara_card_story.rb data_version, data_controller.rb:156 avatar search

`version_of`, `data_version`, `cached_data_version`, `Avatar::first_of_player`, `search_by_name_prefix`, `CharaCardStory::find`/`version`, `sql_literal`: same (cached 0 counts as a hit, as Ruby's `unless ret` does; DESC NULL ordering equals Sequel `.last`; MODEL_CACHE_INT 10000000). Time zone parsing is known.

### db/watch_duel.rs (100) vs model/watch_duel.rb (recording half)

`new_record` (set data, clear commands, log, in Ruby's order), `get_cache_duel_data`, `make_set_act_command` (FINISH pop/re-push, ABORT guard), `set_cache_act_command`, `set_cache_finish_command`, `set_cache_abort_command`, `clear_duel_data`, `all_clear_add_command`: same.
The watch-side half (`get_next_act_command`, `get_finish_command`, `get_init_commands`, `update_wait_count`, `convert_commands`, `parse_caller`) lives in services/watch.rs, which is outside this area. The nil winner (r7) is known.

### main.rs (210), constants.rs (48), client.rs (53)

- main.rs vs src/*.rb entry files and protocol/*server.rb `setup`: the start order (flush_all, models, initialize_ranking) and the CPU deck init for Game, Quest, Raid and Watch are the same. Ports and startup are known (F17).
- constants.rs: ST_*, RG_NG, PN_*, ERROR_DOUBLE_LOGIN=7, ERROR_LOCK_ACOUNT=8, SERVER_USER_LIMIT=0 and COMMAND_ERROR_MAX=3 are all the same.
- client.rs is tooling and no server code path uses it.

### session.rs (189) vs ulserver.rb

`ClientKeys::from_env` (known F17), `OnlineList::{regist, delete, delete_player, get, due_in_minutes, due_this_minute, entries_of}` vs `regist_connection`/`delete_connection`/check lists (local minute, duplicates kept, delete current-minute copies): same. `Session::negotiation` vs `negotiation`: same (rand(10000) from the Kernel stream, nego_crypt set before the nil-key raise, BOT_SESSION=false, @player kept on fail, close). `Session::login` vs `login`: same.

### unlight-protocol (lib.rs, frame.rs, wire.rs, rawstr.rs, build.rs) vs command.rb, ulserver.rb `data2command`/`send_data`

- frame.rs
  - `Crypt`/`pack_hex`: the same `pack('H*')` nibble rule. Empty key and XOR are known (F15/F16).
  - `data2command`: same, including the 1-byte length, len 0 and the nil command for a 1-byte payload.
  - `encode_server_frame`: same.
  - The decoders and `encode_client_frame` are tooling only.
- wire.rs `Reader`
  - It matches every `data[pos,len]` nil/"" case of the generated `*_r` methods: an int or char at the end gives nil, a Boolean on "" gives true, and anything past the end raises in Ruby and is dropped in Rust.
  - commands.json has no fixed-size String receive field, so a Ruby nil string cannot reach a handler.
- wire.rs `Writer` and `encode_named`: same (u32 prefixes, int always N, char/Boolean size 0 never occurs in the tables, default zlib). The rawstr decode is known (r5 B1).
- build.rs: same.

### unlight-srp/src/lib.rs (235) vs net/srp.rb

`new` (Array#^), `compute_k`, `compute_u` (nlen from bit length, nzero of a negative gives ""), `server_public_key`, `session_key` (GMP powmod non-negative, floor mod), `strong_key`, `matcher`, `cert`, `hex2array` (pack('C*') low byte of negative), `array2hex`, `sha1_hash_hex`, `to_hex`: same. `rand_hex` is known (F13). Client-only functions are not used by the server. **N4**: `ruby_hex` skips Unicode whitespace.

### bin/unlight-flashpolicy.rs (67) vs script/Perl_xinetd/in.flashpolicyd.pl + flashpolicyd.xinet

The file is now re-read and re-checked on every connection, in Perl's order (-f, -s < 10000 with an empty file passing, open, `cross-domain-policy`). The request is read up to NUL or EOF and needs an exact match. The F18 residual (no cps limit, IPv4 flag) is still open and is not counted again.

### bin/unlight-admin.rs (93) vs script/*.rb dispatch

All 16 subcommands map to the scripts. `require 'unlight'` side effects (flush_all, models, initialize_ranking) run before the script, and update_const_keys does not load unlight. create_event_profound is gated off by `PRF_AUTO_CREATE_EVENT_FLAG`. Script bodies (scripts.rs) were reviewed in r11. create_font_swf.rb, create_spec.rb and create_sv_ip.rb are client or build tooling with no server effect (r1/18).

## (B) New findings

### N1 (low, CONFIRMED by code; needs corrupt data). `send_prf_info` raises on a NULL deck status even where no listener is registered (Lobby item use)
- Ruby avatar.rb:1874, 1889-1909: `deck_status = ... chara_card_decks[inv.deck_idx].status`. The nil only reaches a pack inside a registered `send_profound_info` handler, and only Raid and RaidData register one (raid_controller.rb:190, raid_data_controller.rb:223).
- Rust live_avatar_profound.rs:153-156:
  ```rust
  if deck_status == i64::MIN && !self.events_off {
      anyhow::bail!("no implicit conversion of nil into Integer");
  }
  ```
  The guard checks `events_off` but not whether the server listens. The Lobby has `events_off = false` and ignores ProfoundInfo (lobby.rs:279).
- Path: Lobby `cs_avatar_use_item` with a find-map/find-group profound item → `find_profound_item` → `get_profound(owner=true)` → `resend_profound_inventory(None,false)` → `send_prf_info` for **every** check-list inventory, not only the new one.
- Scenario: an older inventory with `deck_idx != 0` whose deck row has `status` NULL and whose vortex is not finished.
  - Rust aborts after the new inventory is created, with no FIND_PROFOUND records and no item-use completion.
  - Ruby continues normally.
- r2 N-b judged this unreachable because it only looked at the DataServer caller. That was incomplete. The schema default is 0, so this needs a NULL written by hand.

### N2 (low, CONFIRMED by code; needs corrupt data). `set_duel_deck_exp` raises for a negative deck level. Ruby indexes from the end
- Ruby chara_card_deck.rb:530: `if self.exp >= DECK_LEVEL_EXP_TABLE[self.level]`. With level -1 this reads the last entry, which is a huge exp, so the result is false. No level-up happens, and `get_deck_exp_event` follows.
- Rust live_avatar_duel.rs:127-129:
  ```rust
  let need = *DECK_LEVEL_EXP_TABLE.get(level as usize).ok_or_else(|| anyhow!("comparison of Integer with nil failed ..."))?;
  ```
  A negative level becomes a huge usize, so Rust raises after the exp UPDATE and before the DeckExp event.
- This is the pattern of one Ruby rule ported twice and fixed once: `check_level_up` (avatar levels, lines 46/52) was moved to `ruby_index` in round 9, and this deck table was not. create_deck's copy (live_avatar_items.rs:613) always starts at level 1, so it is unaffected.
- Trigger: a reward or duel result on a deck whose `level` < 0.

### N3 (low, CONFIRMED by code; needs bad data). `select_dialogue_id` with a negative total weight
- Ruby dialogue_weight.rb:136: `r = rand(len)`. Kernel#rand with a negative Integer uses its absolute value, so it is `rand(|len|)`.
- Rust dialogue.rs:104: `w.rand(len)` → rule/mod.rs:368 `self.rng.below(n as u64)`. A negative n becomes about 2^64, which gives a different value, a different index and possibly different RNG consumption.
- Trigger: `dialogue_weights.weight` rows whose sum is negative for a duel-start pairing. The schema default is 1. This is one concrete caller of the r11 open item "World::rand negative n".

### N4 (low, CONFIRMED by code; modified client). The SRP `ruby_hex` still skips Unicode whitespace
- Ruby `String#hex` (rb_int_parse_cstr) skips only ASCII ISSPACE.
- Rust unlight-srp/src/lib.rs:31: `s.trim_start()` skips every Unicode White_Space character (U+00A0, U+0085, U+2000-200A, U+3000, ...).
  - The copy in live_avatar_money.rs was fixed to ASCII in r2 (r2/05 F10). The SRP copy was not.
- The client public key comes in through `text()` = `rawstr::encode`, which keeps valid UTF-8 characters, and goes to `session_key`/`compute_u` (auth.rs:274, 299). The same applies to a verifier stored from `register`.
- Scenario: `auth_start` with `client_pub_key = "\u{3000}" + hex(A)`. Ruby uses A = 0, so S = 0. Rust uses A. The two compute different session keys, strong keys and matchers, so whether the login succeeds differs between them.

### Status changes of earlier items
- r2/11 N-b ("NULL deck-status bail unreachable outside Raid") is now reachable through N1.
- r1 F18 (flash policy): the file is now re-read for each connection, which is fixed. The rate limit and IPv4 flag remain.
- No fix in these files undoes another one. send_prf_info, get_profound and resend_profound_inventory are the single ports of their Ruby methods. The only duplicate port found is the deck-level table (N2) and the SRP `ruby_hex` (N4).

## (C) Residual gaps
- `services/watch.rs` replay half of WatchDuel: not in this area.
- `chara_card_decks` association staleness in Ruby when `send_prf_info(…, r=false)` runs on a long-lived avatar is not modelled. Rust reads fresh rows. Earlier rounds judged refresh and association handling consistent, and I did not re-derive every caller's cache state.
- `World::rand` / Kernel stream identity for `select_dialogue_id`: whether the duel World RNG is the same stream as Ruby's Kernel#rand is a cross-area RNG question, not re-checked here.

## Coverage stats
- Ruby defs in scope: about 150 in total:
  - avatar profound/duel methods: 38
  - dialogue_weight/dialogue/chara_card: 13
  - watch_duel recording: 9
  - ulserver/command.rb: 27
  - srp.rb: 30
  - flash policy script: 1
  - 13 entry files
  - 16 script dispatch entries
- Reviewed: all of them.
- Not found in Rust: only dead or client-only Ruby. That covers the SRP client functions and validators, `init_revceive_command`, `check_db_connection` (DB_CONNECT_CHECK false), the Date::Format patch, `get_next_act_command_all` (it references an undefined `get_cnt`), and `current_percent`/`get_dialogue_id` instance helpers that are used only by admin tools.
- New findings: 4, all low (N1-N4). High: 0. Medium: 0.
