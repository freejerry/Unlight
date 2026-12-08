# Round 10 / B: whole-file re-read of avatar.rs, player.rs, live_avatar.rs, live_avatar_items.rs, live_avatar_quest.rs, combine.rs

Branch rb (= rust-backend c0c9197). Ruby is app/server/src/model/*.rb. Every file below was re-read from top to bottom against Ruby, apart from the `#[cfg(test)]` modules, which the blindness rules exclude.
Known findings from earlier rounds (r9/*.md, SUMMARY.md, 03/04/06 and r2..r4 combine reports) are not repeated unless their status changed. None changed in this scope.

## (A) Coverage

| Rust file | Functions read (Rust) | Ruby counterpart | Result |
|---|---|---|---|
| db/avatar.rs (data/login side) | deck_clean_up_all, slot_check, quest_all_out, quest_clear_log, parts work_end/detach, all_equiped_parts_check, next_recovery_time, event_flag, deck_cost / deck_chara_cost, info_set (all 40+ fields), quest/slot list builders | avatar.rb get_avatar_info_set (3840-3930), *_list_str builders (700-1060), chara_card_deck.rb deck_cost, avatar_part/part_inventory work_end | same except R10B-1, R10B-4, R10B-5 |
| db/player.rs | regist, reregist, get_prf_owner_player, auth_on / auth_off / auth_off_all, logout_all, login (comeback / random-sale branches are dead: COMEBACK_EVENT and RANDOM_SALE_FLAG are false), logout / count_total_time, update_played_tutorial, validate | player.rb | same. login_bonus_set is in services/lobby.rs:319, friend functions are in social.rs, invite_succeed is in regist.rs:120, confirmed_friend_num is in achievement.rs; these are out of scope. Not ported: get_cpu_player, lock, state_clear_all, update_invited/comebacked_users (unreachable from the 13 servers). FriendLink::cache_delete in logout has no Rust equivalent because Rust has no FriendLink cache, so this is not observable. |
| db/live_avatar.rs | refresh / sync / save / push_vals, decks, update_current_deck_index, update_deck_name, delete_deck / destroy_deck, decks_num, get_all_deck_num_include_payment_log, energy functions, update_check, reset_free_duel_count, is_sale_time / get_sale_limit_rest_time / set_sale_limit, favorite chara, notices (type_message, clear_body, clear_notice, profound notice), slot_cards, update_chara_card_deck, update_slot_card_deck, slot_check | avatar.rb | same except R10B-2 (log) and C-3 |
| db/live_avatar_items.rs | sale_list, buy_article, coins / use_coin / pay, buy (gem evaluation order), buy_item_nil, buy_part, use_ticket, use_copy_tickets, copy_card, inventory_use, use_item_with and every item_effect case, create_deck, update_total_ranking, draw_one_lot / draw_lot, exchange_requirements, exchange | avatar.rb, item_inventory.rb, avatar_item.rb, shop.rb, rare_card_lot.rb, chara_card_requirement.rb | same except R10B-7 (NULL edge). Known open items are unchanged: the decks_num refresh (03-F16), the UNLIGHT_HALLS test hook, and the buy_item_nil log (B5). |
| db/live_avatar_quest.rs (through ~1733, tests excluded) | quest model, get_realty, get_quest_id, quest logs, qpush / qpush_raising, energy_use, quest_progress and capacities, quest_map_clear, update_quest_clear_num, deck_at, resend_quest_inventory, get_quest, insert_pending_quest_inv, check_find_quest, update_quest_state, quest_start, next_land, land_clear, allocated_treasure, check_road_exist, check_end_position, clear_quest_deck, is_daily_record_clear, quest_delete, present_bonus, quest_all_clear, create_clear_log, set_quest_point, send_quest, get_ex_quest, get_boss_quest, quest_item_effect | avatar.rb (quest section 1400-2600, 4200-4300), quest.rb, quest_map.rb, quest_land.rb, avatar_quest_inventory.rb, quest_clear_log.rb, treasure_data.rb, event_quest_flag_inventory.rb | same except R10B-8, R10B-9, and C-1 / C-2 |
| db/combine.rs (all 1466 lines) | masks / FIELDS order, param64_to_point / param32_to_point / param1_value, combine_cost_of, Slot load / card / restriction / card_passive_id, write_log, get / set memo, cnt / pass / cnt_field, exp / level / combined, restriction_add_param, combine_cost (dead: no caller), passive_set_idx, passive_pass_set, passive_id, all_passive_id, have_exp, update_exp, save (before_save packing and changed-column write), limit / add_limit, combine_update, over_check, normal_combine_id_check, set_card_id, change_restriction_act, delete_from_deck, use_combine_passive, first_passive_id, weapon_data, Lit parser, judge, Case::condition / procs / check / mod_args / result, set_key, CombineRandom, kernel_rand, choose_one, COND_PROCS, combine_cases (CombineCase.combine + get_update_param_hash), combine_fixture_random / combine_fixture_done, LiveAvatar::combine, combine_weapon_passive_cnt_update | chara_card_slot_inventory.rb (before_save 135-155, update_combine_param1/2/3, inline C helpers, getters/setters 343-620, have_exp, update_exp, combine_passive_*, use_combine_passive, combine_cost, card, delete_from_deck, get_all_passive_id, limit_check, combine_update, over_check, normal_combine_id_check, change_restriction_act, write_log), combine_case.rb (whole file), avatar.rb combine (481-580) | same except R10B-3 (logs) and R10B-6 (data-only). Known items are unchanged: test hooks (03 F14 / 06 #3), the `@@combine_param` memo (r2 #5), `rand(0)` / negative max (06 #14), and the double-setter F3 (unobservable). |

### combine.rs points re-verified in this round (no difference)
- The before_save field order (FIELDS) matches Ruby 138-154, as do the 32-bit and 64-bit packing (`NUM2INT` sign extension, uint32 truncation) and the `-v+128` sign encoding.
- `||=` memoisation: 0 is truthy, so a memo holds after the first read. Setters mark `modified!` only on change (Rust `set`), and the Ruby `puts` in set_combine_cnt / set_combine_pass calls the getter first. Rust pre-reads only `pass`. The only effect is whether `modified!` fires when the value is equal; combine always also changes exp, so the UPDATE happens either way.
- Sequel `save_changes`: columns are written only if changed, plus updated_at. Rust compares row with orig and keeps the sticky `card_id` change flag. Same.
- `combine_passive_set_idx` / `combine_cnt(i)` for i >= 2: Ruby raises with `send(nil)`, and Rust `cnt_field` bails. Same.
- `combine_cost`: the Ruby passive-cost loop also raises for psv_num_max > 2. Slot::combine_cost lacks that raise, but it has no caller. The only live path is combine_cost_of (avatar.rs:914), which does raise.
- choose_one: cumulative list, min 100, `rand(prob)`, reversed scan with strict `>`. In list.each, `c` is block-local, so the i==0 branch adds nothing extra. Same.
- `check?`: in Ruby `r` is block-local in each iteration; an empty add list keeps ret true. Same.
- get_update_param_hash: the merge sums only MOD_POINT_LIST keys; `:set => true` is a value of 1 in Rust and is never compared (`k != :set` short-circuits before `v > 0`). Same.
- condition / proc reset ordering (a cache miss clears both procs, and the add proc is rebuilt after the base proc): same.

## (B) New findings

### R10B-1 (low, CONFIRMED): get_avatar_info_set INFO log line missing
- Ruby avatar.rb:3872: `SERVER_LOG.info("<UID:#{self.player_id}>DataServer: [#{__method__}] #{self.part_inventory_max} #{Unlight::AP_INV_MAX}")`
- Rust avatar.rs:969 `info_set` emits no log.
- Trigger: every data-server login (avatar info request). The only effect is a missing log line.

### R10B-2 (low, CONFIRMED): set_sale_limit INFO log line missing
- Ruby avatar.rb:4880: `SERVER_LOG.info("<UID:#{ self.id}>#{$SERVER_NAME}: [set_sale_limit] type:#{type} limit_at:#{self.sale_limit_at}")`
- Rust live_avatar.rs:640-649 saves and pushes StartSale without logging.
- Trigger: any rookie or other sale start. Log only.

### R10B-3 (low, CONFIRMED; extends the known 06 "write_log not ported"): other combine / slot-inventory log lines missing or reformatted
- chara_card_slot_inventory.rb:695: `SERVER_LOG.info("CCSI [use_combine_passive] after cntA:… cntB:… vani_id:…")`. Rust combine.rs:690-722 does not log.
- chara_card_slot_inventory.rb:750: `SERVER_LOG.info("CharaCardSlotInventory: [delete_from_deck] deck_id:… inv_id:…")`. Rust combine.rs:683-687 does not log.
- avatar.rb:546: `SERVER_LOG.info("…Avatar: [combine] aft_weapon_restriction#{base_sci.card.restriction}")`. Rust performs only the card read (combine.rs:1418 comment); there is no log.
- avatar.rb:518 `[combine_result] base_inv:#{base_id} base_card_id:… use_invs:#{inv_id_list} use_card_ids:… result:#{result}`. Rust combine.rs:1388-1389 differs in several ways:
  - `use_invs` is dropped;
  - `base_card_id` is formatted with `{:?}` (`Some(9005)`);
  - use_card_ids is a Vec debug, not a Ruby Array#to_s;
  - result is a Vec of tuples (`[("base_sap", 1)]`), not a Ruby Hash inspect (`{:base_sap=>1}`).
- Trigger: every weapon combine and every duel that consumes a combine passive. Log only.

### R10B-4 (low, LIKELY, data-only; a stale duplicate port): quest_ba_name for an existing avatar whose name is NULL
- Ruby avatar.rb:772-783 (quest_ba_name_list_str): `elsif defined?(Avatar[p.before_avatar_id].name)` is true for an existing avatar, so `ret << nil`, and `join(",")` gives an empty element.
- Rust avatar.rs:1024-1032: `r.and_then(|r| r.0 .0)`, then `name.unwrap_or_else(|| QUEST_PRESENT_AVATAR_NAME_NIL)`, which gives "n".
- Rust has a second port of the same check for the quest-server resend path, live_avatar_quest.rs:753-763. That port separates "row exists, name NULL" (`Some(None)`) from "no row", so the two Rust copies disagree with each other.
- Trigger: a present-quest inventory whose before_avatar_id points at an avatar row whose `name` is NULL. Ruby sends "" for that element of the login info string; Rust sends "n". This needs corrupt data.

### R10B-5 (low, LIKELY, data-only): slot_combine_data with NULL level / exp / combine_param2 / combine_param3
- Ruby avatar.rb:1035-1048: `set << c.level … set << c.combine_param3; set.join("|")`. A nil value becomes an empty string.
- Rust avatar.rs:1089-1098: `s.level.unwrap_or(0)`, `s.combine_param2.unwrap_or(0)` and so on print "0".
- Trigger: a combined slot (exp > 0) with a NULL in one of those columns. The info string is "|5|…" in Ruby and "0|5|…" in Rust. NULL exp cannot reach this, because combined? would be false for it (or would raise).

### R10B-6 (low, UNREACHABLE with sane data; admin-tool data only): CombineCase mod_type / mod_args edge values
- Ruby combine_case.rb:281-283: `ret = self.method(MOD_LIST[self.mod_type]).call(*self.get_mod_args) if self.mod_type > 0`.
  - A negative mod_type gives `{}`.
  - A nil mod_type raises (`nil > 0`).
  - get_mod_args on a nil mod_args raises (`nil.split`).
- Rust combine.rs:1040-1062: `match n(self.mod_type) { 0 => {}, … m => bail!("undefined mod type") }` and `mod_args.unwrap_or_default()`.
  - A negative mod_type makes Rust fail the whole combine, where Ruby applies nothing.
  - A NULL mod_type means no mod in Rust, where Ruby raises.
  - A NULL mod_args means no args in Rust, where Ruby raises.
- Trigger: only a combine_cases row edited to those values. Classified UNREACHABLE for normal data.

### R10B-7 (low, LIKELY, data-only): exchange_requirements with a NULL chara_card kind
- Ruby (chara_card_requirement / avatar exchange): `cc2.kind == CC_KIND_CHARA` with a nil kind is false.
- Rust live_avatar_items.rs:1028 (exchange_requirements): the kind is read through `n()`, so NULL becomes 0 == CC_KIND_CHARA, which is true.
- Trigger: a requirement card whose chara_cards.kind is NULL. Rust takes the chara-card branch where Ruby does not. Corrupt data only.

### R10B-8 (low, LIKELY, data-only): check_end_position with a NULL quest_land_id
- Ruby (avatar.rb check_end_position, via quest_map / quest_land lookups) compares the raw column, so `nil != 0` is true and the position counts as a real land and an end position.
- Rust live_avatar_quest.rs:1101 reads the column through `n()`, so NULL becomes 0 and the position is treated as empty.
- Trigger: quest land data with a NULL quest_land_id next to next == 0. Data only.

### R10B-9 (low, UNREACHABLE): check_road_exist out-of-range handling
- Ruby quest.rb:220-237 raises only on the `dept_raw+1 == dest_raw` branch when `nexts[dept]` is out of range; otherwise it returns false.
- Rust live_avatar_quest.rs:344-357 bails whenever `nexts[dept]` is out of range.
- With a NULL `next` column, Ruby raises where Rust returns false.
- Unreachable in practice, because `@current_no` is always within 0..14 and `next` columns are populated.

## (C) Residual gaps / notes (not counted)
- C-1: set_quest_point does not fire `update_quest_point_event` (avatar.rb:1547). No controller listens, and the following events reset the chain, so this is not observable.
- C-2: Ruby is_daily_record_clear (avatar.rb:4226) mutates `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS` with `concat` on every call. Only the Quest and Game processes call it; all_week_record_check runs in Lobby. The constant grows in Ruby memory only, so there is no behaviour difference.
- C-3: When there is no event listener (`@event` nil), Rust set_sale_limit still runs `get_sale_limit_rest_time(true)` (a refresh), where Ruby skips it. The row was saved just before, so I found no observable state difference.
- Other NULL-column data-only edges, recorded but not raised as findings:
  - quest_dameged with nil hp;
  - send_quest where the target avatar's player row is missing (Ruby raises on `a.player.last_ip`, Rust does not);
  - NULL quest_inventory_max;
  - NULL event-flag quest_flag;
  - NULL choose_one `pow`, NULL `priority` and NULL `limited` (Ruby raises, Rust treats them as 0);
  - `combine_param1_str` that is not a number or is larger than 2^64 (Ruby NUM2ULL RangeError, Rust wraps or reads it as 0);
  - Lit `:base=>{hash}` requirement shapes.
- Ruby `puts` debug output in chara_card_slot_inventory.rb goes to stdout, not SERVER_LOG, so it is not counted.
- Ruby 2.7 FrozenError cases: none met in this scope.
- Read but not re-read line by line this round: the `#[cfg(test)]` sections (excluded by the rules) and live_avatar_quest.rs past ~1733 (tests only).

## Coverage stats
- 6 Rust files re-read in full (non-test code). About 260 Rust functions were mapped to their Ruby counterparts.
- About 25 Ruby defs have no Rust port, all dead or out of scope: player.rb get_cpu_player, lock, state_clear_all, update_invited/comebacked_users, plus slot-inventory create_cpu_card (ported in decks), combine_cnt_str, and the sword/arrow helpers ported in duel code.
- In-scope coverage is 100% of reachable defs.
- New findings: 9, all low: 3 log, 4 data-only NULL edges, 2 unreachable.
