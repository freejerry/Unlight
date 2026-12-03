# 12 – Duel core (event runtime, MultiDuel, Entrant, Deck/EventDeck, ActionCardEvent, dumper)

Blind review. Ruby: `app/server/src/rule/{event/event.rb, context.rb, multi_duel.rb, event/multi_duel_event.rb, entrant.rb, event/entrant_event.rb, deck.rb, event_deck.rb, event/deck_event.rb, event/action_card_event.rb}` plus the `ActionCardEvent` / ActionCard helpers in `model/action_card.rb` that the scope's events call. Rust: `server-rs/crates/unlight-server/src/rule/{event.rs, mod.rs, defs.rs, duel.rs, entrant.rs, deck.rs, num.rs, rng.rs}` and, for the entrant helpers that were inlined there, `feat.rs` / `feats*.rs`. Generated inputs: `server-rs/tools/dump_duel_events.rb`, `dump_duel_constants.rb`, `protocol/duel_events.json`, `protocol/duel_constants.json`. I skipped `trace.rs`: it is a test harness, not product logic. `traps.rs` ports `chara_card.rb` code, which is outside this Ruby scope, so I only skimmed it.

## 1. Dumper / JSON fidelity (dump_duel_events.rb, duel_events.json, duel_constants.json)

I checked these with scripts against the JSON and by reading the dumper:

- Every DSL field that affects behaviour is captured: func, context strings (already joined with `->` and carrying the `Unlight::` prefix), guards and goals (OR of AND-groups; only `[recv, method]` is used, which is what `list_check?` reads), type, hook (recv, event, priority; `priority||0`), duration (none/times/sec plus value), the start/finish flags, and acts (in order, duplicates kept). Only `dsc` is dropped, and nothing reads it.
- Every act names an existing rule. Every hook target (`h[1]`) is an event that the target's class registers. Every hook priority is an Integer. No hook-type rule has guards, start, duration or acts. **No hook-type rule has both goals and `event :finish`.** That matters: Ruby's `remove_*_hook_*` would raise NameError on the undefined `guarded`/`ret`, and Rust never calls finish handlers there. Since the combination does not exist, the two cannot diverge.
- The contexts contain no regex metacharacters, so Ruby's `check_list =~ /cond/` and Rust's `contains` give the same result. The `Unlight::Duel::*` contexts (OccurDefeat/OccurIdea) never match on either side.
- Five rule classes are defined twice (`CheckStateDownAttackStateEvent`, `CheckStateDownDefenceStateEvent`, `FinishStateDownStateEvent`, `UseKirigakureFeatDefenseDoneOwnerEvent`, `FinishGameEvent`). The dumper loads the files in sorted order; production loads them in `unlight.rb` order. Each pair is either inside one file or identical, so the final state is the same: the second CheckStateDown definition sets priority 0, and Kirigakure ends up with a duplicated goal group. All regist_event calls run after every event file is loaded, so the generated code sees that same final state.
- Class registration order: regex scan of `rule/*.rb` plus `model/action_card.rb` and `model/chara_card.rb`. Every `regist_event X` line is at class-body level. The duplicates (`Deck: draw_cards_event` twice, two CharaCardEvent duplicates) match Ruby's `@@init_list`, which also holds them twice and is harmless. EventDeck gets only its own 3 events, because Ruby keys `@@init_list` by `Module.nesting[0]` (the defining class). Rust matches this.
- `EventRule::dispose` nils the func of `EventRule.instance` (the base singleton), not the subclass's, so re-registering the same rule keeps its func. The dumper's `func` is therefore correct.
- `duel_constants.json`: STAGE_DECK, SPECIAL_MESSAGE_SET and ATTRIBUTE_REGIST_MESSAGE_SET are dumped verbatim. The locale file is hard-coded to `locale_constants.rb_sb`, which is the only one in the repo.
- Hard-coded Rust constants that I checked against Ruby: `ACTION_EVENT_NO` (deck.rs:22 == action_card_event.rb, including the bogus `occur_quick_event` for event_no 10, where both sides crash), RULE_*, RESULT_*, DUEL_BONUS_*, EXP_POW=5, GEM_POW=10, DUEL_BONUS_POW=10, BATTLE_TIMEOUT_TURN=18, TABLE_*, MOVE/BATTLE_RULE_EVENT_CARD_NO, A1D1..A1E1 ids, SLOT_MAX_EVENT, DEFAULT_DISTANCE.

**Conclusion: the dumper and JSON are faithful. I found no difference there.**

## 2. Event runtime semantics (event.rb + context.rb vs event.rs + mod.rs)

I read the generated code (`regist_event` → `context_check_gen(guard_check_gen(type_main_gen)) + goal_check_gen`) side by side with `World::ev` (event.rs:440).

| Aspect | Ruby | Rust | Status |
|---|---|---|---|
| Context check before anything, nil returned on failure | `if context_check(..)||..` wraps everything | event.rs:442 | same |
| Guard OR-of-ANDs, short-circuit order | `list_check?` | `list_check` 242 | same |
| Guard failure: `event_start` if `@ctx==[]`, `guarded=true`, goal check still runs (finish handlers skipped; suspend if goal false) | guard_check_gen | 521-528, 529-565 | same |
| Instant body only when chain `:active`; start listeners → duration counter/timer → before hooks → proxy-or-func(*args) → after hooks | instant_main_gen | 450-475 | same |
| Act loop: outer status check once, then sequential `if act_counter==i`, increment only if chain still active | act_list_gen | 476-490 | same |
| Goal check (instant only): `(active||return) && (last==nil || last.last==:f)`; method-name-only comparison | goal_check_gen | 529-565 | same |
| Goal: `list_check || counter>=n` / `Time.now-(timer||=now) > n` | duration_result_gen | 535-544 | same (time source: see F9) |
| No-goal instant: finish handlers, `event_finish`, then `_init` again | | 556-563 | same |
| Hook types: start listeners, `unless include?` → unshift (before) / push (after), `sort!` by priority, proxy replace, extra `[remove_*,-1]` unshifted into the **before** list every call (no dedupe) | before/after/proxy_main_gen, hook_add_remove_gen | 492-519 | same. Ruby 2.7 `sort!{}` uses glibc qsort_r (mergesort); I checked it is stable for 2–300 elements, as Rust's `sort_by_key` is |
| `remove_*_hook`: goal check, delete all `[method(func),pri]`, `_init`, delete all remove entries from the before list | *_remove_gen | 319-337 | same |
| `send_all_hook`: clone, restart from 0 when the length changes, continue on a stale copy when the length is unchanged | 208-224 | 281-316 | same, except that Ruby keeps comparing against the *array object* passed in while Rust re-reads the live list (only differs if `remove_all_hook` reassigns the ivars mid-walk; unreachable, see F13) |
| Start listeners: shift loop, then into done; init merges done back and `uniq!` | init_gen | 84-101, 394-404 | same |
| Finish listeners: live `each` with (self, ret) | finish_event_gen | 406-412 | same |
| Context `event_start` (first active, else first return → active, else new chain), `event_suspend` (raise if not active/return), `event_finish` (pop; size 1 → delete+clear+init; else :return, init, parent `_action_increment`, re-call parent if `@resumed`) | context.rb | 158-204 | same |
| `event_resume` over a clone, live status check, `delete([])` | context.rb:99 | 207-220 | same (Rust lacks the `@parent==self` check; it is only ever called on the owners: Duel, AI, Reward) |
| Shared contexts: Duel/Entrant/Deck/EventDeck/ActionCardEvent/CharaCardEvent share one; AI and each Reward create their own | create/share_context | mod.rs:78 `ctx_index` | same |
| `check_list` cache staleness | updated only in event_start/suspend/finish/resume; stale inside `event_finish` between the pop and the update | computed live | see F12 (unreachable) |
| dist_get receivers | `send(name)` | mod.rs:294 | same for every receiver the JSON uses |
| `remove_all_event_listener` / `remove_all_hook` per class list | 241-248 | 120-141 | same (Ruby reassigns new arrays, Rust clears in place) |
| RNG (MT19937, `rand(n)`, `rand`, `shuffle!`, `sample`, `rand(1)` consumes nothing) | Kernel | rng.rs | same, checked against ruby 2.7.8 here |

## 3. Coverage table

### event.rb (59 defs incl. generated) / context.rb (12)
| Ruby def | Rust | Status |
|---|---|---|
| EventRule.initialize/dsc/func/func_name/hook_func_name/dispose/context/type/duration/event/goal/guard/act/add_decision/describe/obj_list_include?/instance_method_include? | dumper + defs.rs | same (load-time DSL) |
| BaseEvent.init_list / initialize | event.rs:74 init_events | same |
| send_all_hook | event.rs:281 | same (F13 note) |
| func_do / dist_get | mod.rs:294,312,328 | same |
| remove_all_event_listener / remove_all_hook | event.rs:120/132 | same |
| list_check? | event.rs:242 | same |
| generated `_init`, add/remove_start/finish_listener, remove_listener_all, remove_hook_all, `_action_increment`, `_start_event_do` | event.rs:84-141,394 | same |
| context_check_gen / guard_check_gen / goal_check_gen / finish_event_gen / start_event_gen / type_main_gen / instant_main_gen / act_list_gen / before/after/proxy_main_gen / hook_add_remove_gen / hook_remove_gen / before/after/proxy_remove_gen / duration_result_gen / duration_check_gen / regist_event / underscore | event.rs:440 ev, 319 remove_hook | same |
| Context#create_context/share_context | mod.rs:78 | same |
| event_start / event_suspend / event_finish / event_resume | event.rs:158/177/184/207 | same |
| interrupt_event | – | dead (no callers) |
| context / context_check / context_to_s, ContextValue#check_list_update/to_s | event.rs:223/235 | same (F12) |

### multi_duel.rb (45 defs)
| Ruby def | Rust | Status |
|---|---|---|
| MultiDuel.update | duel.rs:229/238 (per World) | DIFF F8 (cross-duel tick) |
| initialize | duel.rs:102 new_multi_duel | same (RNG order: fillers s0, s1 → Deck shuffle → chara init → event deck shuffles → AI) |
| init_chara_card | creator-passive path via rekey_obj (chara scope) | not reviewed here |
| change_player_to_ai | duel.rs:203 | same |
| refresh_quest_ai | – | dead (no callers; Ruby also reads a mistyped `@ai_rank`) |
| check_abnormal_end_data, destruct, exit_game | services/game.rs | out of scope (services) |
| rule / is_get_bp / first_entrant / second_entrant | duel.rs:217-223 | same |
| get_event_deck | inlined in feats (`Obj::EvDeck(owner)`) | same |
| win_bp / lose_bp | services/game.rs:471+ | out of scope |
| update | duel.rs:238 | same |
| start | duel.rs:280 | same |
| start_turn | duel.rs:281 | same |
| refill_card / refill_event_card | duel.rs:292/305 | same |
| move_card_drop / finish_move / chara_change / dead_chara_change / finish_turn | duel.rs:315/428 | same |
| determine_move | duel.rs:316 | DIFF F3 (unknown direction) |
| determine_chara_change / determine_dead_chara_change | duel.rs:353 | same |
| battle_card_drop | duel.rs:362 | same |
| determine_battle_point | duel.rs:363 | same (`@bp=[]` vs `[0,0]` during resolve hooks; nothing reads it, F14) |
| battle_result / roll_cancel= | duel.rs:374 | same |
| damage | duel.rs:400 | same |
| change_initiative | duel.rs:421 | same |
| finish_game | duel.rs:498 (+ services set_result) | same in rule scope |
| game_end? / game_start_ok? / game_start? | services | out of scope |
| timeout? | duel.rs:246 | same |
| get_reward_result | duel.rs:479 | same |
| set_initiative | duel.rs:252 | same |
| calc_gem | – | dead (empty) |
| set_turn | feats2.rs:72 duel_set_turn | **DIFF F1** |
| set_last_turn | duel_ctrl.rs:554 | same |
| set_over_turn | duel.rs:211 | same |

### entrant.rb (192 defs)
| Ruby def(s) | Rust | Status |
|---|---|---|
| initialize | entrant.rs:330 create_entrant | same (Integer vs f64 for result_exp/base_exp/exp_bonus; the returned exp/gems are identical and those ivars are never read outside) |
| set_foe, chara_cards, current_chara_card(_no), current_hit_point(=), hit_point, current_hit_point_max, total_hit_point, damage_set, remain_hp_set, cards_lack_num, field_status | entrant.rs Ent impl 119-160 | same |
| weapon_bonus / weapon_bonuses / unknown_weapon_bonuses (flat 9-zero quirk kept) / weapon_passives(_str) / current_weapon_passive | entrant.rs:163-198 | same |
| add_current_weapon_bonus / adjust_weapon_status / reset_current_weapon_bonus / reset_current_default_weapon_bonus / set_current_default_weapon_bonus / has_weapon_status / has_weapon / set_dummy_weapon / current_weapon_bonus(_at) / current_default_weapon_bonus / get_effective_weapon_status | entrant.rs:200-290, feats3.rs | same (has_weapon_status nil arrays: Rust panics where Ruby's `nil != 0` gives true; unreachable because the dummy weapon only goes on a slot that was just reset to zeros) |
| change_current_chara_card | creator transform (chara scope) | not reviewed |
| set_direction | entrant.rs:681 | same (feeds F3) |
| move_card_add / move_card_remove / battle_card_add / battle_card_remove / battle_card_rotate / move_card_rotate / card_rotate / battle_card_rotate_silence | entrant.rs:687-788, feats3.rs:255 | same (F5 on uniq) |
| card_is_enabled? / get_locked_cards_id / card_lock / clear_card_locks | entrant.rs:593,789,796 | same |
| add_table | – | dead (AddTableAction never called) |
| move / hide_move | entrant.rs:801/839 | same |
| chara_change | entrant.rs:840 | **DIFF F2**, F15 |
| start_ok | services | same |
| init_done / move_done / attack_done / deffence_done / change_done | entrant.rs:880-904 | DIFF F6 (return value; not observable) |
| move/battle_card_add_succes, damaged, determine_damage, revive, constraint, set_damage_log, party_damaged, healed, is_dark?, hit_point_changed, party_healed, cured, sealed | entrant.rs:905-1020, 619 | same |
| dealed | entrant.rs:1021 | DIFF F4 (nil card) |
| use_action_card / discard / discard_table | entrant.rs:1028/1045 | same |
| point_update / point_rewrite / special_dealed / grave_dealed / update_weapon / special_event_card_dealed / update_card_value / dice_roll | entrant.rs:1058-1070, 923 | same |
| battle_phase_init / move_phase_init | entrant.rs:1071/1141 | DIFF F10 (unreachable) |
| cards_max_update / cards_max(=) | entrant.rs:1081, 559 | same |
| duel_bonus / duel_message / attribute_regist_message / set_turn / alter_mp / mp_evaluation / set_initiative | entrant.rs:1082-1112 | same |
| special_message | entrant.rs:1087 | DIFF F11 (unreachable) |
| attack_point / deffence_point / bp_calc / dp_calc / mp_calc | entrant.rs:502-508,1113-1140 | same |
| predicates start_ok? … not_initiative?, direction_set? | entrant.rs:654 | same |
| change_done= / change_need= / tmp_power(=) / tmp_focus(=) / damage_pow(=) / move_point(=) / invincible(=) / const_damage_guard(=) / table_cards_lock(=) / bp_calc_unenabled(=,?) / move_point_abs | struct fields | same (damage_pow default nil vs 0, F14) |
| get_direction | entrant.rs:139 | **DIFF F3** |
| point_check / point_check_silence | entrant.rs:520/543 | same (Num I/F equality matches Ruby `!=`) |
| move_point_check | – | dead (empty) |
| move_point_appearance / distance_appearance | duel.rs:344, entrant.rs:511 | same |
| battle_point_calc / ignore_weapon_status / get_battle_table_point / get_battle_table_focus_point | entrant.rs:417-461 | same |
| change_phase_init | inlined duel.rs:355 | same |
| get_move_table_point / get_move_table_focus_point / get_table_max_value | entrant.rs:463-500 | same |
| get_table_card_types | feats.rs:103 | same |
| get_type_point_table_count | feats.rs:170 | same |
| get_same_number_both_sides_table_count | feats3.rs:214 | same |
| convert_to_arrow | feats3.rs:333 | same |
| search_check / search_check_wld_card / greater_check / below_check / get_max_value_type | feat.rs:470-590 | same (F16, unreachable) |
| reset_on_list_by_type_set / on_card_by_type / table_point_check | traps.rs:209, entrant.rs:1167/1179 | same |
| get_card_points_set | inlined feats2.rs:1705 | DIFF F7 (low) |
| get_type_table_count, get_type_table_count_both_faces, get_type_point_below_table_count, get_equal_type_point_table_count, get_table_max_value_same_arrow_sword, search_move_table, get_feat_battle_table_on_list | – | dead (no callers in chara_card/controllers) |
| get_type_cards_count_both_faces / get_type_point_cards_both_faces / greater_check_of_type / greater_check_type_set / table_count / current_on_cards / clear_feat_battle_table_on_list | inlined in feats*/duel_ctrl (chara/controller scope) | trivial; not re-audited per call site |
| current_on_card_value / reset_feat_on_cards / attack_type / move_table / battle_table(=) | entrant.rs:291-320 | same |
| card_replace | entrant.rs:565 | DIFF F5 |
| exit_game | services/game.rs:507 | out of scope |
| trap_action / trap_update / dice_attribute_regist / set_field_status | entrant.rs:1151-1160 | same |
| update_exp / update_gems / dice (defined on module Unlight, reached through top-level `include Unlight`) | duel.rs:438-476 | same (float evaluation order identical) |

### deck.rb (19) / event_deck.rb (13)
| Ruby def | Rust | Status |
|---|---|---|
| Deck#initialize / init_cards (+ ActionCard.deck_with_context) | deck.rs:213 | same |
| deck_init | deck.rs:348 | same |
| draw_cards | deck.rs:358 | DIFF F4 (nil card) |
| draw_grave_cards / get_grave_card_count | feats3.rs:121-142 | same |
| draw_low_cards | deck.rs:381 | same |
| use_card / use_grave_card / throw_card | deck.rs:274/288 | same (F5 equality note) |
| exist? / empty? / size / used_cards | inlined / mod.rs:317 | same |
| get_card | – | dead (spec only) |
| all_cards_add_event_listener / all_cards_remove_all_event_listener | services | out of scope |
| get_joker_card (+ ActionCard.get_joker_card) / append_joker_card | deck.rs:304/408 | same (F4 when no joker is available) |
| EventDeck.create_decks (+ event_cards_to_action_cards / check_event_card_max / get_from_event_card) / initialize / init_cards | deck.rs:231 | same (Rust panics on a missing ActionCard row where Ruby silently skips nil; data-dependent, unreachable with consistent master data) |
| EventDeck#draw_cards / use_card / throw_card | deck.rs:358/274/288 | same |
| replace_event_cards | deck.rs:149 | DIFF F11b (return value for negative n; unobservable) |
| freez_event_cards | feats3.rs:1951 inline | same |
| card_add_event_listener / all_cards_* | services | out of scope |
| deck_init (EventDeck) / create_chance_card | deck.rs:348/407 | same |

### ActionCardEvent (model/action_card.rb 432-600, 22 defs) and ActionCard helpers
| Ruby def | Rust | Status |
|---|---|---|
| initialize / finalize_event / regist_action_card_event / init_card / init_event_card | deck.rs:188 new_card | same |
| dealed / throwed / droped / occur_* / chance / curse / heal / damage / cure / chalice / poison / update_card_value | deck.rs:455-560 | same (F17: chance on a Deck-origin card is unreachable) |
| up / up? / get_type_value / battle_point / move_point / get_value_max / get_types / joker? / rewrite_u/b_value / refresh_values | deck.rs Card impl, 319, 438 | same (refresh reloads from the master cache instead of a DB SELECT) |

## 4. Findings

**F1. MultiDuel#set_turn does not sync the duel's duration counter. (medium, CONFIRMED)**
- Ruby multi_duel.rb:696-707:
  ```ruby
  if v <= BATTLE_TIMEOUT_TURN
    @turn = v
    @three_to_three_duel_counter = v
  else
    @turn = BATTLE_TIMEOUT_TURN
    @three_to_three_duel_counter = BATTLE_TIMEOUT_TURN
  end
  ```
- Rust feats2.rs:72-77:
  ```rust
  self.duel.turn = v.min(super::duel::BATTLE_TIMEOUT_TURN);
  // no st(Obj::Duel,"three_to_three_duel").counter update
  ```
- ThreeToThreeDuel ends when `alpha dead? | beta dead? | self timeout? | counter >= 18`. The Clock Works feat (chara_card.rb:13550, `duel.set_turn(duel.turn+num)`) makes Ruby jump the counter together with the turn, while Rust's counter lags by `num`. When `battle_timeout_turn == 18` (PvP and quest), `timeout?` hides the gap. In a raid, `battle_timeout_turn` is the client-supplied `turn` of `cs_boss_duel_start`, and Ruby does not validate it. With `turn > 18` and Clock Works on the player's card, Ruby ends the duel at turn 18 (counter == turn) and Rust plays `num` extra turns. Contrast: `set_over_turn` and `set_last_turn` do update the counter in Rust.

**F2. chara_change with a negative index. (medium, LIKELY)**
- Ruby entrant.rb:635: `if !@change_done && @chara_cards[i] && @hit_points[i] > 0` then `@current_chara_card_no = i`.
- Rust entrant.rs:858-860: `let i = i as usize; ... i < self.charas[e].len() && ...`.
- `cs_chara_change(index)` is decoded as a signed `:char` (command.rb:99 `unpack('c')`). If the client sends -1 to -3 during chara_change_phase (CharaChangeAction has no guard), Ruby resolves the card with negative Array indexing, removes and re-inits events, and sets `@current_chara_card_no` to the negative value. The reply then carries index -1 and all later `@hit_points[@current_chara_card_no]` accesses go through the negative alias. Rust casts to a huge usize and ignores the request. Only a modified client can trigger this, but the game state then differs.

**F3. get_direction returns 0 instead of nil for an unknown direction. (medium, LIKELY)**
- Ruby entrant.rb:1196-1208: `case @direction ... when DIRECTION_CHARA_CHANGE 0 end`, so any other value gives nil.
- Rust entrant.rs:139-145: `_ => 0`.
- `cs_set_direction(dir)` stores any value that `forbidden_direction?` does not reject; an unknown value passes. In Ruby, `determine_move` then evaluates `nil * move_point.abs` and raises NoMethodError inside `MultiDuel.update`. The chain is left `:active` with nothing to resume, so the duel freezes. Rust treats the value as "stay" and the duel goes on. Modified-client only.

**F4. A nil card in the Deck: Rust panics where Ruby carries on. (low, CONFIRMED)**
- Ruby deck.rb:43-45 `c = @deck_cards.last; ret_cards << c; use_card(c)` (`use_card(nil)` deletes every nil); entrant.rb:891 `@cards << card` (nil kept); `card.dealed_event(self) if card`.
- Rust deck.rs:374 `.expect("nil in deck")`; entrant.rs:1022 only pushes a `V::Card`.
- `append_joker_card` puts `nil` into the deck (both sides) when no joker can be created or found. That happens when the joker cap is reached, none are in the grave and none are in the deck. Ruby then draws the nil into the hand and fails later in some other place (e.g. `nil.id`). Rust panics immediately during the draw. Both are error paths, but they fail at different points, with different packets and state.

**F5. Sequel value equality vs instance identity for ActionCards (`card_replace`'s `dst.uniq!`). (low–medium, LIKELY)**
- Ruby entrant.rb:1927-1935: `ret = from.reject! { |b| (b.id == a) && (dst << b) } ... dst.uniq!`. `uniq!` uses `Sequel::Model#hash` ([model, pk]) and `eql?` (same values), so two distinct ActionCard instances with the same id and values collapse into one.
- Rust entrant.rs:581-589 dedupes by card index.
- EventDeck#replace_event_cards starts its own `@c_num` at 0, while `create_decks` used a c_num shared between both decks, so it can create a second instance whose id equals one already in the hand. If the player has both and plays that id, both cards move to the table. Ruby then drops one (it vanishes from table and hand, and the bp sum counts one card); Rust keeps both. The same identity-vs-`==` gap exists in `Deck#use_card`/`throw_card`'s `delete` and in `Deck#exist?`'s `include?`, but those only reach event cards, which never enter those lists.

**F6. Done-actions return nil instead of `{}`. (low, UNREACHABLE)** Ruby init_done/move_done/attack_done/deffence_done/change_done return the new `@feat_battle_table_on_list = {}`; Rust returns `V::Nil` (entrant.rs:880-904). This value only reaches finish listeners, and every controller handler ignores `ret` (duel_controller.rb:795-827).

**F7. get_card_points_set with values of 10 or more. (low, LIKELY / data-dependent)** Ruby entrant.rb:1645-1651 does `ret[a.battle_point(type)-1] = true`, which grows the array for indexes of 9 and above. Rust feats2.rs:1708 does `set[(bp - 1).rem_euclid(9)]`, which wraps 10 to index 0 and so can wrongly satisfy Sword Dance's `set[0]` tests. It also stores 9 entries where Ruby stores 10 or more in `sword_dance_card_set`. It only triggers if a SWD value of 10 or more exists (e.g. through a rewrite). The 0-point case (index -1 → 8) matches.

**F8. Cross-duel update isolation. (low, LIKELY)** Ruby `MultiDuel.update` iterates `@@current_list.each { update }` under a single rescue (game.rb:52-58).
- An exception in one duel skips every later duel for that tick.
- `finish_game` → `destruct` deletes from `@@current_list` while it is being iterated, which skips the next duel for that tick.

Rust updates each World separately (duel.rs:229). The result is a 0.3 s timing difference for other duels.

**F9. Clock source for `:sec` durations. (low, LIKELY)** Ruby reads `Time.now` (float, wall clock) at every check. Rust compares `World::now`, which services set once per request or tick (event.rs:463,539). Phase timeouts (START 60 s, INIT/BATTLE 120 s) can fire up to one tick apart, and only if some path forgets to refresh `now`.

**F10. battle_phase_init / move_phase_init: order of throwing vs clearing. (low, UNREACHABLE)** Ruby throws each table card while `@table` is still populated and clears it afterwards. Rust `mem::take`s the table first (entrant.rs:1072,1142). This would only show if a `throwed_event` hook or listener (`refresh_values` → `update_card_value_event`) inspected the entrant's table, and none does.

**F11. special_message edge cases. (low, UNREACHABLE)** For a missing key with an argument, Ruby raises NoMethodError (`nil.gsub`) and Rust returns nil. For a Float argument, Ruby formats `"x.0"` and Rust panics. Every Ruby caller passes a valid key and a String/Integer. **F11b.** `replace_event_cards` with negative `n`: Ruby returns `n`, Rust returns `c_size.max(0)` (deck.rs:184). No caller uses the return value with a negative `n`.

**F12. Stale `check_list` in Ruby. (UNREACHABLE)** Ruby only refreshes `check_list` at the end of `event_finish`, after the resumed re-call of the parent. Rust computes it live. During that window the parent (three_to_three_duel, no contexts) runs the next act, and that act's `event_start` refreshes the list before any context check. Phase rules have no contexts. So no context check ever sees the stale list.

**F13. send_all_hook on a reassigned list. (UNREACHABLE)** Ruby's `remove_hook_all_*` assigns new arrays, so a walk already in progress would keep calling the old list; Rust clears in place and stops. `remove_all_hook` only runs at exit or finalize, never inside a walk of the same object's own hook lists (CharaCardEvent's own lists are never hook targets).

**F14. nil vs 0 initial values. (UNREACHABLE)** `@tmp_damage`, `@tmp_dice_heads_atk/def`, `@damage_pow`, and `@bp = []` during the resolve hooks are nil in Ruby and 0 in Rust (duel.rs:366). Nothing reads them before they are assigned.

**F15. chara_change when no card is alive. (UNREACHABLE)** Ruby `@chara_cards[nil]` raises TypeError; Rust skips. The phases are guarded by `live?`/`current_live?`, so chara_change cannot run with every card dead.

**F16. feat_battle_table_on_list on a missing key. (UNREACHABLE)** Ruby's `h[k] |= bits` on a missing key stores `true`, and `current_on_card_value` would then raise. Rust ORs into 0. `check_feat` always calls `reset_feat_on_cards` first. Likewise, `get_max_value_type` with empty signs and `min=true` raises in Ruby and returns `[]` in Rust; no caller passes empty signs.

**F17. ActionCardEvent#chance on a card from the normal Deck. (UNREACHABLE)** Ruby `@ac.duel` is nil for Deck cards (`nil.deck` raises); Rust always draws from `Obj::Deck`. No event_no 1-5 card is in STAGE_DECK.

## 5. Coverage stats
- Defs in scope: event.rb 59 (including generated), context.rb 12, multi_duel.rb 45, entrant.rb 192, deck.rb 19, event_deck.rb 13, ActionCardEvent 22, plus the rule DSL files (multi_duel_event 19 rules, entrant_event 67, deck_event 5, action_card_event 19, all checked through the JSON). That is **362 defs**.
- Reviewed against Rust: 362. Not found or dead: about 14 (interrupt_event, refresh_quest_ai, calc_gem, add_table, move_point_check, get_card, and 8 unused entrant helpers). Delegated to services or chara scope and not audited here: about 12 (exit_game×2, destruct, check_abnormal_end_data, win/lose_bp, game_start_ok?/game_start?/game_end?, init_chara_card, change_current_chara_card, all_cards_* listener helpers).
- Coverage: about 100% of the defs that can be reached in product play.
- Findings: 3 medium (F1 confirmed; F2, F3 likely), 5 low (F4 confirmed; F5, F7, F8, F9 likely), and 9 unreachable or unobservable notes (F6, F10–F17).
