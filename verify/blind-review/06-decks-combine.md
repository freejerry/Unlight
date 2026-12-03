# 06 – Decks, slot inventories, weapon combine, card masters (blind review)

Ruby scope: `app/server/src/model/{chara_card_slot_inventory, chara_card_deck, combine_case, weapon_card, combine_weapon_card_inventory, equip_card, event_card, action_card, feat_inventory, passive_skill_inventory, chara_card_requirement, chara_card_story, charactor, chara_record}.rb`.
Rust: `db/combine.rs`, `db/duel_load.rs`, `db/live_avatar.rs` (slot_check / update_slot_card_deck), `db/avatar.rs` (deck cost, SlotInv), `db/live_avatar_duel.rs` / `db/live_avatar_items.rs` (deck exp, exchange), `db/model.rs` (CharaCardStory), `rule/deck.rs`, `rule/mod.rs` (Master, fillers), `duel_ctrl.rs` (array2str*), `services/{data,lobby,game,watch}.rs`, `protocol/weapon_effects.json`.

The `weapon_effects.json` dumper is not in any directory I may read (`server-rs/tools/*.rb`, `gen_feat_table.py`, `unlight-protocol/build.rs`). It is probably under the blinded `tools/compare|legacy`. So I checked the JSON itself: I parsed `WeaponCard::WEAPON_EFFECTS` out of `weapon_card.rb` and compared it with the JSON one entry at a time. **All 253 entries are identical**, with the same keys and values and nothing missing or extra.

## Coverage table

Legend: same = no behaviour difference found; DIFF = see Findings #; dead = not reachable from the 13 servers or operator scripts.

### chara_card_slot_inventory.rb (83 defs + before_save hook)
| Ruby def | Rust | status |
|---|---|---|
| before_save (pack memos into param1/2/3) | combine.rs:418 `Slot::save` | DIFF #6 (writes all columns, always writes updated_at) |
| update_combine_param1/2/3 | combine.rs:418-445 | same (no masking of overflow in either) |
| create_cpu_card | duel_load.rs:481-498 | same |
| have_exp | combine.rs:376 | same (Rust errors on nil card / non-weapon card, as Ruby does) |
| update_exp | combine.rs:389 | same |
| param64_to_point / point_to_param64 / point_to_param32 / param32_to_point (C inline) | combine.rs:117,129,418 | same (nil `combine_param2/3` → Ruby TypeError, Rust 0: unreachable, column has a default) |
| refresh | (Slot rebuilt per request) | same |
| combined? | combine.rs:312 | same |
| combine_base_*/combine_add_* getters+setters (16, incl. duplicate combine_base_sap=) | combine.rs:269/283 `get`/`set` | same |
| param1_to_point | combine.rs:269 | same |
| restriction_add_param | combine.rs:316 | same |
| combine_cnt_a/b(+max) getters/setters, set_combine_cnt, combine_cnt, set_combine_cnt_max, combine_cnt_max, combine_cnt_str, combine_cnt_max_str | combine.rs:287-301, 698-699 | same (idx≥2 raises in both, message differs) |
| combine_base_max/add_max/pass_a/pass_b/passive_num_max get/set, set_combine_pass, combine_pass | combine.rs:269/283 | same |
| combine_passive_num | combine.rs:333 (`passive_set_idx`) | same |
| combine_passive_set_idx | combine.rs:333 | same |
| combine_passive_pass_set | combine.rs:344 | same |
| combine_passive_id | combine.rs:355 | same |
| combine_passive_cost | combine.rs:154 (folded into combine_cost_of) | same |
| use_combine_passive | combine.rs:625 | same |
| combine_cost | combine.rs:154 / 322 | same |
| deck_cost | avatar.rs:634 `slot_cost` | same |
| card | combine.rs:181 `slot_card` | DIFF #10 (equip/event restriction not loaded) |
| delete_from_deck | combine.rs:618 | DIFF #6 |
| get_passive_id(ai) | duel_load.rs:234-238 | same except split, see #9 |
| get_all_passive_id | combine.rs:364 | same (#9 split) |
| sword_ap … arrow_deffence_dice_bonus (8) | duel_load.rs:230-246 | same |
| combine_param1_upper / lower | avatar.rs:124-131 | same for server-written strings (Ruby `to_i` vs Rust `trim().parse()`; only differs on non-numeric strings) |
| limit_check / add_param_limit_check | combine.rs:463/473 | same |
| combine_update | combine.rs:478 | same (in Ruby an out-of-range passive v leaves `pass` set in memory before raising; the object is never saved, so this is unobservable) |
| over_check | combine.rs:534 | same logic; RNG differs, #12 |
| normal_combine_id_check | combine.rs:564 | same |
| change_restriction_act | combine.rs:607 | DIFF #6 (always saves) |
| write_log | not ported (logs only) | low: log only; it also memoises getters (no effect on the stored value) |
| self.combine_check | not found | dead (no caller anywhere) |

### chara_card_deck.rb (33 defs + before_destroy)
| Ruby def | Rust | status |
|---|---|---|
| before_destroy | live_avatar.rs:648 `destroy_deck` | same |
| cards(r) | duel_load.rs:177 `deck_card_ids`, live_avatar.rs:844 | DIFF #8 (missing chara cards not filtered in `deck_card_ids`) |
| get_slot_card_inventory | combine.rs:1166-1188 | DIFF #2 (association cache not emulated) |
| refresh_inventory | n/a (fresh reads) | same |
| cards_invalid?, invaid_slot_card_check, deck_max_check, cost_max_check, current_level, event_cards_size, event_cards_color_size (only from slot_check, value never matters) | – | dead / folded |
| slot_inventories_id_list | live_avatar.rs:897,918 | same |
| complete_destroy | duel_load.rs:388 | same |
| cards_id | game.rs:263, duel_load.rs:341 | DIFF #8 |
| mask_cards_id | game.rs:251, watch.rs:1386 | DIFF #8 |
| event_cards | duel_load.rs:216-221 | DIFF #1 (negative deck_position) |
| event_cards_id / weapon_cards_id / equip_cards_id | duel_load.rs:367 `deck_slot_ids` | same (handles negative index) |
| weapon_cards | duel_load.rs:222-262 | DIFF #1 |
| equip_cards | live_avatar.rs:921 (always raises) | same |
| get_cpu_deck | duel_load.rs:286 | DIFF #4 (minor), #11 |
| initialize_CPU_deck | duel_load.rs:397 | DIFF #7 (edge) |
| check_CPU_deck | duel_load.rs:439-448 | same |
| move_all_slot_inventory | not found | dead (no caller) |
| position_list_card | live_avatar.rs:771 (sort_by_key) | same (position is NOT NULL) |
| chara_card_check | live_avatar.rs:714 | same |
| slot_check | live_avatar.rs:844 | same, apart from nil-position edge #13 |
| current_cost | avatar.rs:611 | same (nil `deck_cost` edge only) |
| current_chara_cost | avatar.rs:654 / 288 | same |
| deck_reset | avatar.rs (deck_clean_up) | same (out of my core scope; not re-verified in depth) |
| set_deck_exp / check_deck_level_up | live_avatar_duel.rs:86, live_avatar_items.rs:533 | same (create_deck: Ruby raises past table end, Rust stops; unreachable, needs exp ≥ 999999999) |
| check_use_combine_passive | combine.rs:1248 | same |

### combine_case.rb (23 defs)
| Ruby def | Rust | status |
|---|---|---|
| case_version / refresh_case_version / version | not ported | dead (no caller) |
| self.combine | combine.rs:1007 | same |
| get_update_param_hash | combine.rs:1059-1069 | same |
| choose_one | combine.rs:987 | same (RNG #12) |
| check? | combine.rs:843 | same |
| condition (eval + memcache) | combine.rs:820 | DIFF #5 (cache), edge parsing #14 |
| get_range_judge_proc / get_condition_base_proc / get_condition_add_proc | combine.rs:797/843 | same (Range in `:add` handled; empty Range edge #14) |
| get_result_combined_param | combine.rs:881 | edge #14 (negative mod_type, bad args) |
| get_mod_args | combine.rs:867 | DIFF #14 (empty segments) + #5 (process cache) |
| add_point … change_weapon (10 mod funcs) | combine.rs:900-946 | same; `rand(0)` / negative max edge #14 |

### weapon_card.rb (25 defs)
| Ruby def | Rust | status |
|---|---|---|
| data_version / refresh_data_version / version | not ported | dead (no caller in the servers) |
| param_to_point (C) / get_data_csv_str | not ported | dead (no caller) |
| check_using_chara / restriction_charas | live_avatar.rs:884-889 | DIFF #9 (split) |
| get_passive_id | duel_load.rs:270 | DIFF #9 |
| sword_ap … arrow_deffence_dice_bonus (8), WEAPON_EFFECTS | duel_load.rs:187-259 + JSON | same (JSON identical; a missing weapon_no gives nil and TypeError in Ruby, a panic caught by net.rs in Rust; both abort duel creation) |
| combine_sword_ap/dp, combine_arrow_ap/dp | – | dead (only CombineWeaponCardInventory) |
| material_add_param_list / material_idx_add_param / material_add_sap..adp | – | dead (only combine_check) |

### combine_weapon_card_inventory.rb (16 defs): all dead
The class is referenced nowhere outside its own file. Rust has no port, which is fine.

### equip_card.rb (5), event_card.rb (8)
| Ruby def | Rust | status |
|---|---|---|
| EquipCard data_version/refresh/version | – | dead |
| EquipCard check_using_chara / restriction_charas | live_avatar.rs:921 | same (slot_check raises on any existing equip card before this matters) |
| EventCard data_version/refresh/version, check_using_chara, restriction_charas, check_using_color | – | dead (no caller) |
| EventCard.get_random_filler_card | duel.rs:130-150 (`w.rand`) | same order; Ruby uses Kernel#rand, Rust the duel RNG (cross-cutting RNG question, not specific here) |
| EventCard.initialize_event_card | rule/mod.rs:242 `fillers` | same (EventCard[1] missing: Ruby `[nil]` then a later NoMethodError, Rust panic; both fail) |

### action_card.rb (64 defs)
| Ruby def | Rust | status |
|---|---|---|
| create_table/create_table!, data_version, refresh_data_version, version, cards2str, ac2str, type2str | – | dead (debug/admin) |
| move_point, battle_point, swd/def/arw/spc_point, get_type_value | rule/deck.rs:68-86 | same |
| get_exist_value?, get_exist_wld_card_value?, check_exist_wld_card_value? | rule/feat.rs (search_check_*) | not re-verified in depth (feat engine, other reviewer); no difference seen |
| get_value_max, current_type, get_types, up, up? | rule/deck.rs:57-104 | same |
| rewrite_u_value / rewrite_b_value / refresh_values | rule/deck.rs:316, 438 | same (Ruby reloads from DB, Rust from Master loaded at start; differs only if master rows change while the server runs) |
| array2str / array2str_dir (Ruby bug: pushes booleans) / array2int_dir | duel_ctrl.rs:153-170 | same (bug reproduced) |
| deck_with_context | rule/deck.rs:213 | same |
| get_joker_card | rule/deck.rs:304 | same |
| event_deck_with_context / event_cards_to_action_cards / get_from_event_card / check_event_card_max | rule/deck.rs:231 | same (shared `c_num` across both players reproduced). A missing ActionCard is nil and skipped in Ruby but a panic in Rust: edge (data) |
| init_card / init_event_card / regist_action_card_event | rule/deck.rs:194 `new_card` | same; event_no 10 (`occur_quick_event`, card 41 "スピード") is undefined in Ruby (NoMethodError) and an "unknown duel event" panic in Rust: both fail |
| throw, method_missing, finalize_event, joker? | rule/deck.rs | same |
| ActionCardEvent: initialize, finalize_event, dealed, throwed, droped, occur_* (9), chance, curse, heal, damage, cure, chalice, poison, update_card_value | rule/deck.rs:445-560 | same |

### feat_inventory.rb (3), passive_skill_inventory.rb (3)
data_version / refresh / version are dead. The rows are read by duel_load.rs:148-156 (ORDER BY id; Ruby association order is unspecified, effectively rowid), so same.

### chara_card_requirement.rb (6)
| Ruby def | Rust | status |
|---|---|---|
| up_tree / down_tree | – | dead (only `cs_request_growth_tree_info`, which is not in the Ruby protocol, and CharaCard#get_data_csv_str) |
| exchange | live_avatar_items.rs:901 | same (nil rarity/require_num edge only) |
| data_version (calls undefined `refresh_data_version`) / refresh_data_versions / version | – | dead |

### chara_card_story.rb (5)
| Ruby def | Rust | status |
|---|---|---|
| data_version / refresh_data_version | model.rs:20 | DIFF #15 (memcache not emulated; low) |
| version | model.rs:12 | same |
| get_data_str / get_data_csv_str | – | dead |

### charactor.rb (3), chara_record.rb (0 defs, hooks)
| Ruby def | Rust | status |
|---|---|---|
| initialize_charactor_param / attribute | duel_load.rs:76 + rule/chara.rs:623, feats3.rs:1857, feats.rs:128 | same for the shipped data (NULL attribute edge, see #16) |
| get_data_csv_str | – | dead |
| CharaRecord (hooks only) | – | dead (only listed in backup_db.rb) |

## Findings

**#1 [medium] A negative `deck_position` on a slot card works in Ruby (Ruby index -1 means the 3rd character) but is dropped in the Rust duel loader.** CONFIRMED, needs a crafted client.
- Ruby chara_card_deck.rb:172, 190 (`ret[a.deck_position] << … if … a.deck_position&&ret[a.deck_position]`). `ret[-1]` is `ret[2]`.
- Rust duel_load.rs:211-214: `if !(0..3).contains(&dp) { continue; }`
- The way in: Ruby `update_slot_card_deck(inv, idx, kind, -1, cp)` calls `slot_check`, where `cards[-1]` exists and `w_cards[-1]` is `ret[2]`, so the -1 is saved. Rust's `slot_check` also accepts it (live_avatar.rs:870 `ruby_index`).
- In a 3v3 duel, Ruby gives that weapon or event card to character 3. Rust ignores it, so the weapon bonus/passive and the event cards are missing.
- Rust is inconsistent with itself: `deck_slot_ids` (duel_load.rs:378) maps `dp+3`.

**#2 [medium] `CharaCardDeck#get_slot_card_inventory` reads the binder's cached `chara_card_slot_inventories` association; Rust reads the DB fresh.** LIKELY.
- Ruby chara_card_deck.rb:97-107 is called from avatar.rb:489 via `binder` = `chara_card_decks[0]`. Neither `cs_request_combine` nor `combine` calls `refresh`.
- Rust combine.rs:1166-1188 runs `SELECT … WHERE chara_card_deck_id = ? ORDER BY id` every time. `LiveAvatar` caches the deck list (`decks`) but not the slot inventories.
- Scenario A: in one lobby session, combine with material inventory X. X is moved to deck 0, but the stale X object stays in the binder association. The client then sends the same X again.
  - Ruby finds the stale X and applies the material again (the base gets the bonus or exp again). `delete_from_deck` then writes `before_deck_id=0`.
  - Rust: X is no longer in the binder, so it returns `[false,0,0]`.
- Scenario B: a material that reaches the binder from another process (quest/raid reward) while the lobby avatar's binder association is already loaded. Ruby: "not found" until something refreshes the avatar. Rust: succeeds.
- Shop purchases are not affected: `buy_slot_card` calls `refresh` first.

**#3 [low] Test/QA hooks in product code change combine RNG and duel output when environment variables are set.**
- combine.rs:1071-1150 (`UNLIGHT_WEAPON_SYNTHESIS_PLAYER`, `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER`, `…_START_EXP`) can replace the RNG with `RubyRandom::new(3)` or fixed rolls. It can also bail with "Unsupported original dedicated-weapon fixture EXP" or "The expected original dedicated-weapon draw did not occur", which fails a real player's combine.
- rule/deck.rs:334 `UNLIGHT_DEBUG_DECK` prints to stderr.
- Ruby has none of this. There is no difference unless the variables are set.

**#4 [low] Picking the CPU player.**
- Ruby player.rb:121-135 `Player.get_cpu_player` takes `ai[rand(ai.size)]` among all ROLE_CPU players, caches it in memcache, and consumes one Kernel#rand draw.
- Rust duel_load.rs:275-281 always takes the lowest player id.
- This only differs with more than one CPU player.
- The scope's callers (`get_cpu_deck`, `initialize_CPU_deck`) are affected. LIKELY.

**#5 [low/operator] CombineCase caches are never invalidated in Ruby; Rust reads the DB on every combine.**
- Ruby combine_case.rb:213-222 keeps the parsed requirement in memcache key `combine_case:cond:#{id}` with no TTL, but `after_save` deletes the wrong key `weapon_card:cond:#{id}` (line 81).
- `@@combine_param[id]` (mod_args, line 284) and `@@condition_*_proc` live for the whole process.
- Editing `combine_cases` therefore has no effect in Ruby until memcached is flushed or the server restarts; in Rust it applies immediately (combine.rs:1199, 820, 867). CONFIRMED.

**#6 [low] `Slot::save` writes every column and always bumps `updated_at`; Ruby `save_changes` writes only changed columns, and only if something changed.**
- Rust combine.rs:418-460: UPDATE of `chara_card_deck_id, card_id, combine_param1_str, combine_param2, combine_param3, level, exp, before_deck_id, updated_at`.
- Ruby: chara_card_slot_inventory.rb:683, 958, 952 (`save_changes`) and avatar.rb:531.
- Scenario: a crafted request sends the base id again as a material ("B,B").
  - Ruby saves the combined result on the base, then the material copy's `delete_from_deck` saves only `before_deck_id` and `chara_card_deck_id`. The new params stay.
  - Rust's material `Slot` (loaded before combining) writes its stale `combine_param*`, `level`, `exp` and `card_id` over the base's new values.
- Also: `change_restriction_act` and `use_combine_passive` update `updated_at` even when nothing changed. CONFIRMED (crafted case).

**#7 [low] `initialize_CPU_deck` with a NULL `cpu_card_datas.chara_card_id`: the order of the failure differs.**
- Ruby chara_card_deck.rb:270-274 creates the `Monster: id` deck row first; then `CardInventory.create_cpu_card` raises on `nil.split`.
- Rust duel_load.rs:434 (`let cc = s(&cc)?`) raises before deleting old decks or inserting a new one.
- Ruby also deletes the existing decks first. A NULL `weapon_card_id` etc. is only touched later in both.
- Data-only (the CSV import gives ""). UNREACHABLE with the shipped data.

**#8 [low] `deck_card_ids` (used for `cards_id`, `mask_cards_id` and `duel_deck_cards_id_str` in the game and watch servers) does not drop card inventories whose CharaCard is missing.**
- Ruby chara_card_deck.rb:85-93: `ret << c if c`.
- Rust duel_load.rs:177-185 returns raw `chara_card_id`s, and NULL would fail to decode. Used at game.rs:263-268 and watch.rs:1386.
- Scenario: a deck holds an inventory whose chara card was deleted, or has `chara_card_id` NULL. Ruby leaves it out of the determine-session strings; Rust includes the id (or errors on NULL).
- `load_deck` itself filters the card through `chara_card()`, so the duel is unaffected.

**#9 [low] Splitting `|` strings: Ruby `String#split("|")` keeps empty interior fields (`"1||2"` gives `[1,0,2]`); Rust drops every empty piece.**
- Rust: duel_load.rs:270-272 (weapon `passive_id`), combine.rs:366 (`all_passive_id`), live_avatar.rs:887 (`restriction` in `slot_check`).
- Ruby: weapon_card.rb:155-176.
- Effect: a passive id 0 is added in Ruby only; a restriction like "1||3" makes Ruby's list contain 0.
- No shipped WeaponCard row has such strings (checked ja CSV). UNREACHABLE with shipped data.

**#10 [low] `card` for equip/event slots: Rust's `SlotCard` keeps only `card_cost`, so `restriction` is "" for EquipCard/EventCard.**
- Ruby chara_card_slot_inventory.rb:736-747 returns the real model, whose `restriction` exists.
- Reached only when a crafted combine uses an event or equip inventory as the *base* (Ruby performs no kind check).
- If that card's `restriction` is not empty, Ruby skips `normal_combine_id_check` and Rust rewrites `card_id` to 9003 etc. Both later fail or produce garbage. LIKELY, crafted only.

**#11 [low] `get_cpu_deck` uses `@@CPU_DECK[ccd_id]` (the deck object cached at this server's start) when its cached `card_inventories` is non-empty.**
- Ruby chara_card_deck.rb:247-249; Rust duel_load.rs:309 always queries the DB.
- This differs only if another server's `initialize_CPU_deck` recreated the decks after CpuCardData changed: Ruby can keep using a deck id that no longer exists. Operator-only.

**#12 [low] RNG source for combine.**
- Ruby uses process-global Kernel#rand for `choose_one`, `add_point_rnd`, `shift_point_rnd` and `over_check`.
- Rust uses `rand::thread_rng` (combine.rs:547, 983) with no fixture.
- Both are unseeded, so this is unobservable unless someone aligns RNG streams.

**#13 [low] `slot_check` with a deck holding exactly one card inventory whose `position` is nil.**
- Ruby's `cards` only calls the `positon=` typo when the sort compares two elements, so a single card does not raise.
- Rust live_avatar.rs:851-853 raises whenever any position is None.
- UNREACHABLE: `card_inventories.position` is `NOT NULL DEFAULT 0` (card_inventory.rb:24).

**#14 [low, data-only] CombineCase parsing edge cases.**
- (a) `get_mod_args`: Ruby keeps empty interior fields as `0`; Rust drops them (combine.rs:872), which shifts arguments.
- (b) `mod_type < 0`: Ruby is a no-op (`if self.mod_type > 0`); Rust bails "undefined mod type" (combine.rs:946).
- (c) `add_point_rnd` with `max <= 0`: Ruby `rand(0)` gives a Float and `rand(-n)` uses `|n|`; Rust bails (combine.rs:920).
- (d) Wrong argument types or counts: Ruby builds odd hashes or raises ArgumentError; Rust bails, or ignores extra args.
- (e) Requirements that are valid Ruby but outside the mini-grammar (Ruby 1.9 `key:` syntax, an Integer element in `:add`, an empty Range in `:add`) differ.
- (f) `limited`/`priority` NULL: Ruby uses a nil key or raises; Rust uses 0.
- All 788 shipped CombineCases (ja CSV) use simple forms (`{:base=>[a..b]}`, `{:add=>[[id]]}`, `:sym|n|m`). UNREACHABLE with shipped data.

**#15 [low] `CharaCardStory.data_version` (Data server login).**
- Ruby caches "CharaCardStoryVersion" in memcache with no TTL; it is refreshed only by Sequel `after_save`.
- Rust model.rs:20 computes it from the DB on every login.
- This differs only after an out-of-band DB edit (e.g. a CSV import that bypasses Sequel hooks). The same applies to `Dialogue.data_version`, which is outside my scope.

**#16 [low] `Charactor.attribute` with a NULL `chara_attribute` or a missing charactor.**
- Ruby charactor.rb:41-50 gives nil, and `.include?` raises NoMethodError (chara_card.rb:3420, 19602, 25980).
- Rust rule/chara.rs:623 and feats3.rs:1857 use `is_some_and(...)`, which is false without an error; duel_load.rs:82 turns NULL into "".
- UNREACHABLE with the shipped data: the CSV has "" (MySQL LOAD keeps ""), and every charactor used exists.

Checked and found to be the same (not findings): mask layout and bit packing; sign/magnitude decoding; `COMB_*` constants (`COMB_PASSIVE_RELEASE_LEVEL_RULE` really is `[2,29]` in Ruby); `SC_LEVEL_EXP_TABLE`; the combine flow order (choose_one before mod results, hash-merge semantics, `limited`/`priority` grouping, `i==0` handling); filtering out the current weapon id for restricted bases; success when an EXP item is among the materials; the order of the `update_exp`/`save`/`change_restriction_act`/`delete_from_deck`/event steps; the 20 event fields plus the vanish argument; `use_combine_passive` iterating `combine_passive_num` (not `num_max`) and moving passive B up; `check_use_combine_passive` using `combine_passive_id(0)`; `slot_check` ordering (an exact-max reset also clears RESTRICT_CHARA); the colour check never failing (`slot_color_num` compares chars with an Integer); equip `slot_check` always raising; deck cost correction (rem capped at 2, empty costs); `current_chara_cost` positions; `set_deck_exp` truncation (Sequel typecast); the CPU deck equality check and creation order; `get_allocation_id` parsing of the shipped "1~55:x,…,76~:z" forms; ActionCard event deck mapping (shared `c_num`); `check_event_card_max`; the joker; `array2str_dir` returning booleans; the `curse`/`heal`/`damage` (71, 2171 immune) events; `exchange` requirement logic and Hash order.

## Coverage stats
- Defs in scope: 277 (slot_inv 83, deck 33, combine_case 23, weapon_card 25, combine_weapon_card_inventory 16, equip 5, event 8, action_card 64, feat_inv 3, psv_inv 3, requirement 6, story 5, charactor 3, chara_record 0), plus model hooks (before_save/after_save/before_destroy/before_create).
- Reviewed: 277 (100%).
- Ported and compared: about 190. Dead or unreachable, so not needed in Rust: about 85 (all of CombineWeaponCardInventory, combine_check plus material_* in WeaponCard, data_version/version/CSV helpers, up_tree/down_tree, move_all_slot_inventory, deck_max_check, cards_invalid?, invaid_slot_card_check, current_level, debug string helpers, CharaRecord).
- Missing in Rust while reachable: none, except `write_log`, which only logs.
- Not re-verified in depth: the `get_exist_*` feat helpers, which belong to the feat engine reviewer.
