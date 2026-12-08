# Round 12 / C: duel core whole-file re-read (rb = c0c9197)

## (A) Coverage

| Rust file | functions read | Ruby counterpart | status |
|---|---|---|---|
| rule/mod.rs | World::rand, rng helpers, cur_chara, ents/charas accessors, CurNo raw/idx | Kernel#rand, entrant.rb current_chara_card | same, except rand(n<0), which is UNREACHABLE (see C1) |
| rule/num.rs | Num Int/Float, floor_div, rem, Display, to_i | Integer/Float ops, Float#to_s | same in reachable ranges. Display of >=1e16 / <1e-4 / Inf and to_i of NaN/Inf differ, but these are unreachable or low; already covered by an earlier F11 |
| rule/defs.rs | JSON loaders, context matching, nil-entry handling | EventRule constants, `=~` context checks | same (the context strings have no regex metacharacters, so `contains` is the same as `=~`) |
| rule/event.rs | ev, event_start, suspend, finish, resume, send_all_hook, remove_hook, ev_init, start_event_do, finish_handlers, list_check, before/after/proxy registration, durations | event.rb, context.rb, module_eval-generated methods | same. Hook sort stability is environmental (known) |
| rule/duel.rs | new_multi_duel, set_initiative, refill_card, refill_event_card, determine_move, damage, battle_result, change_initiative, finish_game, update_gems, update_exp, get_reward_result | multi_duel.rb | same. result_exp is f64 vs Integer, numerically equal |
| rule/deck.rs | draw_cards, draw_low_cards, append_joker_card, get_joker_card, replace_event_cards, create_event_decks, throw_card, use_card, card_func events (chance/curse/heal/damage/cure/chalice/poison) | deck.rb, event_deck.rb, action_card.rb | same. use_card identity issue is known F5. event_no 10 `occur_quick_event` crashes in both (Ruby NoMethodError, Rust panic) |
| rule/chara.rs | init_card, init_event, remove_event, all state check/finish handlers, on_buff/update_buff/off_buff, dealing_restriction, constraint, stuffed_toys, monitoring, time_lag, machine_cell, ax_guard, check_harbour, check_field_status_finish_turn, discard, regist_dice_attribute, set_state_raid, cure_status | chara_card.rb 243-354, 586, 3100-4200, 25810-26290 | same except NEW-1 (on_buff negative index) and cure_status empty-status early return (unreachable) |
| rule/ai.rs | create_ai, handlers, chance?/carce?, ai_drop, useless merge, cards_*_points, decision_feat/dist/attack/deffence/chara_change, feat_hand_set, ai_card_check, search/search_wld/greater/below/greater_set/wild | ai.rb, feat.rb 298-560, ai_event.rb | same. chara_feat_value keyed by index (equivalent). A second dist push panics (unreachable) |
| duel_ctrl.rs | listener registration, debug_code, every H:: handler arm (Start .. StuffedToys), add_foe_chara_listeners, jfirst, rec_args, first, cur_no | duel_controller.rb 15-1653 (set_duel_handler 175-423, handlers through 1570) | same. Reward handlers are known F3-F5 (10-duelctrl). UseFeat(true) follows the later Ruby definition at 1539 (log only). The CREATOR re-registration list and order match 1416-1433 |

Coverage: all functions in the 9 assigned files were read, and every Ruby def in the counterpart scope was mapped. No unmapped reachable def remains.

## (B) New findings

### NEW-1 (medium, CONFIRMED by code): on_buff panics on a negative current_chara_card_no index
- Rust: rule/chara.rs on_buff: `let (player, index, ...) = (a(0).truthy(), a(1).i() as usize, ...)`, then `self.charas[target][index]` / `self.pe(target, index, PASSIVE_CURSE_SIGN)`. Similar `self.charas[s][i]` usage is at feats.rs:166. Callers pass `fc.raw()` / `oc.raw()` (feats1.rs:14-20 buff_foe, feats.rs:470 on_buff_event).
- Ruby: chara_card.rb ~4107-4170, on_buff -> check_exclusive_state / state_adjust index `target.chara_cards[index]`. A negative Array index is valid in Ruby (it counts from the end).
- Trigger: a modified client sends cs_chara_change(-1). entrant.rs ~953-983 keeps the raw negative value, which is the N1/F2 fix. Later, any feat that applies a buff to the current chara through on_buff runs with index = -1 as usize = usize::MAX, and the index is out of bounds, so the code panics. The duel's event chain never finishes and the duel freezes. Ruby continues and buffs chara_cards[-1].
- This is a stale path that the negative-index fix missed: the idx() normalisation was not applied in on_buff and its helpers.

### Notes (not counted)
- cure_status: Rust returns early on an empty status vector and skips the HAS_PILOTS part. Ruby `[]` is truthy, so Ruby does not skip it. UNREACHABLE, because status is only empty after finalize.
- num.rs Display / to_i edge cases (>=1e16, Inf "inf" vs "Infinity", FloatDomainError vs saturation): unreachable in duel numbers.
- occur_quick_event (ACTION_EVENT_NO 10, 18 cards): both versions crash (Ruby NoMethodError, Rust panic "unknown duel event"). How each crash affects the connection differs; that is covered by the existing crash-handling findings.
- BuffOn audience data: Ruby builds it only `if @duel && @duel.avatar_names`, while Rust always builds it. avatar_names is always set during a duel, so this is not reachable.

## (C) Residual gaps and the round-11 question

### World::rand with n <= 0: UNREACHABLE with shipped data
I enumerated every caller across rule/*.rs (passives, deck, reward, feats, feats1-3, traps, duel) plus db/dialogue.rs and services/raid.rs.
- n < 0 is never passed. Bounds checked:
  - awcs `rand(11-stack)`: stack <= 8, because rand(3) < 3 always resets it, so n >= 3.
  - Every feat pow passed to rand is > 0 (SCOLOR 2-4, CASABLANCA 1-2, DIRECTIONAL_BEAM 4, CARP_QUAKE 2-4).
  - grace cocktail: cnt+1 >= 2.
  - reward select_genre: constant odds.
  - dialogue weights: min 1.
- n == 0 is reachable, in:
  - reppu with an empty ret
  - hell_fire hps
  - contamination_sorrow
  - reward get_search_card_id / select_genre
  - dialogue select_dialogue_id with an empty list
  - duel fillers: len >= 1 always, so not actually reached there

  In every case the result is used only as an index into an empty collection: Ruby gets nil, Rust uses get()/None or an emptiness guard. Rust's rand(0) consumes one float (2 MT words), just like Ruby's rand(0), so the RNG stream stays aligned. Behaviour is identical.

### Other gaps
- Hook `sort!` stability (Ruby's unstable quicksort vs Rust's stable sort) is environmental and already known.
