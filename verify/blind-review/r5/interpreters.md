# Round 5: table interpreters, the lobby scenario interpreter, and dialogue selection

Scope: how the Rust code executes the entries of the generated tables, compared with how Ruby evaluates or `send`s the same entries. The tables are `achievement_conditions.json`, `item_effects.json`, `weapon_effects.json`, `quest_constants.json`, `regist_constants.json` and `reward_constants.json`. Also in scope: the lobby chara scenario interpreter (`db/scenario.rs` against `scenario.rb`, the avatar.rb `*_lobby_chara*` methods and lobby_controller.rb:437-507) and dialogue selection (`db/dialogue.rs` against `dialogue.rb`, `dialogue_weight.rb` and `CharaCard::duel_start_dialogue`).
Blindness rules were respected: I read no tests, fixtures, tools/compare, tools/legacy, READMEs or commit messages.

The script that lists the distinct data forms is `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/review/r5/int/forms.py`. It groups the achievement entries by check, args shape and any_time, the item entries by effect and arg shape, and the weapon entries by key set. `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/review/r5/int/we.rb` compares `WEAPON_EFFECTS` with its JSON.

---

## (A) What was covered

### A1. achievement_conditions.json → `Achievement#cond_check` / `progress_update` / `send(CONDITION_SET[cond][0], ...)`

How Ruby uses the table: `cond_check` (achievement.rb:242) and `progress_update` (:278) call `self.send(sym, avatar, v, inv, s_cond[, card_list|add_point])`. `get_progress` (:2283), `get_card_check_achievement_ids` (:93), `is_chara_card_check` (:112), `get_card_level_record` (:121), `is_any_time_check` (:289) and `get_inheriting_progress` (:2262) read the table directly. `get_cond_info_str` and `get_data_csv_str` are dead: nothing in app/server calls them.

Where Rust interprets it: achievement.rs:93-160 loads the table (id 0 has `check: null` and is skipped). `cond_check` is at :1386, `run_check` at :1422, `chara_card_check` at :1731, `cleared_achievement_progress_update` at :1350, `get_progress` at :336 and `get_inheriting_progress` at :319.

The script found 45 distinct forms (check, args shape, any_time). Every check name in the data has an explicit Rust arm, and the `other =>` warn arm is unreachable with the shipped data (verified by script). Results per form:

| check (args shape, any_time) | Ruby | Rust | status |
|---|---|---|---|
| level_check (int, T) | :1512, in-memory `avatar.level` | :1426, **DB read** | value same; source differs (B1) |
| duel_win_check (int, T) | :1520 `avatar.win` | :1431 DB | as above (B1) |
| quest_clear_check (int, T) | :1528 `get_quest_flag(v)` (map < 2008 → in-memory `quest_flag`; otherwise an EventQuestFlagInventory that is created if missing) | :1436, :1815 + `AvatarState::event_flag` (same creation, keeps the last match) | same; the map < 2008 source differs (B1) |
| friend_num_check (int, T) | `avatar.player.confirmed_friend_num` ×2, never cached (`unless` bug) | :1441, :1831 (one count; cache read only) | same |
| item_num_check ([int,int], T) | `item_count(v[0])` ×2 (refreshes each time); compares with v[1] | :1446 (one refresh) | same (an extra refresh has no observable effect) |
| halloween_check ([int×3], T) | `r_list & v`, `v.sort! == r.sort!` (mutates the constant, which is already sorted) | :1451 dedup and sort | same |
| item_check ([int×27], T) | no progress write | :1478 | same |
| item_complete_check ([int×7], T) | :1575 | :1487 | same |
| item_calc_check ([[int×n],int], T/F; incl. CHARA_VOTE_ITEM_ID_LIST) | reloads `item_inventories` once, then `item_count(i,false)` | :1500 `item_count_no_refresh` | same |
| item_set_calc_check ([[int×1..5],int], T/F) | 6-bit packing, cap 63 | :1508 | same (max 5 slots, shift ≤ 24) |
| chara_card_check ([[int,int]×1..3], F) | only `if card_list != nil`; the `is_update == false` / else split | :1407 + :1731 | same (the `is_update` key is always a boolean at the 4 Ruby call sites) |
| chara_card_deck_check ([int×3], T) | `v == cards_id` | :1531 | same (r4 F8) |
| quest_no_clear_check (int, F) | `+1`, `>= v`, then `achievement_check([345])` for the 20 rare ids | :1654-1665 | same (default args true/false match) |
| duel_clear_check / duel_clear_win_check / quest_present_check / record_clear_check (int, F) | `+1`, `>= v` (s_cond ignored) | :1654 | same |
| get_card_level_check ([int,int,bool,int], F) | `+1`, `>= v[3]` | :1690 | same |
| get_rare_card_check (int, F) | graph/filter/count | :1668 | same |
| week_duel_clear / get_weapon / week_quest_clear / find_raid_profound / raid_btl_cnt / multi_quest_clear / invite_count / raid_boss_defeat / get_part / daily_record_clear / other_raid_btl_cnt / use_item / self_raid_claer (int, F) | `+1`, `>= (success_cond \|\| v)` | :1691-1704 `s_cond.unwrap_or(v)` | same |
| quest_point_check (int, T) | `avatar.quest_point`, `>= s_cond\|\|v` | :1555 DB | same value; source differs (B1) |
| weapon_multi_num_check ([[int×4],int], T) | `get_some_weapon_list` (refresh; nil → raise on an empty list) | :1560 | same |
| raid_all_damage_check (int, F) | SQL `sum` with `created_at > inv.created_at` | :1589 | same (log line missing: r1 F10) |
| created_days_check (int, T) | `(now - avatar.created_at).divmod(86400).first` | :1615 `num_seconds().div_euclid` | same (floor equals trunc-then-floor for positive values) |
| event_point_check (int, F) | `+= point`, CACHE.set, returns false, only if `add_point > 0` | :1411 | same |
| event_point_cnt_check ([int,int], T) | CACHE.get or raise | :1621 | same |
| other_duel_cnt_check (int, F) | match_log distinct opponents | :1705 | same (log lines missing: r1 F10) |
| item_full_num_check ([int,int], F) | `full_item_count` ×2 | :1640 | same |
| item_later_num_check / item_later_calc_check ([int,int] / [[…],int], T) | `item_count_later` / `set_item_count_later` | :1645 | same (nil `created_at`: r1 F15) |
| id 0 (`[]`) | truthy `[]`; `[][2]` is nil, so it is checked only if `no` contains 0 | skipped (condition None) | same with the shipped callers (no `no` list contains 0) |

Also checked:
- The `s_cond` rule: `(sc && sc > 0) ? sc : nil` in cond_check; the raw `success_cond` in progress_update, where 0 is truthy, so `>= 0`. Rust gives `filter(>0)` and the raw `Option` respectively. Same.
- The counter checks (`+= 1`) are all `any_time=false` in the data, so `progress_update` never increments them. The Rust special arms for `chara_card_check` and `event_point_check` in the cleared path are unreachable with the data.

### A2. item_effects.json → `AvatarItem#use`

How Ruby uses the table (avatar_item.rb:558): `if ITEM_EFFECTS[no][1]` sends with the arg; 0 is truthy and only nil is falsy. `elsif USE_QUEST_MAP_NO_METHOD.include?` sends with `quest_map_no`. Otherwise it sends with no arguments.

The script found 34 forms (effect, arg type). Every effect with a nil arg is either one of the 4 quest-map methods or a 0-arity method (reward_dice_reroll, quest_chara_all_heal, quest_restart). Every arg-0 entry (not_use, get_ev_*_land 0, get_new_deck 0) goes through the arg branch on both sides.

Rust: `use_item_with` (live_avatar_items.rs:428), `item_effect` (:504), `quest_item_effect` (live_avatar_quest.rs:1565) and `find_profound_item` (live_avatar_profound.rs:337).

| effect | Ruby → avatar method | Rust | status |
|---|---|---|---|
| heal_ap | `recovery_energy(v)` (refresh, clamp, event) | `recovery_energy(v,true)` | same |
| heal_ap_force | `recovery_energy_force` (refresh, `+=`, save, event) | :516 | same |
| ap_max_up / friend_max_up / part_max_up | `inc_*_max` (nil default 5/10/AP_INV_MAX, event, save, 0) | :524-544 | same |
| reward_dice_reroll / reward_dice_amend | `get_reward && lose`, then event truthiness | RewardAccess | same |
| ticket_use | 0 | 0 | same |
| not_use / quest_max_up | -1 | `_ => -1` | same |
| quest_time_go | `quest_pending?` (refresh), `shorten_find_time`, `(find_at-now).to_i`, event | :1588 | same (truncation toward 0 on both sides) |
| quest_chara_all_heal / quest_chara_heal | `quest_inprogress? && quest_dameged?` (first INPROGRESS `damaged?`), then every INPROGRESS: set 0 / `hp-v` clamped at 0, event | :1612 | same |
| quest_restart | `quest_progress_and_start?` (`progress != 0`, nil counts), `restart_quest`, damage 0, 2 events | :1635 | same |
| quest_skip | `!clear_capaciry? && flag_capaciry?` → `inc_quest_clear_num(v)` | :1654 | same |
| quest_map_skip / event_quest_map_skip | map range guard, flag capacity, inc 1 | :1667 / :1688 | same (constants 2008/3026/5000/caps verified) |
| quest_get_boss / event_quest_get_boss | guard, capacity (refresh ×2), `get_boss_quest` | :1699 | same |
| get_ex_shadow/moon/anemonea, get_ev_xmas/valentine/white/codex/ark/acolyte_land | `!capacity?` → `get_ex_quest(QM_*, v)` | :1572-1586 | same (QM ids 101/102/103/201/202/203/205/206/207 verified) |
| get_ev_land ([int,int]) | `get_ex_quest(v[0], v[1])` | :1582 | same |
| find_group_profound ([int,int]) | `get_prf_inv_num < 10`, `get_new_profound_for_group`, `get_profound`, then 0 / -1 / error | :337 | same |
| reset_result / reset_bp / get_gems / get_new_deck | as named | :546-604, `create_deck` | same (the `check_deck_level_up` loop and nil-past-table raise match) |

Also checked: `ret != 0` reverts the item state, `@event.item_use_event` and `achievement_check(EVENT_USE_ITEM_RECORD_ID[1])` only on 0, and an item_no missing from the table gives `false`.

### A3. weapon_effects.json → `WeaponCard#sword_ap(ai)` and the other 7 readers

- No dumper exists in the readable tools. I parsed `WEAPON_EFFECTS` from weapon_card.rb with Ruby (`int/we.rb`): 253 entries, identical to the JSON, keys in the same order. The only keys used are sword_ap, arrow_ap, sword_dp and arrow_dp; the dice-bonus keys never appear and become `|| 0` → 0 on both sides.
- Ruby callers: entrant.rb:89-106 sums per chara slot, and watch_real_duel.rb:133-190 keeps the last weapon's value. Rust: duel_load.rs:248 `weapon_effect` inside `load_deck`, and watch.rs:346 (last weapon).
- **155 of the 393 shipped `WeaponCards.csv` rows have a `weapon_no` that is not in the table** (ids 215..10075; 31 of type 0, 42 of type 1, 82 of type 2). Ruby gives nil → TypeError at `+=`; Rust panics. Round 1 (06) already noted that both abort duel creation. A residual difference is B3.

### A4. quest / regist / reward constants (plain lookups)

I listed every `C[...]` use in Rust (live_avatar_quest.rs, regist.rs, rule/reward.rs, live_avatar_duel.rs) and compared each with its Ruby use:
- MAP_REALITY / MAP_REALITY_NUM (`get_realty`, quest_map.rb:122 and profound.rb:153): the same loop. Rust returns 1 for a negative index where Ruby would wrap, but `time` is unpacked with 'N' (unsigned) and `pow` comes from item data (0), so this is unreachable.
- QFT_SET: `ruby_index` wraps negatives like Ruby.
- SEND_QUEST_BONUS: the symbol key `:TG_GEM` is dumped as "TG_GEM", which Rust reads. A negative rarity would wrap in Ruby and not in Rust; quests have no negative rarity.
- EVENT_201412/201701_RECORD_IDS: integer keys become strings, and Rust looks them up with `rarity.to_string()`.
- CLEAR_RECORDS: same order and conditions as avatar.rb:3305-3424 (ROOKIE, EVENT_01..35, GODDESS_01..03, all with `r == RESULT_WIN`).
- TOWER_FLOOR_*_REWARD, WEEK/DAILY ids, EVENT_CHARA_VOTE_*, QUEST_EVENT_QUEST_LIST, EVENT_QUEST_PRESENT_2014_RECORD: same.
- ROOKIE_PRESENTS (`rookie_present`, avatar.rb:289): same order; TG_GEM set_id is 0; a missing chara id gives `CharaCard[nil]` → nil → no card in both, and set_id "" in both. `get_part` defaults to `check=false`.
- reward_constants: every value is an int, bool or int array (no floats). The helpers' unwraps match the shapes. WILD_ITEM_GET and START_END_TABLE are indexed by duel_result 0..5 (covered in round 1, area 08).

### A5. Lobby chara scenario (`scenario.rb` eval_script, the avatar.rb:4939-5048 methods, lobby_controller.rb:437-507)

There is **no scenario data** in the repository: no Scenarios.csv or SQL, and no script lines anywhere except scenario.rb. So "every form in the data" is empty. I compared the command language as written.

| Ruby | Rust | status |
|---|---|---|
| `get_script_set`: the `==` typo at :63 means nothing is cached, so every start re-evaluates | `eval_script` at every start | same (nil-script edge in C) |
| `each_line`, `gsub!("\r","")` | `split_inclusive('\n')`, replace | same |
| dialogue `/^\s*"(.*)"\s*$/` + literal `AVATAR_NAME` → `'@avatar.name if @avatar'` | `dialogue()` | same (ASCII `\s`, last quote, no inner \n) |
| `Panel:` → `eval("[..]")`, texts `s[1]` joined (recursive join, nil → ""), labels `s[0]`, plus `[:stop, labels]` | :227 | same for arrays; B2 for non-array entries |
| `=label` / bare `=` finish | :240 | same |
| FlagCheck → 2-arg send to a 1-arg method → ArgumentError | `Cmd::FlagCheck` bail | same |
| FlagSet → splat; 1 arg → NoMethodError `flag_set_lobby_chara` on Avatar, otherwise ArgumentError | `FlagSet(n)` | same (for parsable literals) |
| Jump `gsub("[","").gsub("]","")` | :256 | same |
| GiveItem → `give_item_lobby_chara(*item)` (2..4 args) → `get_treasures(genr,id,sct,num)` | :383 | same for int args; B2 otherwise |
| `get_lobby_chara_scenario` (inventory scenarios for the favourite chara, else `get_scenarios` with the nil/`<`/`>` rules, `count > 0`, then sort by priority desc) | :275 | same, except the stable sort (known, r1 #13) |
| `start_` / `run_` / `finish_` / `jump_lobby_chara`, the controller recursion, `c[1][i]` with a signed char index | :344-380, lobby.rs:188-222, :1149-1173 | same, including the error kinds (nil list, nil index, past end) |

### A6. Dialogue selection

| Ruby | Rust | status |
|---|---|---|
| `CharaCard::duel_start_dialogue` (chara_card.rb:136): rarity/level rules, nil level → `<= NULL` → default → `Array.new(nil)` raises | dialogue.rs:171 | same |
| `get_dialogue_id`: `IN (p,c)`, `CAST(level AS varchar) <= level` (text affinity), `ORDER BY chara_id, other_chara_id` | :208 | same SQL semantics |
| `default_dialogue`: `Array.new(level,0)`, write past the end / negative index / IndexError, second pass fills only `== 0`, `delete(0)`, nil slot → `weight` NoMethodError | :118 | same |
| `select_dialogue_id`: `rand(0)` is a float draw → `rindex` → nil, the index rule, nil weight → TypeError | :93 + `World::rand(0)` (float draw, 0) | same; no non-positive weights in any locale's DialogueWeights.csv |
| `DialogueWeight[id].dialogue` → `[d.id, d.content]`, otherwise `[0,""]` | :226 | same (nil content edge in C) |
| `quest_start_dialogue` (dedicated, then generic, `level IS NULL` on a nil land) | :33 | same |
| `quest_clear_dialogue` (BETWEEN 2..3, ORDER BY weight, `r.dialogue.id`) | :67 | same |
| `current_percent`, `Dialogue::data_version` / `refresh_data_version` | not here | dead / Data server (covered in r2) |

---

## (B) New findings

### B1. The achievement checks read avatar columns from the DB; Ruby reads the in-memory `@avatar`. Severity low. Confidence: CONFIRMED in code, LIKELY reachable only with a modified client or unusual command order.

- Ruby achievement.rb:1512-1525, 1528-1533 (through `get_quest_flag` → `self.quest_flag`, avatar.rb:2763), 1985-1990, 2111-2122, and avatar.rb:4387 (`EVENT_DUEL_05 && self.level > LOW_AVATAR_DUEL_RECORD_LV`):
  ```ruby
  inv.progress = avatar.level ... avatar.level >= v
  ```
- Rust achievement.rs:1423 (`let av = self.avatar().await?;`, which is `SELECT level, win, quest_flag, quest_point, ... FROM avatars WHERE id = ?`), used at :1426-1440, :1555 and :1615, and the same at :1152.
- In Ruby these checks see whatever the connection's Avatar object holds. `achievement_check` does not refresh it, because `check_new_achievement` refreshes only when it creates a record. In the Lobby that object is stale after the Game/Quest/Raid servers change `level`, `win`, `quest_point` or `quest_flag`, until a refreshing command arrives (`cs_avatar_update_check` → `energy_recovery_check`, or any `item_count`-type check earlier in the same loop).
- Scenario: a player wins a duel that levels them past a level_check threshold and returns to the lobby. The lobby gets `cs_achievement_clear_check` before any refreshing command (or `cs_achievement_special_clear_check([level record ids])`). Ruby saves the old level as progress and does not clear the record until the next check after a refresh. Rust saves the new level, clears the record and grants the reward one check earlier.
- The shipped client sends `avatarUpdateCheck` first (GameView.as:614, QuestView.as:995, LobbyView.as:321-324), so normal play is not affected. Separately, Rust always sees fresh values where Ruby could see stale ones within one request (for example a level_check record ordered before any refreshing check).

### B2. Scenario scripts: Rust parses only a literal subset of the Ruby that `eval` runs, and a few literals read differently. Severity low. Confidence: CONFIRMED (no shipped scenario data, so operator-authored scripts only).

- Ruby scenario.rb:86, 101, 105, 113: `eval("["+$1+"]")` / `eval($1)` runs arbitrary Ruby in the Scenario instance scope, so `Unlight::` constants resolve.
- Rust scenario.rs:71-181: `Parser::value` accepts only nil/true/false, integers, plain strings and symbols, and arrays of those.

Differences:
  1. **The whole script fails at start.** Valid Ruby that is not in the subset makes `eval_script` raise in Rust, so `cs_lobby_chara_dialogue_start` errors and nothing plays. Ruby runs the script. This covers constants such as `GiveItem:[TG_AVATAR_ITEM, 3, 1]`, hashes, floats, ranges, `%w[]`, interpolation, `"a" "b"`, `\u`/`\x`/octal escapes and arithmetic.
  2. **Leading-zero integers.** Rust parses `010` as 10, while Ruby reads octal 8, and `09` is a Ruby SyntaxError but 9 in Rust. `1__0` and `1_` are Ruby SyntaxErrors that Rust accepts. In double quotes, `"\012"` is "\n" in Ruby, but Rust gives NUL followed by "12" (scenario.rs:122 maps `\0` and keeps the following digits).
  3. **Non-array Panel entries.** Ruby `panel_to_proc` / `stop_to_proc` index whatever the entry is: `"ab"[1]` is "b", `5[1]` is bit 1, `:ab[0]` is "a". `Panel:"ab","cd"` therefore shows "b,d" with labels "a","c". Rust bails with "unsupported Panel entry" (:233).
  4. **Non-Integer GiveItem arguments.** Ruby passes them to `get_treasures`. For example, `[3,"12",1]` gives `get_item("12")` → `AvatarItem["12"]` → the item is granted. Rust errors with "unsupported GiveItem argument" (:396).
- The run-time log line `[run_lobby_chara_scr]scr_list[i]:` prints Rust `Debug` (`Dialogue("..")`) where Ruby prints `[:sc_lobby_chara_dialogue, [".."]]`. Ruby's eval_script also writes `puts $1` and `p command_set` to stdout. Cosmetic.

### B3. Weapon cards with a `weapon_no` missing from `WEAPON_EFFECTS` are resolved in deck positions without a chara card. Severity low. Confidence: CONFIRMED (code), LIKELY reachable only through an orphan slot within one session.

- Ruby entrant.rb:76-106: `@chara_cards.each_index do |s| if @chara_cards[s] ... @weapon_cards[s].each { |w| @sword_ap[s] += w.sword_ap(ai) }`. Only positions that hold a chara card are evaluated, so a nil from `WeaponCard#sword_ap` (weapon_card.rb:451) raises only there.
- Rust duel_load.rs:312-353: every weapon slot in positions 0..2 is turned into a `Weapon` with `weapon_effect(no, k)`, which panics with `"WEAPON_EFFECTS[{no}] is nil"` (:249), whether or not that position has a chara card.
- Scenario: a 2-card deck still holds an uncombined (exp 0) weapon such as id 215 (one of the 155 shipped weapons missing from the table) at deck_position 2. For example, the chara at position 2 was moved out and the duel starts on the Game connection before the Lobby's `deck_clean_up_all` resets the deck at the next login. Ruby starts the duel, because position 2 is never read. Rust panics while loading the deck, and the duel is not created.
- The general "unknown weapon_no aborts the duel in both" case is already known (round 1, area 06).

---

## (C) Residual gaps and notes

- `Scenario#get_script_set` with a nil `script`: `@@script_str_set[id]` is always nil (the `==` typo), so `nil != nil` is false. Ruby then returns `@@script_set[id]`, which still holds the script last evaluated in this process for that scenario id if one was, and plays the old script. Rust raises `each_line` for nil. Only if an operator sets a scenario's script to NULL after it was played. Low; not reported as a finding.
- Dialogue content NULL: Ruby passes nil into `sc_determine_session`, `sc_dialogue_info_update` and the duel start packet. Rust sends "". The column defaults to "", and the shipped data has none. Unverified what Ruby's packet builder does with nil.
- Avatar nil-column edges in the checks (Rust `unwrap_or(0)` on level, win, quest_flag and quest_point, where Ruby's `nil >= v` raises) are unreachable with the schema defaults. They are part of r1 F12.
- I did not re-derive `get_ex_quest`, `get_boss_quest`, `quest_map_clear`, `Profound::get_new_profound_for_group`, `get_profound`, `recovery_energy`, `set_damage_set_event` or `get_treasures`. They belong to other areas (quest, raid, lobby/avatar) and were reviewed in earlier rounds. Here I only checked that the dispatch reaches them with the same arguments and return-value handling.
- Already-known items re-observed and not re-reported: stable vs unstable scenario sort (r1 #13); the unknown weapon_no abort (r1 06); event_point cache (r1 F2, fixed); `item_calc_check` refresh (r2 N1, fixed); missing SERVER_LOG lines (r1 F10).

## Coverage stats

- Achievement: 45/45 data forms, 44/44 check methods plus the id-0 entry, and the 7 table readers. Item effects: 34/34 forms, 30/30 effect methods plus the dispatch. Weapon effects: 253/253 entries compared with Ruby, plus 8/8 readers. Constants tables: every key the Rust code reads (21 quest keys/patterns, 2 regist plus the int helpers, all reward helpers) traced to its Ruby use.
- Scenario: 13/13 Ruby defs (scenario.rb ×10, avatar.rb lobby_chara ×6, of which 2 (the flag-check and flag-set script methods) are unreachable; lobby_controller ×9). Dialogue: 8/8 defs (2 dead or out of scope).
- Not found in Rust: `get_cond_info_str` / `get_data_csv_str` / `get_record_clear_*` (dead), `DialogueWeight#current_percent` (dead), `flag_check_lobby_chara_script` / `flag_set_lobby_chara_script` / `get_lobby_chara_scenario_flags` (unreachable: the controller crashes before calling them, as Rust reproduces).
- New findings: 0 high, 0 medium, 3 low (B1, B2, B3).
