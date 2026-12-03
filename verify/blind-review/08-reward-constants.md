# 08 - Reward high-low game + constants (blind review)

Ruby scope: `app/server/src/rule/reward.rb`, `rule/event/reward_event.rb`, `model/reward_data.rb`,
`constants/{reward_constants.rb, common_constants.rb, cpu_data_constants.rb}`.
Rust side: `server-rs/crates/unlight-server/src/rule/reward.rs`, reward drivers in `services/game.rs`
(`finish_reward`, `reward_command`, `CsAvatarUseItem`), `services/quest.rs` (`duel_result_to_avatar`,
`reward_command`, `avatar_use_item`), `duel_ctrl.rs` (`set_reward_handler`, `H::Reward*`),
`db/live_avatar_duel.rs::apply_reward_effects`, `db/duel_load.rs` (`load_master` reward/cc_search/charactors,
`wild_items`), `rule/duel.rs::finish_game`, `constants.rs`, `protocol/*.json` + `tools/dump_*.rb`.

Short answer: I found no behaviour difference in normal play. The reward game logic in `reward.rs`
matches the Ruby code step by step. That covers RNG call order and count (including `rand(0)` drawing
a float), genre odds order, step and cap arithmetic, truncation, packet values and the order effects are
applied in. The differences I did find need unusual or NULL master data, or a data edit while the server
runs. I checked them against the shipped CSVs (`app/server/data/csv/ja`), and none of them can be
triggered with that data. Every constant used by the in-scope Ruby code has the same value in Rust.

---

## 1. Scope and coverage table

### rule/reward.rb

| Ruby def (reward.rb line) | Rust (reward.rs line unless noted) | Status |
|---|---|---|
| `initialize` :21 | `reward_new` :164 (called from `rule/duel.rs:521-522`) | same, apart from F2 (negative/nil reward_level) and F1 (wild items come from `duel_load::wild_items`) |
| `update` :101 | `reward_update` :224 | same |
| `start` :106 | `reward_func "start"` :252 | same |
| `win_skip` :112 | not ported (no rule uses it; `reward_pred` would panic) | dead |
| `not_win_skip` :116 | `reward_pred` :244 | same |
| `init` :123 | :253 | same (returns false, like Ruby) |
| `candidate_cards_list` :132 | :260 | same (bonus is read after candidate_cards, like Ruby's left-to-right order) |
| `bottom_dice_num` :139 | :265 | same |
| `high_low` :146 | :281 | same (result read after `skip`) |
| `exit` :154 | :288 | same |
| `up` / `down` :163/:171 | :292 | same |
| `skip` :179 | `reward_skip` :363 | same |
| `cancel` :188 | `reward_cancel` :394, effects applied in `live_avatar_duel.rs:245`, inv ids filled in `game.rs:1292-1303` / `quest.rs:814-822` | same (see notes N3, N4) |
| `retry_reward` :263 | :304 | same (returns Nil where Ruby returns `update`'s value; nothing reads it) |
| `reroll` :272 | :311 | same |
| `amend(v)` :283 | :318 | same (a nil `@bottom_dice` crash can't happen: the exit_phase context comes after the bottom dice are set) |
| `exited?` :308 | `reward_pred` :243 | same |
| `first?` :312 | `reward_pred` :242 | same |
| `not_first?` :316, `reroll?` :320 | not ported | dead (no rule references them) |
| `not_reroll?` :324 | `reward_pred` :245 | same (nil -> true) |
| `duel_result` :329 | field `duel_result` | same (only read by the dead `get_chara_vote_item_data`) |
| `candidate_cards` :335 | `candidate_cards` :450 | same (CHARA_VOTE_EVENT = false hard-coded, matches locale) |
| `first_bottom_dice_num` :362 | inline :272-277 | same |
| `result_dice_num` :368 | :298 | same |
| `result(selected)` :374 | inside `challenge` :372 | same |
| `update_chara_card` :395 | :559 | same |
| `select_genre` :402 | :468 | same (hash order is kept by the dumper, `before_max` = 2) |
| `reselect_genre` :431 | inline :545 | same |
| `win_num` / `step_num` / `bonus_num` :437/:442/:447 | fields / `step_num - 3` | same |
| `get_candidate` :453 | :498 | same except F3 (NULL reward_datas columns); HIGH_LOW_EVENT_REWARD_ENABLE = false, so the event branch is left out |
| `get_wild_item` :500 | inline :531-540 | same logic; the input list differs only in F1 cases |
| `send_result_to_avatar` :512 | `reward_send_result` :229 | same (Float gems/exp, as Ruby's `tmp_*` are Floats) |
| `challenge(sym)` :519 | :372 | same |
| `get_own_card_id(dec)` :532 | :589 | same (cid computed before the rental check, so the crash behaviour also matches) |
| `get_own_rare_card_id` :563 | :604 | same |
| `get_random_card_id(rare)` :576 | :616 | same |
| `get_search_card_id` :586 | :622 | same except F3/F4 (NULL columns, runtime snapshot) |
| `get_search_tip_id` :604 | inline :599 | same |
| `get_chara_vote_item_data` :608 | not ported | dead (CHARA_VOTE_EVENT = false) |
| `get_tower_item_data` :623 | not ported | dead (caller commented out) |
| `set_avatar` :629 | `set_reward` :214 (`has_avatar`) | same |
| `set_deck_exp_pow` / `set_card_bonus_pow` :633/:637 | `set_reward` :217-220 | same (game.rs:676 maps a nil `is_get_bp` to "set", as Ruby's `nil != 0` does) |
| `set_channel_rule` :641 | not ported | dead (`@channel_rule` is never read) |
| `set_event_item` :646 | not ported | dead (no caller) |
| `set_tag_item_id` :654 | not ported | dead (only called under HIGH_LOW_EVENT_REWARD_ENABLE = false) |
| `get_event_item_key` :663 | not ported | dead (no caller) |
| `get_event_chara_item` :675 | not ported | dead (HIGH_LOW_EVENT_REWARD_ENABLE = false) |

### rule/event/reward_event.rb (13 EventRule classes)

RewardEvent, InitPhase, CandidateCardsListPhase, BottomDiceNumPhase, HighLowPhase, ExitPhase, UpEvent,
DownEvent, ResultDiceEvent, CancelEvent, RetryRewardEvent, RerollEvent and AmendEvent reach Rust through
`protocol/duel_events.json`. `tools/dump_duel_events.rb` builds that file from the live Ruby
`EventRule.instance` objects. I checked every func, context, guard (one AND-group:
not_win_skip & not_reroll?), goal list, finish flag and act list in the JSON against the Ruby DSL, and all
of them are the same. The listeners (`duel_ctrl.rs:584`, handlers at :920-983) match
`duel_controller.rb:1588-1631`, including the `ret && ret[3]` guard on high_low and the `r[1][0]` log
crash that leaves `@reward` set when `final_result[1]` is nil.

### model/reward_data.rb

| Ruby | Rust | Status |
|---|---|---|
| schema / `create_table` | `model_migrations.json` reward_datas (same columns and defaults) | same |
| `RewardData[step]` (caching plugin) | `Master.reward_datas`, loaded once in `duel_load.rs:86-118` | F4 (loaded once per process) |
| `before_create` / `before_save` / `after_save` hooks | not ported | dead for servers (reward_datas is only written by admin tools) |
| `RewardData::data_version`, `refresh_data_version`, `version` | not ported | dead (no caller outside the model) |

### Constants (common_constants.rb, reward_constants.rb, cpu_data_constants.rb)

How I checked: I loaded all constants files the way the dumpers do (Ruby 2.7) and got 645 in-scope
constants. 501 of them are referenced by Ruby code outside their own definition. For each one I looked
for (a) a key in `protocol/{duel,quest,regist,reward}_constants.json`, (b) a Rust `const`/`static` with the
same name, and (c) a renamed or inline port.

- JSON constants: every key in the four `*_constants.json` files equals a fresh Ruby evaluation. The
  only differences are in form: GENRE_ODDS hashes become ordered pairs, and ONE_DAY_SALE_CHECK_AT loses its
  `UTC` suffix (that one is in locale, outside this scope).
- Rust consts with the same name: 389 definitions. 387 compare equal automatically. CHARA_GROUP_MEMBERS
  and EVENT_ITEM_FULL_CHECK_IDS differ only in form (hash -> tuples; Ruby `[[379],[...]].include?` -> `== 379`),
  and both are used the same way. The 8 I couldn't parse automatically I checked by hand, and all are
  equal: DAILY_ACHIEVEMENT_IDS, DECK_LEVEL_EXP_TABLE (`deck_level_exp.in`), LEVEL_EXP_TABLE and
  LEVEL_ENG_BOUNUS (read from JSON), CLAMPS_CLICK_PRESENT, INFECTION_COLLABO_PRESENTS, RAID_HELP_SEND_TIME.
- The 74 used constants with no same-name Rust symbol, checked by hand:
  - Renamed but equal: ACHIEVEMENT_END_AT_TYPE_DAY/HOUR (`achievement.rs:53-54` END_AT_TYPE_*),
    EVENT_GET_PART_01..03 (`achievement.rs:58`), LOT_TIKECT_NUM (`live_avatar_items.rs:735`),
    EVENT_DUEL_01 / EVENT_CPU_DUEL_01 (inline in `live_avatar_duel.rs:191,219`),
    DUEL_RULE_ACHIEVEMENTS (`game.rs:89`, all 8 CRULE keys correct), CC_KIND_RARE_MONSTER (inline `11`
    in `feats2.rs:1352`), DEBUG_CODE_* (`duel_ctrl.rs:541-575`, codes 0..4 match),
    RAID_FINDER_START_POINT_DEF / RAID_MEMBER_LIMIT_DEF and WEAPON_TYPE_NORMAL (schema defaults in
    `model_migrations.json`), SLOT_MAX_EQUIP (the equip path raises in both), ECC_NONE (the colour check
    never fails in Ruby; Rust leaves it out, with the same result), CRULE_LOW / CRULE_NEWBIE (inside
    DUEL_RULE_ACHIEVEMENTS).
  - Dead or behind a false flag: ACHIEVEMENT_COND_TYPE_* (35; only used by `get_cond_info_str` ->
    `get_data_csv_str`, which no server calls), ACHIEVEMENT_END_AT_TYPE_NONE, CPU_CHARA_CARDS
    (`QuestLand#enemy_chara_card_no` has no caller), CHARA_VOTE_ITEM_* / CHATA_VOTE_ACHIEVEMENT_IDS
    (CHARA_VOTE_EVENT = false; the achievement CONDITION_SET uses go through achievement_conditions.json),
    CONDITIONS_DAILY_ACHIEVEMENT_IDS (CONDITIONS_DAILY_ACHIEVEMENT_FLAG = false), EVENT_ITEM_POINTS /
    EVENT_WITH_FRIEND_* / FRIEND_COEFFICIENT (TOTAL_EVENT_RANKING_TYPE_FRIEND = false), TOWER_LOGIN_BONUS
    (+ FLAG = false), EVENT_PRF_IDS_01 / PRF_SCORE_TURN_BUNUS_RATIO (only referenced inside constants files),
    WEAPON_TYPE_MATERIAL (combine code, read as `weapon_type` there), CC/slot constants listed above.
  - PRF_PLAYING_HASH_CACHE_TTL (7200 s memcache TTL) has no Rust counterpart. Rust keeps
    `@@playing_prf_hash` in a process-local static with no TTL (`live_avatar_profound.rs:50`). That is
    the raid/profound reviewer's area; I note it in N6.
- cpu_data_constants.rb: MAP_REALITY and MAP_REALITY_NUM are in quest_constants.json and equal.
  CPU_WEAPON/EQUIP/EVENT_CARDS and LAND_TREASURE are not used anywhere. CPU_CHARA_CARDS is dead, as above.
- reward_constants.rb: all 18 used constants are in reward_constants.json or declared in reward.rs, and all
  are equal. EVENT_REWARD_NUM_IDX and EVENT_REWARD_CPU_NUM are not used.

Limitation: a constant that Rust inlines as a bare literal, under no name, can only be found by reading
the code that uses it. For the reward, quest and deck paths I read that code. For other subsystems I
checked every named use, but I did not look for unnamed literal ports across the whole code base.

---

## 2. Findings

None is high severity. All of them depend on data that differs from the shipped CSVs, or on master
data edited while the server runs.

### F1 - low - Wild-item list (`CpuCardData#treasure_items`) built differently from Ruby
- Ruby: `model/cpu_card_data.rb:180-186` and `model/monster_treasure_inventory.rb:48-69`
  ```ruby
  self.monster_treasure_inventories.sort{|a,b| a.step<=>b.step }.each { |mt| ret << mt.get_treasure }
  ...
  ret = { :step=>self.step, :item=>[SLOTS2REWARD[t.slot_type], t.value, self.num,]} unless SLOTS2REWARD[t.slot_type]==0
  ```
  Consumer `reward.rb:503-507`: `ret = w[:item] if (w[:step]+@step_min) == step_num`. When several
  entries match, the last one wins.
- Rust: `db/duel_load.rs:506-545`
  ```rust
  "SELECT treasure_data_id, num, step FROM monster_treasure_inventories WHERE cpu_card_data_id = ? ORDER BY step, id"
  ...
  let k = match slot.unwrap_or(0) { 0 => WEAPON_CARD, 2 => EVENT_CARD, _ => 0 };
  let (step, value, num) = (step.unwrap_or(0), value.unwrap_or(0), num.unwrap_or(0));
  ```
- Differences:
  a. Ties: Ruby's `Array#sort` is unstable, while Rust breaks ties by id. If two inventories of one
     CpuCardData share a step, Ruby and Rust can pick different items, because the last match wins.
  b. `slot_type` outside 0..2: Ruby indexes with wrap-around (`-1` -> EVENT_CARD, `-3` -> WEAPON_CARD) or
     gets nil for >= 3, giving the item `[nil, value, num]`, which becomes a candidate. A nil slot_type
     raises TypeError. Rust drops all of these as `[0,0,0]`.
  c. NULL `num`, `value` or `step`: Ruby keeps nil. With nil num, `nil == 0` is false, so the candidate is
     accepted, and `cancel` later crashes on `nil.times`. With nil step, `sort` raises ArgumentError or
     `w[:step]+@step_min` raises. Rust turns them into 0, so the item is rejected and the genre is drawn
     again (different candidates and RNG stream).
  d. Ruby reads the list at `Reward.new` (duel end); Rust reads it at duel start (`game.rs:860`).
- Trigger: a 3vs3 Game-server duel against a CpuCardData (duel_ai, where WILD_ITEM_GET[3vs3] = true)
  whose treasure data has a duplicate step, an odd slot_type or NULLs.
- Shipped data (`csv/ja`): 30 MonsterTreasureInventories with no duplicate (cpu, step) pairs; TG_SLOT_CARD
  slot types are only 0 and 2; no NULLs. So none of this can happen with shipped data.
- Confidence: CONFIRMED in code; UNREACHABLE with shipped data.

### F2 - low - Negative or nil `reward_level` (quest bonus level)
- Ruby `reward.rb:86-91`: `reward_op = LEVEL_CAP_WIN[reward_level] if LEVEL_CAP_WIN[reward_level]`. A
  negative level indexes from the end (for example -1 gives `[28,45]`); a nil level raises TypeError
  (`reward_level==0` is false for nil).
- Rust `reward.rs:195-199`: `win.get(reward_level as usize)`. A negative level becomes a huge usize, so the
  lookup fails and it falls back to `LEVEL_CAP_LOSE[1]` = `[0,10]`. NULL becomes 0 earlier
  (`live_avatar_quest.rs:316`, `n()`).
- Trigger: a quest land whose TG_BONUS_GAME treasure has a negative or NULL `value`. Step range and cap
  then differ.
- Confidence: CONFIRMED in code; UNREACHABLE with shipped data (bonus values are positive).

### F3 - low - NULL master columns are read as 0 / "" instead of nil
- Rust loads `reward_datas`, `chara_cards` (`cc_search`) and `charactors` with `n()` / `unwrap_or_default()`
  (`duel_load.rs:76-127`). `CcRow.name` is a `String`.
- Ruby differences:
  - A NULL reward_datas column (for example `exps`) gives the candidate `[EXP,0,nil]`. `nil == 0` is false,
    so it is accepted, sent to the client as `"0,0,"`, and `cancel` then raises on `nil-100`. Rust
    rejects it and draws the genre again (`reward.rs:543`).
  - `get_search_card_id` (`reward.rb:586-600`): SQL `rarity = 0` / `name = ''` never matches NULL rows,
    but Rust's in-memory filter matches NULL-as-0 or NULL-as-"" rows.
  - A NULL `@pl_cc.name`, or a NULL `Charactor[9].name`, makes Ruby take the unnamed branch (ids 1..200,
    any charactor). Rust takes the named branch with `""`.
- Trigger: NULLs in those tables. The shipped CSVs have no NULL name, rarity, level or charactor_id in
  chara_cards 1..1000, and no empty reward_datas cell.
- Confidence: CONFIRMED in code; UNREACHABLE with shipped data.

### F4 - low - Reward master data is a once-per-process snapshot
- Ruby: `CharaCard.filter(...)` runs a fresh query on every `get_search_card_id`. `RewardData[step]` goes
  through the Sequel caching plugin (memcache entries that expire), and `Charactor[cid]` likewise.
- Rust: `GameServer/QuestServer::master()` loads reward_datas, cc_search and charactors once with
  `get_or_try_init` (`game.rs:316`, `quest.rs:361`) and never reloads them.
- Trigger: an admin edits or adds chara_cards, reward_datas or charactors while the server runs. Ruby
  picks up the change (at once for chara_cards, after the cache expires for RewardData); Rust only after
  a restart. Candidate ids, counts and the RNG pick range then differ.
- Confidence: CONFIRMED (operational only).

---

## 3. Notes on things checked and found to match (no finding)

- N1. RNG: `World::rand(0)` draws a float and returns index 0 (`rule/mod.rs:341`), matching Ruby's
  `rand(0)` + `array[float]` in `initialize`, `update_chara_card` and `get_search_card_id` with an empty
  result. Order of draws: pl_cc, foe_cc (alpha), then pl_cc, foe_cc (beta), then genre, then
  `update_chara_card`, then the search pick or `rand(5)` or the tip pick. This matches.
- N2. `cancel` arithmetic: `(@exp*((cc[2]-100)*0.01)).truncate` with Float `@exp` is bit-identical to
  `(r.exp * ((cc[2]-100) as f64 * 0.01)).trunc()`. `total_*` stay Float and are truncated by the int packet
  field, as Ruby's `pack` truncates a Float.
- N3. Effect order in `cancel`: set_exp then set_duel_deck_exp(x*pow, 0); `get_item` ×n;
  `get_slot_card(SCT_*, id)` ×n with check_record defaulting to true; CardInventory ×n, then the card
  achievement check (only if any were added), then `get_card_level_record_check`. Rust skips the last call
  for an empty list, but Ruby's call does nothing for an empty list, so nothing observable changes. Rust
  applies these effects after `ev(cancel_event)` and before the second `update` that fires the finish
  handler. So the inv ids and the item/achievement packets come before `sc_chara_card_inventory_info` /
  `sc_reward_final_result`, as in Ruby.
- N4. `final_result` for a lost game is `[nil, [], nil, step, []]`. Ruby's finish handler still sends
  `sc_chara_card_inventory_info("", "")` (because `[]` is truthy), and so does Rust (`card: Some(vec![])`).
  When `@candidate_list[@win_num]` is nil, the log crash keeps `@reward` alive; Rust withholds
  MSG_REWARD_DONE.
- N5. The wild items go only to the winner's Reward, never on a draw (`duel.rs:521` vs
  `multi_duel.rs:535-580`). The beta Reward of a CPU duel is still built, which consumes RNG in both.
- N6. PRF_PLAYING_HASH_CACHE_TTL has no counterpart in Rust (no memcache, process-local static). This is
  outside this scope; I raise it for the raid/profound reviewer.
- N7. Rust hard-codes the locale flags CHARA_VOTE_EVENT and HIGH_LOW_EVENT_REWARD_ENABLE as false
  (`reward.rs:453`). That matches `locale_constants.rb_sb`. If a different locale file were deployed as
  `constants/locale_constants.rb` (the file Ruby requires; it is not in the repo), Rust would not follow
  it. The dumpers also read `locale_constants.rb_sb` directly.
- N8. Panics in reward code, the Rust stand-in for Ruby NoMethodError, are rescued per command by
  `net.rs::rescued`, so the connection survives as it does in Ruby.

---

## 4. Coverage stats

- Ruby defs in scope: 55 (52 in reward.rb, 3 in reward_data.rb), plus 13 EventRule classes and 3
  RewardData hooks.
- Reviewed: 55/55 defs, 13/13 rules, 3/3 hooks (100%).
- No Rust port: 13 defs (`win_skip`, `not_first?`, `reroll?`, `get_chara_vote_item_data`,
  `get_tower_item_data`, `set_channel_rule`, `set_event_item`, `set_tag_item_id`, `get_event_item_key`,
  `get_event_chara_item`, `RewardData::data_version`, `RewardData::refresh_data_version`,
  `RewardData#version`) plus the 3 hooks. All are dead or behind flags that are false in the shipped locale.
- Constants: 645 in scope, 501 used by Ruby code. 427 of the used ones are found in Rust by name (JSON or
  const) and equal; 74 checked by hand, as listed in section 1. 0 value mismatches.
- Findings: 0 high, 0 medium, 4 low (F1-F4, all confirmed in code, all unreachable with shipped data
  except F4, which needs data edited while the server runs).
