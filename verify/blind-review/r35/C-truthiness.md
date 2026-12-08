# Round 35 / C: Ruby truthiness and nil/type coercion, whole codebase

Reviewer: blind (no tests/fixtures/md/git log read). Tree: local `rb` = 9566c25. Ruby: app/server. Rust: server-rs/crates.
Language checks were run with Ruby 2.7.8 and the unpacked Sequel 4.49.0 + sqlite3 1.3.13 (scratchpad/gemhome). sqlx-sqlite 0.8.6 source was read from the cargo registry.

## Language and library facts confirmed (ruby 2.7.8 / Sequel 4.49)

| Fact | Evidence |
|---|---|
| `0`, `""`, `[]` are truthy | `x=0; x ? :t : :f` gives `:t` |
| `nil.to_i` is 0; `true.to_i` raises in plain Ruby... | `true.to_i` raises NoMethodError |
| ...but the server monkey-patches `TrueClass#to_i` to 1, `FalseClass#to_i` to 0, `NilClass#to_i` to 0 for the whole process | app/server/src/protocol/command/command.rb:186-203 |
| A Boolean protocol field is sent as `[v.to_i].pack('C')`: 2 gives `\x02`, 256 gives `\x00`, -1 gives `\xFF`, nil gives `\x00` | command.rb:178; `[256].pack("C")` is `"\x00"` |
| A Boolean protocol field is received as `unpack('C')[0]==0 ? false : true` | command.rb:101 |
| `1 == 1.0` true, `1.eql?(1.0)` false, `"1" == 1` false | ruby -e |
| Sequel 4.x SQLite stores booleans as 1/0 (`integer_booleans` defaults to true in both 4.0.0 and 4.49) | adapters/shared/sqlite.rb:101 (4.49), :124 (4.0.0) |
| `filter(:filler=>true)` generates `` WHERE (`filler` = 1) `` | Sequel 4.49 run |
| Sequel reads a `Boolean` column through `FALSE_VALUES = %w'0 false f no n' + [0]`: stored values 1, 2, 't', 'T', 'true', '', 'yes' read as `true`; 0 and 'f' read as `false`; NULL reads as `nil` | Sequel 4.49 run, output `[true, false, true, true, true, false, true, true, nil, true]` |
| sqlx-sqlite `bool` is compatible only with runtime types Bool/Int4/Integer and decodes `int64 != 0`. A TEXT or REAL value fails with "mismatched types". | sqlx-sqlite-0.8.6/src/types/bool.rs, value.rs:135-181 |
| Ruby 2.7 `Array#sort` with a block was stable on glibc in every tie test (merge-based `qsort_r`) | random 200-element tie tests |

## (A) Sites swept, with verdicts

How I found them: (1) grep every Ruby `if/unless/elsif/while/&&/||/?` whose operand is a schema column (353 integer/float/string columns from r16/schema.tsv), giving 165 lines; (2) grep every bare-variable condition (`if ret`, `if r`, `if v`, …) outside the feat bodies, about 330 lines; (3) all 29 `||=` sites and 94 `|| default` sites; (4) every `CACHE.set`/`cache_store.set` (115 sites) for values that may be `false`/`nil`/`0`/`[]`; (5) every `case` subject that may be a String; (6) every Boolean-typed protocol field (306 field uses across 13 servers) and its Ruby producers; (7) every boolean DB column (8 declarations); (8) on the Rust side, every `!= 0`, `> 0`, `unwrap_or(0) <cmp>`, `n(x) <cmp>`, `is_empty()` filter, `filter(|v| v != 0)`, and every `cache::get` call (70 sites).

| # | Ruby site | Rust site | Value that matters | Verdict |
|---|---|---|---|---|
| 1 | `is_get_bp`: quest_controller.rb:173 passes 0; readers multi_duel.rb:600 (`set_result` only for `:none`/`:proxy_ai`), avatar.rb:1563/1567/1568 (`== 1`), avatar.rb:3008-3009 (`!= 0`), chara_card_deck.rb:517 (`i*is_get_bp*…`), game_controller.rb:174/362/369 (`==1`) | services/quest.rs:432 `is_get_bp: false`; raid.rs:799 false; game.rs:945 `ml.get_bp == Some(1)` used only by the rule; the reward and exp use the separate `get_bp: Option<i64>` (game.rs:826 `map_or(1, v!=0)`, game.rs:837 bails on nil like `i*nil`, live_avatar_duel.rs:122 multiplies, :181 `== Some(1)`) | same. The quest and raid duels are AI duels, so `set_result` never runs and the bool is never read. The previous `true` (N30A-1) is now `false`. |
| 2 | match_log.rb:192 `if self.get_bp` (0 truthy) | match_log.rs set_finish | same (already checked in r30) |
| 3 | avatar.rb:3279 `clear_quest_deck`: `if deck_index` then `deck_index!=0 && …` | live_avatar_quest.rs:1171-1179 `let Some(di)` then `di != 0` | same |
| 4 | avatar.rb quest start / next_land `deck_index != 0` | live_avatar_quest.rs:985, :1024 | same |
| 5 | save_changes change detection for `+= 0` (energy_use, inc_quest_clear_num, set_quest_point, shorten_find_time 0 minutes, quest_skip) | live_avatar_quest.rs:574, :722, :1375, :1677, :1739 `if x != 0` | same (Sequel writes nothing when the value is unchanged) |
| 6 | lobby_controller.rb:43 `if e == 0`, :210 `unless ret == 0`, raid_controller.rb:615 `if err != 0`, raid_controller.rb:139 | lobby.rs:679, :1035, raid.rs:969 | same (explicit comparisons) |
| 7 | match.rb:34 `cpu?` = `@cpu_card_data_id != 0` | matching.rs:134 | same for integers. See finding C35-2 for a NULL `cpu_card_data_no`. |
| 8 | cpu_room_data.rb:85 `if self.cpu_card_data_no != ""`: an Integer is never `== ""`, so the 101 fallback is dead | matching.rs:1510-1514 (no fallback) | same. Integer vs String `!=` is always true. |
| 9 | match_controller.rb:115/449/549/642/703/763 `if abort_penalty` (CACHE value `true`) | matching.rs:342 `is_some_and(v != false)` | same (only `true` is ever stored; null is filtered by `cache::get`) |
| 10 | match_controller.rb:244 quickmatch_pair | matching.rs:1391-1392 | same |
| 11 | lobby_controller.rb:77-80 `(cache_tmp != nil) ? cache_tmp : false`, then sent as Boolean `to_i` | lobby.rs:126-132 (Null/None false, Bool as is, any other value true) | same (only `true` is stored). An operator-stored integer 2 would be sent as `\x02` by Ruby and 1 by Rust; not reachable. |
| 12 | lobby_controller.rb:390/512 serial error counters (`error_count+1`; nil falls to the else branch) | lobby.rs:144-157 | same |
| 13 | game_controller.rb:397 `cnt = 0 unless cnt` (integer cache) | game.rs:1152 `as_i64().unwrap_or(0)` | same |
| 14 | avatar.rb:4801 `quest_sent_ip_check` (`true`) | live_avatar_quest.rs:1462 `is_some()` | same (only `true` stored) |
| 15 | match_log.rb get_cache `MatchLog[x] if x`; delete_cache stores `nil` | match_log.rs:158-176 (null/false falsy) | same |
| 16 | `unless ret` cache misses for `0`/`[]` values: data_version caches (`0` truthy), shop.rb:73 (`[]`), quest_map.rb:147 (`[]`), card restriction / passive caches (`[]`), chara_card.rb:224 `slot_color_num` (`0`, key ignores colour), combine_case.rb:218 | live_avatar_items.rs:69, quest.rs:1079/1096, card_cache.rs:16-84, combine.rs:886, model.rs:32 (`if let Some`) | same. `cache::get` maps JSON null to None (Dalli nil) and keeps `0`/`[]`/`false` as hits. No Ruby `unless ret` cache stores `false`. |
| 17 | achievement.rb:166/175 `if self.exclusion` / `if self.set_loop` ("" truthy, `"".split` is `[]`) | achievement.rs:515-521 `unwrap_or("")` + ruby_split | same |
| 18 | achievement.rb:186-199 `get_items` (`i[0] != "S"`, `""[0]` is nil) and `get_selectable_items` (`include?("S")`, truthy bool) | achievement.rs:491-513 (`!starts_with('S')` keeps an empty segment, as `nil != "S"` does) | same |
| 19 | achievement.rb:154 `set_end_type != "0"` (nil != "0" true), :224 `get_end_at` (`nil.split` raises) | achievement.rs:524-537 `unwrap_or("0")` | DIFF only for NULL data, see C35-3. `get_set_end_at_record` has no caller. |
| 20 | avatar.rb:4254 `now_exclusion_list.size > 0 && …` | achievement.rs:1339-1344 `!is_empty()` | same (Ruby tests size, not truthiness) |
| 21 | avatar.rb:4146 `next_a_id = check_list[next_idx] if next_idx != 0 && …` | achievement.rs:1606-1609 | same |
| 22 | avatar.rb:4274 `i[3]||0` (achievement item 4th field) | AchEvent clear | same (0 stays 0, nil becomes 0) |
| 23 | avatar.rb:3877-3960 `info_str` `x||0`, `friend_max||10`, `part_inventory_max||30` | live_avatar info / lobby.rs:614, :859 `unwrap_or(10)` | same |
| 24 | avatar.rb:159/3503/3514/3524 `x = default unless x` (nil only) | regist.rs / live_avatar_items.rs:548-562 `unwrap_or(10)`, `unwrap_or(AP_INV_MAX)` | same |
| 25 | avatar_part.rb, quest.rb, charactor.rb, weapon_card.rb, passive_skill.rb `to_s` builders `(x||0).to_s`, `(x||"")` | master JSON dumps (dump_*.rb, built at compile time) | same (0 is kept) |
| 26 | chara_card_requirement.rb:109 `if list[k]` with `Hash.new{…}` (always truthy, creates `[]`) | live_avatar_items.rs:1108-1112 (every requirement is counted, 0 cards fails) | same |
| 27 | avatar.rb:1443-1456 `if ret` / `unless ret` / `if d` (deck check) | avatar.rs:452 `slot_check != 0` | same |
| 28 | avatar.rb:533 `if success` (bool), :825 `if i` (object) | combine.rs, live_avatar_parts.rs | same |
| 29 | avatar.rb:2385 `num = a_lot.num if a_lot.num` (0 truthy, so num can be 0 and `0.times` gives nothing) | live_avatar_items.rs lottery | same (`unwrap_or(1)` only on nil) |
| 30 | rare_card_lot.rb:179 `ret = q[rand(q.count)] if q` (`[]` truthy: `rand(0)` draw) | live_avatar_items.rs:869-878 | known (r-earlier N5), not re-reported |
| 31 | rare_card_lot.rb:210 `if rc.lot_kind && rc.rarity` (0 truthy; rarity 0 uses index -1) | ranking.rs:258 (PERCENT_CASH table not built; no server reads it) | dead in both |
| 32 | weekly_*_ranking.rb:133/217 `if log.avatar_id` / `if log.winner_avatar_id` (0 truthy, NULL skipped, `+= nil` raises) | ranking_update.rs:121-131 `let Some(w) … else continue`, nil `get_bp` raises | same |
| 33 | total_duel_ranking.rb:92/110, total_quest_ranking.rb:93 `if a.point` | ranking update | same (Option tested, not `!= 0`) |
| 34 | player.rb:461-462 friend_max nil checks | social.rs:427 | same |
| 35 | player.rb:595 `friend?` returns true/false; match_controller.rb:850-856 `host_avatar_id > 0 ? …` | matching.rs:1694 | same (C30-2 NULL player_id is known) |
| 36 | friend_link.rb:167-197 change/delete return booleans; lobby_controller.rb:269/283 `if ret` | lobby.rs friend confirm/delete | same |
| 37 | quest_controller.rb:150-153 `if enemy != 0 && …`; `if cpu_card_data && cpu_card_data.ai_rank` (0 truthy) | quest.rs:306 `enemy != 0`; ai_rank via Option | same |
| 38 | quest_controller.rb:349 `if ret` (get_quest event array) | quest.rs event | same |
| 39 | duel_controller.rb:453/464/706-767/1589/1600 `if ret`/`return unless ret` (arrays, `[]` truthy) | duel_ctrl.rs (`ret.truthy()`, V::A truthy) | same |
| 40 | duel_controller.rb:1607 high/low `if ret&&ret[3]` (bonus 0 truthy) | duel_ctrl.rs:988 `at(&ret,3).truthy()` (V::I(0) truthy) | same |
| 41 | rule/ai.rb:178/249/333/433 `if v`, `if @hand_value[l]` (arrays); :433 `case [v][1]` is always nil | ai.rs:599-602 | same |
| 42 | entrant.rb:918/934 `if i` (index 0 truthy) | entrant.rs discard / discard_table | same |
| 43 | channel.rb:241 `i = false … if i` | matching.rs next_channel | same |
| 44 | event_card.rb:91-101, weapon_card.rb:144-172, equip_card.rb:88-98 `ret = x.split("|") if x` (`""` truthy → `[]`) | card_cache.rs | same (r-earlier checked) |
| 45 | feat.rb:250-283/546-585 `if s[-1]`, `match(str).to_a[0]` (nil→`[]`→nil) | feat.rs / gen_feat_table.py | same |
| 46 | avatar_notice.rb:61 `if n` (integer count) | db notice clear | same |
| 47 | chara_card_deck.rb:73-77 `unless a.position` (nil only, then `a.positon = 2` typo raises NoMethodError) | duel_load / deck sort | already in prior rounds (NULL position) |
| 48 | chara_card_deck.rb:519-529 `self.exp = 0 unless self.exp` etc. | set_deck_exp | same |
| 49 | Every Boolean protocol field sent from a value that is not a strict bool: trap `visible`, card `reset`, cat `value`, `is_not_hostile`, move-phase `init/lock`, `bonus`, high/low `win`, `set_defeat_reward` (nil possible), `state_update`, watch replays (`args[…]`) | duel_ctrl.rs:122-132 `val()` (B→Boolean, I→byte, F→`to_i` byte, Nil→0); wire.rs:268-271 (Int → low byte, Nil → 0); watch.rs:202-210 `pack_bool` (nil/false 0, true 1, Number `to_i`, String `ruby_to_i`, other raises) | same, including the `to_i` monkey patch and the `pack('C')` wrap |
| 50 | Boolean protocol fields received (`cs_*_card_add dir`, `cs_card_rotate up`, `cs_achievement_clear_check notice_check`, `cs_change_profound_config set_defeat_reward`) | unlight-protocol build.rs:95 (`bool`, nonzero true) | same |
| 51 | Boolean DB writes: invite_logs.invited, profound_inventories.found/defeat, profounds.set_defeat_reward (`f` from the packet is a bool) | regist.rs:158/183 `invited = 1`, profound.rs:424 `q.bind(bool)` → Int 1/0 | same (Sequel stores 1/0) |
| 52 | Boolean filters: `InviteLog filter(invited: false)`, `EventCard.filter(:filler => true)` | regist.rs:105 `invited = 0`, ranking.rs:253 `filler = 1` | same SQL (`= 0` / `= 1`) |
| 53 | Boolean DB reads where the stored value is not 0/1/NULL | duel_load.rs:111-115 (`Option<bool>`), profound.rs:850-851, rule/live.rs:56-63 `ec_of` | DIFF for operator data, see C35-1 |
| 54 | avatar.rb:3819 `free_duel_count > 0 || energy >= ap` (nil raises) | matching.rs:964 `unwrap_or(0)` | same with schema defaults (`free_duel_count`, `energy` have defaults; NULL only by hand). Recorded as residual. |
| 55 | raid.rs:953, quest.rs:733 `n(level) >` ; live_avatar_profound.rs:191 `n(score) > 0`; combine.rs:1260 `n(exp) > 0`; avatar.rs:124 `exp > 0`; achievement.rs:1426 `loop.unwrap_or(0) > 0` (Ruby `nil > 0` raises) | as listed | same with schema defaults (`level=1`, `score=0`, `exp=0`, `loop=0`); NULL only by hand |
| 56 | avatar.rb:5015-5025 scenario flag `==`/`!=` String vs stored value | scenario.rs | prior scenario rounds (typecast), not re-reported |
| 57 | `case` subjects that could be Strings (avatar.rb:4601 `get_rank(t)`, data_controller.rb:105 `case kind`, achievement.rb:225 `case type.to_i`, duel_controller.rb:141 `case code`) | data.rs, achievement.rs:529 | same (all subjects are Integers from packets or `to_i`) |
| 58 | `!!x` | (none in Ruby) | n/a |
| 59 | `nil.to_s` in string interpolation sent to clients | to_s helpers (watch.rs:157, duel_ctrl.rs:143 give "" for nil; `{:?}` only in logs) | same |
| 60 | `Integer == Float` (`1 == 1.0`) in cached watch values | watch.rs:141-146 `eq` compares as f64 | same |

## (B) Findings

Client-reachable: none found. Every client-reachable truthiness site matches. That includes the Boolean-field `to_i` patch and the 0/`[]`/`""`-truthy branches.

Operator-data-only:

### C35-1 (low, CONFIRMED by library tests; operator data only): boolean columns holding anything other than 0/1/NULL
- **Ruby/Sequel 4.49.** A column declared `Boolean` is read through `FALSE_VALUES`. Verified on a real table: stored `1, 0, 2, 't', 'T', 'f', 'true', '', NULL, 'yes'` read as `[true, false, true, true, true, false, true, true, nil, true]`.
  - The declarations are `event_cards.filler`, `profound_inventories.found/defeat`, `profounds.set_defeat_reward`, `invite_logs.invited`, `friend_links.invated` and `comeback_logs.comebacked` (schema rows from r16/schema.tsv).
- **Rust**, on the same values:
  - `duel_load.rs:111-115` reads `filler` as `Option<bool>` through sqlx (`sqlx::query_as::<_, (i64, Option<i64>, Option<i64>, Option<bool>)>("SELECT id, event_no, max_in_deck, filler FROM event_cards …")`). sqlx-sqlite accepts only runtime INTEGER for `bool` (types/bool.rs `compatible`), so any TEXT value (`'t'`, `'T'`, `'true'`, `''`, `'yes'`, `'f'`) or REAL fails the whole query with "mismatched types". Ruby loads the cards. `profound.rs:850-851` (`found`, `defeat`) and the `set_defeat_reward` reads behave the same way.
  - `rule/live.rs:56-63` `ec_of` (the per-slot `EventCard[id]` lookup in duel_load.rs:365-368) decodes differently again. `Number(n) => n.as_i64() == Some(1)` makes 2 read as false (Sequel: true; sqlx path: true). `String(s) => s == "t" || s == "true" || s == "1"` makes `'T'`, `'TRUE'`, `''` and `'yes'` read as false (Sequel: true).
- **Trigger:** an operator writes `filler = 't'` into event_cards (for example with the sqlite3 CLI, or by importing a dump made with `integer_booleans = false`).
  - Ruby builds duels normally, with that card counted as a filler.
  - Rust's master load errors with a sqlx decode error.
- With `filler = 2`, Ruby treats the card as a filler in both the master list and the per-slot lookup. Rust treats it as a filler in the master list (sqlx `!= 0`) but not in `ec_of`.
- The shipped CSV has only "0"/"1" (102/3 rows), and both importers write 0/1, so normal data never triggers this.

### C35-2 (low, LIKELY; operator data only): `CpuRoomData#cpu_card_data_id` / `rule` NULL
- Ruby cpu_room_data.rb:84-90: `if self.cpu_card_data_no != ""`. An Integer is never equal to `""`, so this always returns the raw column, `nil` included.
- match_controller.rb:301 then does `Match.create_room(…, room.rule, 0, 0, room.cpu_card_data_id)` with nil, and `Match#cpu?` (match.rb:35) is `nil != 0`, which is true. The room is a CPU room, and `MatchLog::create_room` stores NULL `cpu_card_data_id`. game_controller.rb:44 `== PLAYER_MATCH` is then false, so the game takes the AI branch, where `AI.chara_card_deck(nil)` / `CpuCardData[nil]` fails.
- Rust matching.rs:1510-1514 `pick`: `rule.unwrap_or(0)`, `cpu.unwrap_or(0)`. A NULL `cpu_card_data_no` becomes 0, so `is_cpu()` (matching.rs:134) is false and the room is a player-match room. A NULL `rule` becomes RULE_1VS1 instead of nil.
- **Trigger:** a CpuRoomDatas row with an empty `cpu_card_data_no` (the column default is 0, and the shipped ja/thai CSVs have no blanks), picked by a ladder CPU match.

### C35-3 (low, CONFIRMED by code; operator data only): Achievement `set_end_type` NULL
- Ruby achievement.rb:224 `type,val = self.set_end_type.split(":")` raises NoMethodError on NULL. It runs from avatar.rb:4393 (`check_new_achievement`), so creating that achievement inventory fails at that point.
- Rust achievement.rs:525 `self.set_end_type.as_deref().unwrap_or("0")` gives "no end_at" and creates the inventory.
- Column default "0"; shipped CSV values are only "0" (1159) and "1:1" (46). An empty string behaves the same on both sides (`"".split` is `[]`, and `nil.to_i` is 0).

## (C) Residual gaps
- The feat and passive bodies in chara_card.rb (≈26k lines; 118 `if buffed`, the `@feats_enable[...]` flags, `@cc.status` arrays) were not re-swept line by line. They are booleans or arrays in Ruby, and earlier feat rounds already compared truthiness (`V::truthy`, `V::I(0)` truthy). I spot-checked `@gatherer_tmp_table`, `@awcs_stack`, `cure_status` and the AI `case [v][1]`.
- NULL-only differences in comparisons (`nil > 0` raising vs `n()`/`unwrap_or(0)`, sites 54-55) are listed but not raised as findings: each column has a schema default, and r16 B-null-audit owns NULL handling.
- Other non-truthiness observations made along the way, not counted:
  - The RareCardLot `PERCENT_CASH` key differs: Ruby uses a dirname-derived key with the computed table, Rust stores `[]` under "percent_cash_src_model". No server reads it.
  - `Array#sort` stability was rechecked and holds.

## Coverage stats
- Ruby condition sites examined: 165 column-operand lines, about 330 bare-variable lines (outside feat bodies), 29 `||=`, 94 `|| default`, 115 cache writes, 60+ `case` subjects, 306 Boolean protocol field uses (34 distinct producers checked), and 8 boolean column declarations.
- Rust sites examined: 70 `cache::get`, 47 `!= 0`/`== 1`-as-flag sites, 7 defaulted comparisons, and 5 `filter(…0)` sites.
- Every site was assigned a verdict in table (A); 60 grouped rows.
- Findings: 0 client-reachable; 3 operator-data-only (all low): C35-1 CONFIRMED, C35-2 LIKELY, C35-3 CONFIRMED.
