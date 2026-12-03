# 13 - AI / Feat model / PassiveSkill / CharaCard model head: blind review

Ruby scope: `app/server/src/rule/ai.rb`, `rule/event/ai_event.rb`, `rule/event/avatar_event.rb`,
`model/feat.rb`, `model/passive_skill.rb`, `model/chara_card.rb` lines 1-634 (CharaCard model part + head
of CharaCardEvent: constants, `initialize`, `init/reset_*_enable`, `finalize_event`).

Rust scope: `server-rs/crates/unlight-server/src/rule/{ai.rs, feat.rs, feat_table.rs, chara.rs (model part),
override_feats.rs (get_feat_ids/get_feat_nos), feats.rs (check_feat_core/easing glue)}`, `db/duel_load.rs`
(Feat/CcRow loading), `db/avatar.rs` (`CharaCardRow::same_person`/`parent`), `db/dialogue.rs`
(`duel_start_dialogue`), `db/live_avatar_profound.rs` (`AI.chara_card_deck(0)`), `rule/duel.rs`
(AI creation, `change_player_to_ai`), `services/game.rs` / `quest.rs` (AI tick), `tools/gen_feat_table.py`,
`tools/dump_feat_conditions.rb`, `tools/dump_duel_events.rb` + `protocol/duel_events.json` (AI rules).

## Verification performed beyond reading

* **Feat condition generators, all data**: I evaluated Ruby's own `condition_check_gen`, `ai_dist_cond_gen`
  (and `eval`'d its result with `range_free=false`), `ai_card_cond_gen` on every one of the 1728 rows of
  `data/csv/ja/Feats.csv`, and compiled a scratch copy of Rust `gen_check` / `gen_ai_dist` / `parse_ai_dist` /
  `gen_ai_card` (copied from `rule/feat.rs`, the repo was not changed). **0 differences** on all 1728 rows (check code,
  AI distance list, AI card list). No row produces an empty check, no feat with a phase marker lacks a
  distance prefix, no caption has two phase markers. The `+1` wild-card variant occurs only on
  `owner.table_count >= n+1` terms, which `Cond::parse` handles.
* **gen_feat_table.py**: I re-ran it against the current `chara_card.rb`: output is byte-identical to
  `feat_table.rs`. CharaCardEvent has no duplicate method definitions (only `owner` is redefined, as singleton
  methods), so "first definition wins" in the generator matches Ruby's "last wins". The 7 bodies whose `end` is
  mis-indented (`check_hi_smash_feat`, `check_feet_of_hermes_feat`, ...) are still cut correctly by the
  `^ {4,5}end` rule.
* **AI event rules**: every rule in `ai_event.rb` was compared with `protocol/duel_events.json`: func,
  guards, all goals (the doubled `goal` lines accumulate correctly), `duration sec 1` for WaitingAction, acts
  order, start/finish flags. All match. `FinishGameEvent` is declared identically in `ai_event.rb` and
  `multi_duel_event.rb`.
* **STAGE_DECK** has no duplicate ActionCard ids, so Ruby's ActionCard-keyed hashes (`@hand_value` ...,
  Sequel `hash`=[model,pk], `eql?`=values) behave the same as Rust's card-index keys.

## Coverage table

### rule/ai.rb

| Ruby def | Rust | Status |
|---|---|---|
| `AI.update` (ai.rb:19) | `World::ai_update` ai.rs:140, driven per duel by services/game.rs:342 / quest.rs:1040 / raid.rs:1299 | DIFF (F1: one global loop vs per-duel timers) |
| `AI.chara_card_deck` (24) | `duel_load::cpu_deck_id` duel_load.rs:286; the `monster_no==0 -> rand(4)` branch is in live_avatar_profound.rs:410 | same (0 cannot reach the game/watch callers: PLAYER_MATCH=0 is excluded; quest needs enemy!=0) |
| `AI.init` (33) | none | dead (only warms the deck cache, nothing observable) |
| `AI.chara_cards_ids` (43) | none | dead (no callers) |
| `AI.player` (52) | `cpu_avatar_id` (watch/game services) | out of scope / same |
| `initialize` (57) | `create_ai` ai.rs:108 | same (listener order, `start_ok`, separate context = ctx index 1) |
| `update` (96) | `ai_update` ai.rs:140 | same apart from F1 |
| `think` (100) | ai_func "think" ai.rs:402 | same |
| `finish_ai` (105) | ai_func "finish_ai" ai.rs:403 | same (F2 is a note) |
| `regist_event` (118) | create_ai ai.rs:131-136 | same |
| `duel_move_card_drop_handler` (134) | ai.rs:409 | same |
| `duel_attack_card_phase_handler` (140) | ai.rs:413 | same |
| `duel_deffence_card_phase_handler` (147) | ai.rs:419 | same |
| `duel_chara_change_phase_handler` (154) / `duel_dead_chara_change_phase_handler` (159) | ai.rs:425 | same |
| `duel_change_initiative_phase_handler` (164) | ai.rs:428 | same |
| `waiting` (189) | ai.rs:402 | same |
| `choice_move_card` / `choice_attack_card` / `choice_deffence_card` / `choice_chara_card` (199-219) | ai.rs:452 | same |
| `drop_chance_card` (223) | ai.rs:456 + `ai_chance` 163 + `ai_drop` 190 | same |
| `drop_move_card` (234) | ai.rs:461 | same |
| `useless_card_mearge` (245) | ai.rs:209 | same |
| `drop_attack_card` (259) / `drop_deffence_card` (271) | ai.rs:465 / 471 | same |
| `set_chara_card` (283) | ai.rs:477 | same (empty list -> `chara_change_action(nil)` in both) |
| `done_init` / `done_attack` / `done_deffence` (291-309) | ai.rs:485-499 (`reset_hand`) | same |
| `reset_think_num` (316) | ai.rs:452 | same |
| `finish_think_num` (322) | inlined in decision_feat ai.rs:504-549 | same |
| `feat_hand_set` (326) | ai.rs:261 | same (`true.include?` NoMethodError reproduced as panic; unreachable with shipped data) |
| `move/attack/deffence_feat_hand_set` (342-355) | ai.rs:500-502 | same |
| `decision_feat` (360) | ai.rs:503 | same (low ranks <=4 enter the `case` in both) |
| `decision_dist` (399) | ai.rs:554 | same (`case [v][1]` no-op reproduced; aliasing of `@hand_value` modelled by `HandRef`) |
| `decision_attack` (455) | ai.rs:609 | same |
| `decision_deffence` (476) | ai.rs:629 | same |
| `decision_chara_change` (489) | ai.rs:644 | same |
| `cards_move_points` (515) | ai.rs:242 | same |
| `cards_swd_points` / `cards_arw_points` / `cards_def_points` (536-587) | `cards_points` ai.rs:220 | same |
| `reach?` `attackable?` `dying?` `foe_dying?` `reachable?` `next_draw?` `dead?` (593-624) | none | dead (empty bodies, never referenced; OneToOneAi's goal is `entrant.dead?`) |
| `solved?` (627) | ai_pred ai.rs:152 | same |
| `chance?` (633) | `ai_chance` ai.rs:163 | same |
| `chance_none?` (646) | ai_pred ai.rs:157 | same (re-populates `@hand_value` like Ruby) |
| `carce?` (655) | `ai_carce` ai.rs:177 | same |
| `carse_none?` (668) | none | dead (would raise: calls undefined `carse?`; never referenced) |
| `wait?` (677) | ai_pred ai.rs:156 | same |
| `find_chance_card` (686) | none | dead |
| `FeatChecker#check_feat` + `FEAT_CONDITION` (696-847) | none | dead (module never included) |
| constants CPU_AI_OLD/MEDIUM/FEAT_ON (constants.rb:145) | ai.rs:10-12 (10/15/20) | same |

### rule/event/ai_event.rb

24 EventRule declarations (OneToOneAi, WaitingAction, 4 Choice*, 4 Drop*, SetChara, 3 Done*, 3 *FeatHandSet,
ResetThinkNum, 5 Decision*, FinishGameEvent) -> `protocol/duel_events.json` via dump_duel_events.rb: all **same**
(see verification above). `AI_WAIT_TIME = 1` -> duration ["sec",1]: same.

### rule/event/avatar_event.rb

50 EventRule declarations, each only `func :x` + `event :finish` (no guard/goal/act). They carry no logic of their
own; the behaviour is the Avatar method body + the controllers' finish listeners, which belong to the
avatar.rb / controller reviews. Status: declaration-only, nothing to compare here.

### model/feat.rb

| Ruby def | Rust | Status |
|---|---|---|
| `COND_DIST` / `COND_CARD` / `COND_PHASE` / WILD_* constants | feat.rs:113-168 | same (data-verified) |
| `Feat::data_version` / `refresh_data_version` / `version` (161-185) | none | dead (DataServer sends 0 for feats in Ruby too, data_controller.rb:210) |
| `initialize_condition_method` (188) | `Feat::new` feat.rs:38 + `load_master` duel_load.rs:51 | same for shipped data; DIFF on NULL columns (F4) |
| `condition_check_gen` (246) | `gen_check` feat.rs:202 + `Cond::parse` | same (data-verified); F3 for an empty result |
| `ai_dist_cond_gen` (279) | `gen_ai_dist` 227 + `parse_ai_dist` 287 | same |
| `search_card` (298) | `ai_card_fn` Search ai.rs:318 | same |
| `search_wld_card` (315) | ai.rs:324 | same |
| `greater_card` (332) | ai.rs:340 | same |
| `below_card` (355) | ai.rs:357 | same (no matching card -> empty del -> feat unusable, both) |
| `greater_card_set` (380) | ai.rs:375 | same (sign is always `"[..]".to_i == 0` -> no cards) |
| `sign_to_string` (429) | feat.rs:427 | same (in-place gsub! on the argument only bites `""`, a no-op) |
| `wild_card` (459) | ai.rs:376 | same (`del[c]=c`, so `w[0]` is nil -> direction nil, DIR_NIL) |
| `ai_card_check` (481) | `ai_card_check` ai.rs:285 | same (no funcs -> `[[],{}]` truthy == `Some(vec![])`) |
| `ai_dist_check` (499) | `Feat.ai_dist` | same |
| `ai_card_cond_gen` (505) | `gen_ai_card` feat.rs:249 | same (`delete!("M0","E0","S0","A0")` = delete every "0") |
| `ai_phase_check` (537) / `ai_phase_cond_gen` (542) | `Feat.ai_phase` (full caption, like `orig_caption`) | same (no multi-marker captions exist) |
| `ai_anti_card_cond_gen` (552) | none | dead |
| `check_feat` (556) | `World::check_feat` feat.rs:451 / `check_cond` | same, except F3 |
| `caption` (563, generated caption) / `condition_str_gen` (568) | Rust uses `row.caption` (raw) where Ruby reads `f.caption.include?("[攻撃:")` (feats3.rs:271, feats.rs:78) | same: the gsubs never touch the `[攻撃:` marker |
| `Feat::pow` (604) | `m.feat(id).row.pow` | same (NULL -> F4) |
| `Feat::dice_attribute` (609) | `Feat::dice_attribute` feat.rs:61 | same (trailing-empty dropping matches `split`) |
| `get_data_csv_str` (613) | none | dead (no caller in any server or script) |

### model/passive_skill.rb

| Ruby def | Rust | Status |
|---|---|---|
| `data_version` / `refresh_data_version` / `version` | none | dead (not part of the DataServer version packet) |
| `initialize_condition_method` / `PassiveSkill::pow` | `load_master` duel_load.rs:67 (`passive_skills` map (no, pow)) | same |
| `replaced_caption` / `get_data_csv_str` | none | dead (csv export only) |

### model/chara_card.rb 1-634

| Ruby def | Rust | Status |
|---|---|---|
| `CharaCard::data_version` / `refresh_data_version` / `version` (79-108) | none | dead (not sent; DataServer sends 0) |
| `CharaCard::up_tree` / `down_tree` (111-117) | none | dead (`cs_request_growth_tree_info` not in protocol/commands.json) |
| `CharaCard::exchange` (120) | `live_avatar_items.rs:961` (`exchange_requirements`) | delegate; out of scope (CharaCardRequirement) |
| `same_person?` (124) | `CharaCardRow::same_person` db/avatar.rs:198 | same for valid data; F6 (nil charactor) |
| `CharaCard::duel_start_dialogue` (136) | `db/dialogue.rs:170` | same for valid data; F6 (NULL level) |
| `story_id` / `dialogue_id` / `feats_id` / `passives_id` (163-192) | none | dead (csv export only; `dialogue_id` is broken code never called) |
| `parent_id` (195) | `chara_card_parent_id` dialogue.rs:13, `cc_parent_id` reward.rs:571, `CharaCardRow::parent` avatar.rs:190 | same except avatar.rs LEFT JOIN on a missing charactor (F6) |
| `unlight_charactor_id` (204) | avatar.rs:183, passives.rs:93 | same |
| `base_charactor_id` (210) | reward.rs:577, achievement.rs:1681 | same |
| `slot_color_num` (219) | live_avatar.rs:906 (check never fails) | same (Char == Integer is always false in Ruby -> 0) |
| `owner=` / `weapon_passive=` / `weapon_passive` (230-240) | `Chara.owner`, `Chara.weapon_passive` (set entrant.rs:381) | same |
| `init_card` (243) | `chara_init_card` chara.rs:109 | same |
| `init_event` (281) | `chara_init_event` chara.rs:173 | same (empty event list `[]` counts as registered in both) |
| `cure_status` (326) | `chara_cure_status` chara.rs:251 | DIFF, unreachable (F5) |
| `reset_feats` (338) | `chara_reset_feats` chara.rs:276 | same |
| `reset_special_status` (345) | inlined at feats2.rs:867, passives.rs:315 | same |
| `remove_event` (354) | `chara_remove_event` chara.rs:213 | same |
| `finalize_event` (364) | none (teardown at exit_game / transform) | no observable effect after teardown; transform path documented in passives.rs:70-83 |
| `method_missing` (384) | generic `call_func` dispatch | n/a |
| `feat_event_no_to_id` (388) | none | dead (empty) |
| `get_data_csv_str` (391) | none | dead |
| CharaCardEvent constants: PASSIVE_* (1..65), STATE_* (1..28), SPECIAL_STATE_* (1..16), FEAT_* (1..447), BLESS_MAX, THIRTEEN_EYES, ATTRIBUTE_*, TARGET_TYPE_*, TURTLES_ID, ROCK_SPIRITS_ID, NOICHROME_ID | feat_table.rs (generated, re-verified), chara.rs:9-56, feats.rs:415-430, feats3.rs:17, passives.rs:13-16 | same |
| CharaCardEvent `initialize` (586) | `chara_init_card` chara.rs:115-148 | same (Hash-insertion-order dedup of `@feats` / `@passives` reproduced; F4 for missing rows) |
| `init_feats_enable` / `init_passives_enable` (612-618) | chara.rs:216-217 | same |
| `reset_feats_enable` (620) | chara.rs:276 | same |
| `reset_passives_enable` (626) | none | dead (no caller) |
| `finalize_event` (632) | none | see above |

## Findings

No high or medium severity differences. Within this scope the AI decision code, the Feat condition generators and the
CharaCard set-up code match Ruby behaviour on the shipped data. What remains is scheduling (timing) and
data-integrity edge cases.

### F1. AI.update is one process-wide loop in Ruby; Rust runs an independent timer per duel. Severity: low (timing). Confidence: CONFIRMED (code), effect is a 1 s delay
* Ruby ai.rb:19-21 + game.rb:61-67 (same in quest.rb:50, raid.rb:50):
  ```ruby
  def AI.update
    @@current_list.each{ |a|a.update}
  end
  ...
  EM::PeriodicTimer.new(1, proc { begin AI.update rescue =>e SERVER_LOG.fatal(...) end })
  ```
* Rust services/game.rs:342-360 / 373-376: every duel has its own 100 ms clock and calls `ai_update_rescued()`
  for that duel only.
* Effects that Rust drops:
  1. If any AI raises (for example a `NoMethodError` inside a feat hook reached from the AI's event chain), the `each` stops.
     Every AI after it in `@@current_list` (CPU duels of **other players** on the same server process) skips that
     1 s tick. Rust isolates each duel. Ruby's context leaves the failing chain `:active`, so it does not re-raise
     every tick. The cost is one skipped tick per exception.
  2. `finish_ai` (fired from inside `a.update` when OneToOneAi's goal `entrant.dead?` is met) runs
     `@@current_list.delete(self)` while `each` is still iterating. Ruby then skips the next AI in the list for that tick.
  3. Every AI in the process is phased to the same 1 s timer. Rust phases each duel to its own creation time.
* Scenario: two CPU quest duels on one QuestServer. In Ruby, the one that finishes first (or raises) delays the other AI's
  next think step by 1 s. In Rust there is no delay. Only the moment AI actions arrive changes, not the decisions.

### F2. AI duel listeners after `finish_ai`. Severity: low. Confidence: UNREACHABLE in practice
* Ruby ai.rb:105-115 sets `@entrant = nil` but leaves the listeners the AI registered **on the duel** in place
  (`remove_all_event_listener` only clears listeners of the AI's own events). If a duel phase starts later,
  `duel_move_card_drop_handler` → `choice_move_card_action` → goal `entrant.init_done?` → `nil.init_done?`
  raises NoMethodError inside MultiDuel.update.
* Rust ai.rs:403-407 only sets `alive=false`. The duel listeners stay, and `ai_func` keeps using `ai.entrant`
  (ai.rs:399), so the dead AI would keep playing.
* Reaching this needs a phase start after the AI's entrant total HP < 1 **and** after an AI tick saw it. At that
  point the duel is already finishing (the same condition ends the 3v3 duel), and exit_game removes the duel's listeners
  before calling `finish_ai`. Recorded only because the two sides would diverge if it ever happened.

### F3. Feat whose generated check is empty: Ruby returns nil (never fires), Rust returns true (always fires). Severity: low. Confidence: CONFIRMED, UNREACHABLE with shipped data
* Ruby feat.rb:208-213: `def self::condisin_fN(owner,range_free=false)\n  <empty>\nend` → `nil`.
* Rust feat.rs:84-101/`check_cond` feat.rs:458-475: `Cond { terms: [] }` → the loop never runs → `true`.
  (The easing path handles this case: feats.rs:212 `Some((_, _, _, true)) => false`. The base path does not.)
* Trigger: a `feats.condition` of `""` or one with no recognised token (for example only a distance prefix such as `"LM:"`
  gives `(range_free || owner.distance != 1)`, which is not empty. Pure `""` or something like `"X1"` is). None of the
  1728 shipped rows produce an empty check, so this only matters if an operator edits the table.

### F4. Missing / NULL master rows are tolerated by Rust where Ruby crashes. Severity: low (data integrity). Confidence: CONFIRMED
* duel_load.rs:166 `feats.into_iter().filter(|f| m.feats.contains_key(&f.0))` and :170 `filter_map` on
  passive skills drop inventory rows whose Feat / PassiveSkill does not exist.
  Ruby chara_card.rb:592-599 `@feats[f.feat.feat_no] = f.feat.id` / `s.passive_skill.passive_skill_no` raise
  NoMethodError in `init_card`, so MultiDuel.new fails and the duel never starts. In Rust the duel starts without that feat.
  (Ruby would also crash later in `decision_feat` step 1: `@@ai_card_cond_set[id]` is nil, so `nil.each`.)
* duel_load.rs:59-63 `feat_no: n(no)`, `pow: n(pow)`, `caption/condition/dice_attribute: unwrap_or_default()`
  turn NULLs into 0 / "". Ruby: NULL `feat_no` makes `"__FEAT__"`→`""` a syntax error at boot.
  NULL `pow` makes `tmp_power += nil` raise a TypeError. NULL `dice_attribute` makes `nil.split` raise. NULL `orig_caption` makes the
  `f.caption.include?` callers raise.
* Only reachable with a broken master DB.

### F5. `cure_status` on a card whose `@status` is `[]`. Severity: low. Confidence: UNREACHABLE
* Ruby chara_card.rb:327: `if @status` is true for `[]` (set by `finalize_event`, :377), so for charactor 20/27 it still
  calls `check_unseal_active_armor_feat`, and `method_missing` on a nil `@event` raises.
* Rust chara.rs:253: `if c.status.is_empty() { return V::Nil; }` skips the pilot check.
* No live path calls `cure_status` on a finalized card (finalize happens only at exit_game, and in the transform
  path on the new card before its `init_card`).

### F6. CharaCard model helpers on incomplete rows. Severity: low. Confidence: CONFIRMED (edge)
* `duel_start_dialogue`, dialogue.rs:184: `let (Some(rarity), Some(level)) = ... else bail!`. A NULL `level` aborts
  even when both rarities are > 5, where Ruby (chara_card.rb:141-142) never reads `level`. dialogue.rs:180 also
  `ruby_to_i`s the first comma field, while Ruby passes the raw string to `CharaCard[...]`. That only differs for
  non-numeric ids such as `"12abc"`, which DB casting resolves differently.
* `CharaCardRow::parent` (db/avatar.rs:190) reads `parent_id` through a LEFT JOIN, so a card whose `charactors` row is
  missing falls back to `charactor_id`. Ruby `self.charactor.parent_id` (chara_card.rb:196) raises NoMethodError
  (deck `same_person?` check in chara_card_deck.rb:315).
* `same_person?` with NULL `charactor_id`: Ruby `nil == nil` is true and `nil == 0` is false. Rust `unwrap_or(0)` makes NULL
  equal to 0. Default-valued columns make all of these unlikely.

### Notes (not differences)
* `tools/dump_feat_conditions.rb` feeds `caption.split('|').first` to `ai_phase_cond_gen`, while the product
  (`Feat::new`, like Ruby's `orig_caption`) uses the full caption. This distortion only affects the rewriter's test
  fixture, not the server. On shipped data the markers are always in the head, so the results agree anyway.
* `feat_hand_set` panics where Ruby raises `true.include?` (ai.rs:271), and `decision_feat` step 2 panics on a second push
  (ai.rs:537). The first is equivalent to Ruby; the second can never happen in Ruby either.

## Coverage stats
* Ruby methods in scope: 126 (ai.rb 59, feat.rb 25, passive_skill.rb 7, chara_card.rb 1-634 35), plus 74
  EventRule declarations (ai_event.rb 24, avatar_event.rb 50) and the constant tables.
* Reviewed: 126/126 methods, 24/24 AI rules compared with duel_events.json, 50/50 avatar rules (declaration-only, no logic).
* No Rust counterpart: 31 methods, all dead or without observable effect: AI.init, AI.chara_cards_ids, 7 empty predicates,
  carse_none?, find_chance_card, FeatChecker#check_feat, Feat data_version/refresh/version/get_data_csv_str/
  ai_anti_card_cond_gen, PassiveSkill data_version/refresh/version/replaced_caption/get_data_csv_str,
  CharaCard data_version/refresh/version/up_tree/down_tree/story_id/dialogue_id/feats_id/passives_id/
  feat_event_no_to_id/get_data_csv_str, reset_passives_enable, plus `finalize_event` x2 and `method_missing`, which have no direct counterpart.
* Findings: 0 high, 0 medium, 6 low (F1 confirmed, timing only; F2 unreachable; F3 unreachable with shipped data; F4 and F6
  data-integrity; F5 unreachable).
