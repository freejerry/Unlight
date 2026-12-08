# Round 6 / Area B: db (dialogue, live_avatar*, profound, regist, scenario), services/lobby.rs, services/quest.rs (rb 1990ea3 vs Ruby)

Scope: open findings of r4/B-lobby-avatar.md, r5/interpreters.md, and r5/codec-model-loads.md B3/B4; every changed hunk (`git diff fec02d6 rb`) in db/{dialogue, live_avatar, live_avatar_items, live_avatar_money, live_avatar_parts, live_avatar_profound, live_avatar_quest, profound, regist, scenario}.rs, services/lobby.rs and services/quest.rs. Because the fixes depend on them, I also read the related hunks in db/achievement.rs (`mem_row`, `avatar()`, `set_progress_opt`, `NIL_NUM`, `unsaved_avatar_achievement_check`), db/duel_load.rs (`weapon_effect`, `ai_init`, `deck_cards_id`) and rule/entrant.rs (`nil_effect`).
I followed the blindness rules and ignored the parity claims in comments. A grep briefly showed a few lines of unlight-protocol/src/tests.rs and the diff showed the new `literal_tests` module in scenario.rs. I did not use either; every conclusion below comes from product code plus Ruby 2.7.8 runs (`ruby -e`) that I did myself.
Ruby paths are relative to app/server/src and Rust paths to server-rs/crates/unlight-server/src.

## (A) Status of earlier findings

### r4/B-lobby-avatar.md (new findings B1-B6)
| # | Status | Notes |
|---|---|---|
| B1 slot failure with NULL card_position | FIXED | live_avatar.rs:1091-1093 raises when deck_position or card_position is nil on the failure path, after the same DB writes. lobby.rs:690 then propagates the error before the failure packet, the flag clear and the finish packet. This matches Ruby's pack TypeError at lobby_controller.rb:64. The Ruby `///// error /////` log line before the raise is still not written (log only, and it existed before this round). |
| B2 live friend capacity after a second `cs_create_avatar` | FIXED | lobby.rs:844-856 plus `friend_memo_live` (set at :607-609, reset at :550/:573). A live memo becomes a snapshot of the old object (taken before `conn.avatar.insert`), a snapshot memo is kept, and with no memo the new `@avatar` is used live. I checked all the cases against player.rb:350-362: `@current_avatar` survives `@player.refresh`, the memo is set only by `create_friend_link` in the Lobby (Player#login runs on the Auth server's object), and a do_login that raises before `login_bonus_set` correctly stays live. |
| B3 apology TG_OWN_CARD with a nil count | FIXED (one residual) | achievement.rs:2433-2434 with `NIL_NUM`, and :2058 raises `nil.times` only once an own card is found, as avatar.rb:2306-2309 does. Still open: a missing id field is passed as 0, not nil. For TG_OWN_CARD that is `level = 0` instead of `level IS NULL` in the own-card filter, and the item log text differs. This needs operator data. |
| B4 log "0" vs "" for nil fields | STILL OPEN | lobby.rs:541, 639, 969, 1181 unchanged. |
| B5 quest `buy_item(shop, nil)` skips the `get_item(nil)` log | STILL OPEN | live_avatar_items.rs:282-292 still does not log. It is now also reached with a nil shop (see C). |
| B6 `unsaved_avatar_achievement_check` rewrites progress | FIXED | achievement.rs:665-674 reads the current value and writes only when it changed. |
| Older r4 carry-overs | | 03-F16/04-#19 `decks_num` refresh: STILL OPEN. 04-#13 stable scenario sort: STILL OPEN (scenario.rs:443 `sort_by` is stable; Ruby `sort!` is not). 05-N6 NULL `power` in part attach/detach: **FIXED** (live_avatar_parts.rs:253-263: no effect for type 0 or out of range, otherwise `nil` raises, as `-1*v` / `x += nil` do in avatar_part.rb:177-226). 05-N3 nil `article_id` used as 0: STILL OPEN (unreachable). Test hooks (`bonus_index`, combine/halls fixtures): STILL OPEN. The other STILL OPEN items in r4's table are untouched by this diff. |

### r5/interpreters.md
| # | Status | Notes |
|---|---|---|
| B1 achievement checks read avatar columns from the DB | FIXED | `Achievements::avatar()` (achievement.rs:763-775) now reads the engine's own refreshed row while `refreshed` is set, otherwise `mem_row`. `LiveAvatar::ach_live()` (live_avatar.rs:279-282) copies the connection's in-memory row into `mem_row`, and every LiveAvatar call site now goes through `ach_live()` (77 sites; no `self.ach.<method>(` left). Standalone engines (data.rs:110, regist.rs:164/257, Ruby `Avatar[id]`, which is not cached) read the DB. The readers of `avatar()` are run_check (level/win/quest_flag/quest_point/created_at), check_new_achievement (EVENT_DUEL_05), can_sale_start and get_item (server_type). New nil handling matches Ruby: level_check/duel_win_check/quest_clear_check/quest_point_check save a nil progress and then raise at `>=` (`set_progress_opt`); created_days_check with a nil created_at raises before the save; EVENT_DUEL_05 with a nil level raises. One residual risk, with no trigger found: if the engine refreshed and was not synced, and LiveAvatar then changed one of those columns in memory before the next `ach_live()` call, `avatar()` would prefer the stale `pending_row`. Every mutation site I checked (live_avatar_duel.rs:154-200, the quest paths) calls `LiveAvatar::refresh` first, which clears `refreshed`. |
| B2.1 non-literal Ruby makes the whole script fail | STILL OPEN (narrowed) | See section D for the supported and unsupported forms. |
| B2.2 leading-zero integers, `1__0`, `"\012"` | FIXED, with one new over-acceptance (N2) | `010`=8, `0_7`=7, `09`/`08`/`1__0`/`1_`/`0_`/`0x`/`0b`/`0x_1` are errors; `0x`/`0b`/`0o`/`0d` prefixes are accepted; `"\012"` is a newline, `"\400"` is NUL, `\x4`/`\x41` work, and `\xZZ` is an error. All checked against Ruby 2.7.8. `0o` alone is the exception: Rust gives 0, Ruby gives a SyntaxError. |
| B2.3 non-array Panel entries | FIXED, with one residual (N1) | `Lit::index` (scenario.rs:47-55): Array element, String/Symbol character, Integer bit (`-1[100]`=1), and NoMethodError for nil/true/false. All `s[1]` values are read first, then all `s[0]` values, in the same order as `panel_to_proc` then `stop_to_proc`. N1 is the residual: an empty nested Array in the joined text. |
| B2.4 non-Integer GiveItem arguments | STILL OPEN | scenario.rs:496-502 unchanged: a non-Integer id/num/sct is an error in Rust, while Ruby passes it to `get_treasures` (`[3,"12",1]` grants `AvatarItem["12"]`). |
| B2 log line `{c:?}` vs Ruby `Array#to_s`, plus `puts`/`p` to stdout | STILL OPEN (cosmetic) | scenario.rs:468. |
| B3 unknown `weapon_no` in a position without a chara | FIXED | duel_load.rs:250 no longer panics. The Weapon carries `nil_effect`, and entrant.rs:450-453 panics only inside the loop over existing chara positions, as entrant.rb:76-106 raises only for `@chara_cards[s]`. |
| C nil `Scenario#script` | FIXED | scenario.rs:309-325: the process-wide `SCRIPT_SET` is written only after a successful evaluation (Ruby assigns `@@script_set[id]` after `eval_script`). A nil script returns the last set evaluated for that id, otherwise it raises `first` for nil. That matches `@@script_str_set[id] != script` being `nil != nil` (false). One service per process (main.rs:90), as in Ruby. |
| C NULL dialogue content | FIXED | dialogue.rs now returns `Option`. quest.rs:468 and :627, game.rs:978 and watch.rs:1579 raise `force_encoding` for nil where the packet is built. The quest clear loop logs "" and then raises on that entry, after earlier entries were sent, as Ruby does. |

### r5/codec-model-loads.md
| # | Status | Notes |
|---|---|---|
| B3 quest `cards.size` / `cards[0]` bypass the CharaCard cache | FIXED | live_avatar_quest.rs:729-731 `deck_card_ids` now uses `duel_load::deck_cards_id`, which goes through `deck_cards_of` (the model cache) and adds the `positon` typo raise for 2 or more rows with a nil position. It is used by deck_has_chara (:1007), create_clear_log (`cards_id[0..2]` and `cards.size`, :1261-1266) and duel_deck_cards (`quest_use_cards` log). This matches chara_card_deck.rb:64-90/145-152 (`c if c` compaction). The unstable sort with equal positions is still the known uncertain item. |
| B4 `profound_start_set_up` existing-card check | FIXED | live_avatar_profound.rs:441-448 counts `card_inventories` rows of the duel deck, as avatar.rb:2173 `duel_deck.card_inventories.size > 0` does. |

## (B) Changed hunks reviewed (same unless listed in C)
- scenario.rs: `Lit::index`, octal/hex escapes, integer literal parser, `get_script_set`/`SCRIPT_SET`, Panel two-pass, `get_lobby_chara_scenario` returning (id, script) from both sources, `ach_live` in GiveItem.
- dialogue.rs: `Option` content through quest_start/quest_clear/duel_start.
- live_avatar.rs: `nm`, `ach_live`, `apply_refresh` (mem_row refreshed with the new row), slot failure nil raise.
- live_avatar_items.rs: `sale_list_opt` (key `"shop_type:"`, `shop_type IS NULL`, as `Shop.filter(:shop_type=>nil)` and `"shop_type:#{nil}"` give), `buy_article` with Option gems (`Integer <= nil` raises only for a matching row, after `price*amount`, matching `check_gems_coins_num`'s `&&` order), `heal_ap_force`/`get_gems` nil raise, the `ach_live` call sites.
- live_avatar_money.rs, regist.rs, live_avatar_profound.rs `check`/`write_notice`/rewards: `ach_live` only. live_avatar_profound.rs:153 `events_off` guard (Ruby `@event.send_profound_info_event ... if @event`); `ai_init` before `AI.chara_card_deck(core_monster_id)`; inventory count.
- live_avatar_parts.rs: part_effect order (type lookup, early return, nil power, nil column).
- live_avatar_quest.rs: `get_quest_id` nil clear_num (logs, `get_realty` draws `rand(MAP_REALITY_NUM)`, then raises, as quest_map.rb:80-85 does), `check_energy`/`energy_use`/`set_quest_point`/`floor_count_check`/`floor_count_up`/`quest_inventory_capacity`/quest_skip/map_skip `nm` raises, `quest_progress` Option and its callers (`flag+1`, `<= cap`, `> map_no`, `get_clear_capacity(nil)` → "comparison of Integer with nil failed"), quest start AP check order (energy nil raises before `quest.ap` nil), `deck_card_ids`, create_clear_log qp NULL.
- profound.rs: comment name/text stored as raw bytes (`CAST(? AS TEXT)`) and read back raw.
- lobby.rs: friend memo (A/B2), `ach_live`, `current_deck` nil raise (`sc_update_current_deck_index(nil)` pack), `sale_type` nil raise.
- quest.rs: `nils` bit mask (bit 0 is shop_id; a short body makes every later field nil, so shop nil implies inv_id nil), `buy_item_nil(None)`, `ai_init` before the nil-enemy raise (AI.chara_card_deck runs `AI.init` before `CharaCardDeck.get_cpu_deck(nil, pl)` raises at `@@CPU_DECK[nil]`), tower `floor_count_check` nil (`nil - 1`), dialogue nil raises.

## (C) New findings

### N1 (low, CONFIRMED, operator script data) An empty nested Array in a Panel entry's text: Ruby joins it as an empty element, Rust drops it
- Ruby scenario.rb:126-131: `str_set << s[1]` … `str_set.join(",")`. Ruby 2.7.8: `[[],"a"].join(",")` is `",a"`, `[1,[[],2]].join(",")` is `"1,,2"`, `[[],[]].join(",")` is `","`.
- Rust scenario.rs:58-63:
  ```rust
  Lit::Arr(a) => a.iter().for_each(|x| x.join_into(out)),
  ```
  An empty array adds no piece, so `[[],"a"]` gives "a".
- Scenario: `Panel:["x",[]],["y","Go"]`. Ruby sends `sc_lobby_chara_select_panel(",Go")` and Rust sends `"Go"`, so the client builds a different panel list. This existed before this round; r5 called it "same".

### N2 (low, CONFIRMED, operator script data) `eval("")`: an empty `FlagSet:` or `GiveItem:` line fails the whole script in Rust; Ruby gets nil
- Ruby scenario.rb:104-115: `eval($1)` with `$1 == ""` (or only blanks, or a `# comment`) returns nil, so the command is built (`[:flag_set_lobby_chara, nil]`, `[:give_item_lobby_chara, [nil]]`). It only fails if it is ever reached: FlagSet raises NoMethodError, and GiveItem raises ArgumentError (0 for 2..4).
- Rust scenario.rs:262-270 + :246-256: `eval("")` reaches the `_` arm with nothing to match, so it calls `fail()`. `eval_script` returns Err and `cs_lobby_chara_dialogue_start` raises before anything plays. scenario.rs:361 (`Lit::Nil => 0`) shows that nil was meant to be supported.
- Scenario: a script with a trailing `FlagSet:` line that no path reaches. Ruby plays the dialogue and Rust errors at start.
- Related, the same class: Rust also accepts `0o` (and `0O`) as 0 where Ruby has a SyntaxError (scenario.rs:241: `digits == 0 && radix != 8` exempts radix 8, but no valid octal form reaches that check with zero digits). Rust also accepts `:1a` as a Symbol where Ruby has a SyntaxError (scenario.rs:182). These are over-acceptances, the opposite of N2, and very low.

### Notes (not differences)
- `ai_init` (duel_load.rs:405-415) runs `cpu_deck_id(0..3)` once per process, as `AI.init`'s `@@init` does. The cached-deck existence check (duel_load.rs:441-449) belongs to the duel/AI area and I did not review it further.
- `buy_item_nil(None)` in Quest with both fields short: Ruby `buy_item(nil, nil)` → `get_sale_list(nil)`. Rust uses the same key and filter (see B).

## (D) The scenario interpreter compared with Ruby `eval`

Ruby evaluates the text after `Panel:` / `FlagCheck:` (wrapped in `[...]`) and after `FlagSet:` / `GiveItem:` as arbitrary Ruby in the Scenario instance (constants under `Unlight::`, instance methods such as `id`, the case's `$1`). Rust accepts one literal (scenario.rs:82-258) and treats anything else as an error, which fails the whole script at `cs_lobby_chara_dialogue_start`.

**Supported, with the same value as Ruby (checked):**
- `nil`, `true`, `false` (word boundary checked).
- Integers: decimal, `+`/`-` sign directly before a digit, `0x`/`0b`/`0o`/`0d` (either case), leading-0 octal, single `_` between digits (`0_7`, `0x1_F`, `1_000`). Rejected like Ruby: `09`, `08`, `0_`, `0_8`, `1_`, `1__2`, `0x`, `0b`, `0x_1`, `0d_1`, `00x1`, floats (`1.5`, `1e3`), `2r`, `3i`.
- Double-quoted strings: `\n \t \r \s \e \a \b \v \f`, `\nnn` octal (1-3 digits, masked to a byte, `\400` = NUL), `\xh`/`\xhh` (`\x` without digits is an error), `\\`, `\"`, `\8`/`\9`/other characters giving the character itself; `#{`, `#$`, `#@` are rejected.
- Single-quoted strings: only `\\` and `\'` are escapes.
- Symbols `:name` (ASCII alphanumeric and `_`).
- Arrays with nesting, trailing comma and blanks (ASCII space, \t, \n, \f, \r).
- Panel entries that are Arrays, Strings, Symbols or Integers (index semantics), labels from `s[0]`, and text from `s[1]` joined recursively with nil → "" (empty nested Array excepted, N1).
- FlagSet argument counting (Array → its length, nil → 0, otherwise 1), FlagCheck parsed but always the 2-for-1 ArgumentError, Jump with `[`/`]` stripped, `=label` and bare `=`, the dialogue regex and `AVATAR_NAME` replacement.

**Still different (Rust errors at start unless stated otherwise):**
1. Constants (`TG_AVATAR_ITEM`, `Unlight::X`), method calls (`1.to_s`, `id`, `nil?`), operators (`1+2`, `[1] + [2]`), `- 5` (minus, a space, then a digit; Ruby gives -5).
2. Floats, Rationals, Imaginary, Ranges, Hashes, `?a`, `%w[]`/`%i[]`/`%q()`, heredocs, adjacent string concatenation (`"a" "b"`).
3. Integers outside i64 (Ruby Bignum), including `-9223372036854775808`.
4. Escapes `\u`, `\u{}`, `\cx`, `\C-x`, `\M-x`.
5. `"#@ "`, `"#@1"`, `"#$ "`: Ruby treats these as literal text; Rust rejects them.
6. Symbols `:a?`, `:a!`, `:a=`, `:"quoted"`, `:@iv`, `:$gv`, operator symbols, and non-ASCII symbols. Also `:1a`, which Rust accepts and Ruby rejects (over-acceptance).
7. `0o`/`0O` alone: Rust 0, Ruby SyntaxError (over-acceptance).
8. Empty or blank `FlagSet:` / `GiveItem:` text (N2), and a trailing `# comment` there.
9. `\v` (0x0B) as a blank between tokens: Ruby accepts it, Rust rejects it.
10. Bytes `\x80`-`\xFF` (or octal `\200`-`\377`) that do not form valid UTF-8: Ruby keeps the raw byte in the packet, while Rust replaces it with U+FFFD (`from_utf8_lossy`, scenario.rs:177).
11. Non-Integer GiveItem id/num/sct (r5 B2.4): Rust errors when the command runs; Ruby calls `get_treasures` with them. A non-Integer genre is a no-op on both sides.
12. Labels that are Arrays are stringified with Rust `{:?}` inside `inspect` (`"\u{1b}"` vs Ruby `"\e"`, `"\xFF"`), so the jump key can differ.
13. The empty nested Array in Panel text (N1).
14. Cosmetic: the `[run_lobby_chara_scr]` log format, and Ruby's `puts $1` / `p command_set` stdout output.

## Coverage stats
- Earlier findings in scope: r4 B1-B6 (6), r5 interpreters B1, B2 (4 sub-items plus the log), B3, and two C notes (9), r5 codec B3/B4 (2), and the r4 carry-overs re-checked against the diff. FIXED: r4 B1, B2, B3 (count), B6, 05-N6; r5 B1, B2.2, B2.3, B3, both C notes; codec B3, B4 (13). STILL OPEN: r4 B3 (missing id), B4, B5; r5 B2.1 (narrowed), B2.4, log format; plus the r4 carry-overs not touched by the diff.
- Changed hunks in the 12 files: all reviewed (about 95 hunks; scenario.rs line by line, live_avatar_quest.rs every `nm` site checked against its Ruby expression).
- Ruby defs for the interpreter: scenario.rb 14/14 (get_script_set, eval_script, the 8 `*_to_proc`, get_scenarios, plus the cached `@@` variables), the avatar.rb lobby_chara methods 9/9 (flag_check/flag_set script methods unreachable, as before), and the lobby_controller lobby_chara handlers 8/8.
- New findings: 2, both low (N1 CONFIRMED, N2 CONFIRMED). No over-correction found in the friend-capacity, apology, slot-failure or achievement-avatar fixes.
