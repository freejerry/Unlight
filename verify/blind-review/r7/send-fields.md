# Round 7: typed send fields, nil and wrong types per call site, and force_encoding side effects

Scope: every `sc_*` send in app/server/src (controllers, protocol/*.rb, model event methods that controller handlers pass on, duel event handlers), compared with the Rust send sites (services/*.rs, db/avatar.rs, duel_ctrl.rs, unlight-protocol wire.rs `encode_named`).
Repo on branch `rb` (checked). Blindness rules kept: no tests/, fixtures, tools/compare, tools/legacy, READMEs, commit messages or memory were read. Ruby facts were checked with ruby 2.7.8 (scratchpad r7/sf/frozen_ai.rb, plus one-liners).

Ruby send semantics used (command.rb `gen_send_cmd` / `type_send_res`, see r5 A2):
- int `[v].pack('N')`: nil, String or Symbol raise TypeError. A Float is truncated (NaN/Inf raise). Out-of-range Integers keep their low 32 bits; a Bignum above 2^64 does not raise either (`[2**64+5].pack('N')` = 00000005).
- char `[v].pack('c')`: the same, keeping the low 8 bits.
- Boolean `[v.to_i].pack('C')`: nil gives 0, true 1, false 0, an Integer its low byte, a Float `to_i`.
- String: `[v.bytesize].pack('N')`, then **`v.force_encoding("ASCII-8BIT")` on the caller's object**, then the bytes. nil, Integer or Symbol raise NoMethodError (`bytesize`). A frozen String raises FrozenError from `force_encoding`. That check runs even when the encoding would not change.
- A raise inside a send aborts the handler. Packets already queued stay queued (net.rs keeps `pending` on error, as EventMachine does). In Ruby, a raise inside an engine event listener also leaves the engine step it was called from.

## (A) What was covered

### A1. Inventory
- r5's argument dump (scratchpad r5/calls.txt, 1448 typed arguments) was re-classified (scratchpad r7/sf/classified.txt): literal 216, constant 61, `.size` 44, built string (`join`/interpolation) 24, `to_i`/`truncate` 8, literal string 5, value expression 1051.
- 21 splat sends were expanded through their producers: `get_avatar_info_set`, `get_other_avatar_info_set`, `get_achievement_info_set`, friend list, `Channel.get_channel_list_info`, `sc_achievement_clear(*ret)`, `sc_create_deck_success(*ret)`, `sc_update_combine_weapon_data(*ret)` (both producers), `sc_resend_profound_inventory(*ret)` (`send_prf_info`; the 14-value `resend_profound_inventory` event is never fired), `sc_get_quest_treasure`, `sc_event_quest_*`.
- Dynamic sends: lobby `self.send(c.first,*c.last)` (scenario commands) and watch `self.send(cmd[:func], cmd[:args])`.
- Rust: 320 `send::sc_*` call sites (scratchpad r7/sf/rs_calls.txt) plus duel_ctrl.rs `val()`/`s()`/`i()`/`b()` into `encode_named`.

### A2. Value domains checked per category

| Category | Ruby value set reaching the field | Rust | Result |
|---|---|---|---|
| Avatar columns (gems, exp, level, energy, point, win/lose/draw, pows, maxes, ...) | Integer; NULL only through corrupt data (schema defaults). Float `+=` from `tmp_exp`/`tmp_gems` is truncated by the Sequel integer typecast on assignment | `n()`/`pk()`/`nm()` per site; live_avatar_duel.rs `trunc()` reproduces the typecast | same (NULL sites were covered in earlier rounds) |
| Time-derived ints (`get_next_recovery_time`, `get_sale_limit_rest_time`, `get_end_at`, buff `limit_time`, `update_remain_time`) | `(t1 - t2).to_i` Integer, can be negative (buff limit) | i64 `as u32` | same (two's complement) |
| Reward/duel finish ints (`tmp_gems`/`tmp_exp`, `total_gems`/`total_exp`) | Float; truncated by `.truncate` or by pack | `.trunc() as i64 as u32`; game.rs keeps `(a*b)*0.01` and quest/raid keep `a*(b*0.01)` as in Ruby | same |
| Boolean fields outside the engine (`exchange`/`combine` success, `vanish_part` alert, inventory update check, `room_friend_info`, `set_defeat_reward`, deck max check) | true/false; `set_defeat_reward` may be nil (sends 0) | bool; `unwrap_or(false)` | same. `exchageable` is a NoMethodError in both (lobby.rs:1081) |
| Boolean fields filled from the engine (duel_ctrl `val`) | true/false in shipped data; an Integer/Float/nil would send `to_i & 0xFF` | `encode_named`: `(Boolean, Int)` → low byte, `(Boolean, Nil)` → 0; V::F → `as i64` | **r5 B2 is FIXED** (wire.rs:269-271, duel_ctrl.rs:120-131) |
| int/char fields from the engine given nil | TypeError | `Value::Nil` into int/char/String panics. The panic is caught by `rescued` (net.rs:183) like a Ruby exception | same |
| char fields with out-of-range Integers (deck sizes, distance, deck positions, `size`, hp sets) | low 8 bits | `as i8` from i64 or u32 | same |
| String fields from master/model rows (story fields `||""`, action card image/caption `||""`, dialogue content, profound hash, quest log text, notice body, weapon `restriction`) | String, or nil (raises) where no `||""` guard exists | `unwrap_or_default` only where Ruby has `||""` (data.rs:265-272); `pk_str`/`ok_or_else` where Ruby raises (raid_data.rs:241, game.rs:978, quest.rs:468/627, watch.rs:1579); `restriction` NULL: Ruby `weapon_cards.restriction` defaults to "" (MySQL LOAD DATA keeps '') | same, except the avatar-name sites in **N2** |
| Strings built by `join`/interpolation | fresh, never frozen | fresh | same |
| Frozen strings (FrozenError) | `nil.to_s`, `true.to_s`, `false.to_s`, Hash string keys, `.freeze` (none in src), `Module#name` (frozen since 2.7) | — | no sends of these, but `Module#name` (`AI.name`) is `force_encoding`d in duel handlers: **N1** |

### A3. force_encoding mutation: every String object passed to a send that is not freshly built

The sender changes the caller's String to ASCII-8BIT. That is only observable later for non-ASCII content: `==` and Hash lookups against a UTF-8 copy fail, concatenation or `gsub` with non-ASCII UTF-8 raises Encoding::CompatibilityError, and `inspect` escapes the bytes. For ASCII-only content, ASCII-8BIT and UTF-8 compare and hash equal.

| Retained object sent | Later use in Ruby | Effect |
|---|---|---|
| `@avatar.name` in `sc_avatar_info` (`self.name||""`, avatar.rb:3878). Data server login (data_controller.rb:236) | `get_achievement_info_set(true)` refreshes right away, so new value objects | none |
| same, Lobby `cs_create_avatar` (lobby_controller.rb:95) | stays ASCII-8BIT until the next `@avatar.refresh`. Later readers of `self.name` (ranking updates, `invite_succeed`, `send_quest` notice, `set_quest_log`) all `refresh` first. The notice path joins with ASCII only | none found |
| Opponent `current_avatar.name` in `sc_determine_session` (duel_controller.rb:170) | forced back with `name.force_encoding("UTF-8")` on the next line. The same object is `@duel.avatar_names[k]`, which every audience string forces to UTF-8 before `gsub` | none |
| `SPECIAL_MESSAGE_SET[...]` / `ATTRIBUTE_REGIST_MESSAGE_SET[...]` constants (entrant.rb:1019-1034 return the constant itself when there is no `arg`); `sc_message(ret.force_encoding("UTF-8"))` then changes it to ASCII-8BIT for the whole process | next use is `force_encoding("UTF-8")` again, or `gsub("__DAMAGE__", digits)` (ASCII pattern and replacement: compatible). The watch cache stores the ASCII-8BIT object (Marshal); the Watch server forces UTF-8 before sending | same bytes on the wire; only the memcached image differs (Rust uses JSON there anyway) |
| `AvatarNotice#body` (Lobby/Match/Raid `get_notice`, avatar.rb:4677) | every AvatarNotice method and `write_notice` refresh first (avatar_notice.rb:58, 96, 120; avatar.rb:4738) | none |
| Match `@id`, `@name`, `@info_str` (match.rb:244-249) | `room_info` and `room_list_info_str` force UTF-8 before each join | none |
| GlobalChat `key`, `name`, `help` (global_chat_controller.rb:107-118) | keys are client ASCII-8BIT strings already, `name` comes from a fresh `Player[...]`, `help` from memcached | none |
| `QUEST_PRESENT_AVATAR_NAME_NIL` (`'n'`, common_constants.rb:1017) via `quest_get_event` | ASCII only | none |
| Lobby scenario dialogue lines (`[:sc_lobby_chara_dialogue,[txt]]`, scenario.rb:121, kept in `@lobby_chara_script_list`) | `run_lobby_chara_script` logs `"#{@lobby_chara_script_list[i]}"` (Array#inspect) before each send. After a jump back, the line is ASCII-8BIT and logs as `"\xE3\x81..."` | log only. Rust logs a Rust `Debug` format anyway (scenario.rs:468) |
| `base_sci.card.restriction`, `finder.name`, story/dialogue/quest-log contents, deck names, item/serial names | fresh objects (cache-plugin unmarshal or string building), not reused after the send | none |

Encoding::CompatibilityError from a sent string being reused: no reachable case. The code forces UTF-8 before almost every reuse.

## (B) New findings

### N1. AI duels: `AI.name` is a frozen String in Ruby 2.7, and `force_encoding` on it raises FrozenError in four duel handler families. Rust does not raise (high under Ruby 2.7; no difference under Ruby ≤ 2.6. CONFIRMED by code and by running it)
- Ruby rule/multi_duel.rb:93 `@avatar_names = [pl.name, foe.name]`. In AI duels one side is the class `AI`: game_controller.rb:75/85 (`MultiDuel.new(AI, …)`, AI is index 0), quest_controller.rb:169-170 and raid_controller.rb:49-50 (AI is index 1). `AI.name` is `Module#name`, which Ruby 2.7 returns frozen ("Unlight::AI"; no override in rule/ai.rb or BaseEvent).
- duel_controller.rb runs `avatar_names[k].force_encoding("UTF-8")` whenever `avatar_names` is set, with or without a watcher:
  - :506 `duel_determine_move_phase_handler` (k = initiative winner). It raises after `sc_message_str_data(INITIATIVE)`, `sc_duel_determine_move_phase` and `sc_message_str_data(DISTANCE)`, before `set_cache_act_command`.
  - :639 `duel_battle_result_phase_handler` (k = `duel.initi[0]`). This is the first statement, so it raises **before anything is sent**, including `sc_duel_battle_result_phase`. `initi` swaps every battle (multi_duel.rb:503), so the AI is `initi[0]` in one battle of every turn.
  - :1187-1193 / :1207-1213 trap action handlers (`@foe` = AI for the AI's traps). It raises after `set_message_str_data`, before `sc_entrant_trap_action_event`.
  - :1313 / :1323 buff-on handlers (`name_idx` = AI side). It raises after `sc_buff_on_event` and the state message.
  ```ruby
  audience_str_data = [DUEL_MSGDLG_BTL_RESULT,DUEL_NAME_WATCH.gsub("__NAME__",duel.avatar_names[duel.initi[0]].force_encoding("UTF-8"))] if duel&&duel.avatar_names
  ```
  ruby 2.7.8 (scratchpad r7/sf/frozen_ai.rb): `#<FrozenError: can't modify frozen String: "Unlight::AI">`. The raise leaves the listener and the engine step (the rule engine has no rescue). It is caught and logged by `do_command` or by the quest.rb/raid.rb/game.rb `MultiDuel.update` timer rescue. The rest of that engine step does not run.
- Rust: duel_ctrl.rs:245-248 `watch_name` does `DUEL_NAME_WATCH.replace("__NAME__", &w.duel.avatar_names[k])` with no frozen check. It is used at :1049 (DetermineMove), :1104 (BattleResult; also only computed when `ret[0]` is empty, while Ruby evaluates it unconditionally first), :1352 (TrapAction; Rust sends `sc_entrant_trap_action_event` before it), :1422 (BuffOn). game.rs:881, quest.rs:426 and raid.rs:763 put the literal `"Unlight::AI"` in `names`, so the name is copied but not its frozenness.
- Scenario: any Quest, Raid or Game CPU-match duel. On turn 1, the battle where the AI attacks raises in Ruby 2.7 before the battle result is sent. Rust sends it and the duel goes on. The same happens on any turn the AI wins initiative, sets a trap or receives a buff.
- Ruby version caveat: before 2.7, `Module#name` returned a new unfrozen string, so there is no raise. The original targets the 1.9.2 era (ulserver.rb:302 and match_controller.rb:7 check `RUBY_VERSION == "1.9.2"`). This difference exists only if Ruby 2.7 semantics are the reference, as this review's frozen-string checks assume. Under 2.7 it makes every AI duel stall, which suggests the shipped original never ran on 2.7. **The main session must decide which Ruby version is the reference.** The same caveat applies to every FrozenError item (`nil.to_s` and friends are also frozen only from 2.7).

### N2. NULL `avatars.name`: Ruby raises at the String field or at `force_encoding`; Rust sends or uses "" (low; needs a NULL avatar name, so UNREACHABLE in normal play; CONFIRMED by code)
Same family as r1 02-small-services #12 (GlobalChat), not reported before for these servers:
- Game PvP start. game.rs:279 `side_deck` gives `av.row.name.clone().unwrap_or_default()`, and that name is sent as `sc_determine_session.foe` (game.rs:853-854 → :979). Ruby duel_controller.rb:170 runs `sc_determine_session(id, nil, …)`, so `nil.bytesize` raises NoMethodError: no determine_session, no `set_duel_handler`, no `sc_three_to_three_duel_start` (game_controller.rb:50-55). The MultiDuel already exists. Rust sends `foe=""` and starts the duel.
- Watch finish. game.rs:616/623 store `winner = ""`, while Ruby game_controller.rb:256-266 stores nil. The Watch server then runs `sc_watch_duel_finish_event(true, nil)` (watch_controller.rb:1214) → NoMethodError, so no finish event and no `release_object`. Rust watch.rs:1304 sends `""`.
- Duel `avatar_names` for the human side. game.rs:881, quest.rs:426, raid.rs:747/763 use `unwrap_or_default()`. Ruby `nil.force_encoding` raises NoMethodError in the N1 handler families whenever the human side's name is used (initiative won by the player, the player's traps or buffs).
- How a NULL name could arise: `Avatar.regist` always assigns the client's String (never nil), so only an operator edit or corrupt data. Report only for completeness.

### Status changes
- **r5 B2 → FIXED.** A non-boolean value in a Boolean send field now encodes as Ruby `to_i` (low byte, nil gives 0): wire.rs:269-271, duel_ctrl.rs:120-131.
- **r5 C2 (FrozenError/force_encoding side effects) → closed.** A3 shows no reachable wire difference from the mutation. The only FrozenError source is N1.

## (C) Residual gaps
- The engine-produced values in the ~650 duel/watch handler arguments were checked by type class (`val()` mapping, nil, Boolean, Float). Whether each feat can put nil into an int/char/String field was not re-traced feat by feat (feat reviews' scope). Both sides raise there anyway (panic caught by `rescued` vs TypeError). What differs is only how much of the engine step ran before the raise, and that ordering was not re-verified per handler.
- N1's downstream effect in Ruby (exactly how the context-driven engine stalls or resumes after an exception in a listener) was not simulated. The finding is limited to "Ruby raises at these points, Rust does not".
- Rust stores the watch cache as JSON and Ruby as Marshal with per-string encodings (A3 row 4). This only matters for a mixed Ruby/Rust deployment sharing memcached.
- Per-site NULL handling for non-name model columns was taken from earlier rounds (r2–r6 per service) and not repeated here. The spot checks (slot failure positions, story fields, profound hash, raid score/rank, combine data) agreed with Ruby.

## Coverage stats
- Ruby: 1448 typed arguments in 606 send calls (r5 dump), 21 splat sends expanded, 2 dynamic dispatchers. Every non-literal, non-built argument outside duel/watch (≈400) was classified by value domain. Duel/watch arguments (≈650) were classified by mechanism.
- Rust: 320 service send sites and duel_ctrl `val`/`encode_named` read. All `unwrap_or*` / `n()` defaults in services/*.rs (105 hits) were triaged. The name defaults gave N2. The others match a Ruby `||` default, or are not sent.
- force_encoding: 13 retained-object send sites traced to their later uses (A3).
- New findings: 2 (N1 high, dependent on the Ruby version; N2 low, unreachable without corrupt data). Status changes: r5 B2 fixed, r5 C2 closed.
