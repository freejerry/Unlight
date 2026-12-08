# Round 11, reviewer C: full re-read of the db/ and rule/ files

Branch `rb` (rust-backend c0c9197). Ruby is in app/server. I re-read every assigned file in full, from top to bottom, against Ruby. I read no tests, fixtures, compare or legacy tools, READMEs, *.md files or git log. I ignored parity claims in comments.

## (A) Coverage

### db/mod.rs
| Rust fn | Ruby counterpart | status |
|---|---|---|
| connect / transaction_begin / transaction_end | Sequel connect, `DB.transaction` | same |
| ensure_models (model_migrations.json) | each model's class body: `create_table` unless `table_exists?`, plus class-body side effects | DIFF (F5) |
| RawText decode / raw() bind | ASCII-8BIT socket strings, UTF-8 DB strings | same for the socket path; see F2 and F3 for DB-sourced strings |
| avatar_name_check / avatar_validate | Avatar `validates_uniqueness_of :name`, name checks in regist | same |
| sql_literal_check | Sequel literalisation of string params (regex gsub raises on invalid UTF-8 for UTF-8-tagged strings) | same for socket strings; inferred (Sequel gem not installed) |

### db/social.rs
| Rust fn | Ruby | status |
|---|---|---|
| friend_list (~l.120-140) | FriendLink.get_link / Player#friend list | DIFF (F2a): `players.name` read as `Option<String>` (l.129-130) |
| invite / comeback | Player#invite_friend, comeback logs | same (logs too) |
| other_avatar_info / channel_list_info / TtlCache | Avatar info, Channel list cache | same |
| create_friend_link / confirm_friend_link / delete_friend_link / create_block_link / is_friend | friend_link.rb | same |

### db/live_avatar_money.rs
| Rust fn | Ruby | status |
|---|---|---|
| real_money_sale_list / real_money_item / real_money_item_to_item | RealMoneyItem model | same, except F6 (NULL rm_item_type) |
| EventSerial::check / display_name / ruby_hex | event_serial.rb | same |
| check_infection_serial (l.302) | infection_collabo_serial.rb:180 | DIFF (F1) |
| infection_serial_check / infection_collabo_presents | InfectionCollaboSerial.check / presents | same |
| real_money_deck_set_all_cards, get_real_money_item, give_real_money_items | Avatar#get_real_money_item (transaction) | same, except F6 (NULL num / NULL item name) |
| get_num_of_retries / clamps_appear / clamps_click / get_notice_selectable_item / profound_battle_count | avatar.rb counterparts | same |

### db/live_avatar_parts.rs
| Rust fn | Ruby | status |
|---|---|---|
| PartInv, Inv::equip/unequip/vanish/work_end/save_changes | PartInventory, AvatarPart attach/detach | same |
| set_stat (l.236) | avatar_part.rb:177 shorten_recovery_time, :220 shorten_quest_find_time, increase/multiply_* | DIFF (F4) |
| part_effect | AvatarPart PART_EFFECTS dispatch | DIFF (F6: NULL parts_type) |
| check_time_over_part / equip_part / own_part / part_drop / attach_registered_part | avatar.rb part methods | same (the double-detach quirk is kept) |

### db/regist.rs
| Rust fn | Ruby | status |
|---|---|---|
| split_ints / subset_unique / insert_deck / insert_equipped_part | Avatar.regist helpers | same |
| invite (l.88) / invited (l.101) / invite_succeed (l.120) | Player#invite_friend, `pl.invited?`, invite_succeed | DIFF (F2b) |
| regist / rookie_present | Avatar.regist, rookie presents | same. Some log lines are not emitted (log-only, below) |

### db/ranking_update.rs
| Rust fn | Ruby | status |
|---|---|---|
| create_arrow / WeeklyRow::save / update_weekly_duel_ranking | WeeklyDuelRanking.update_ranking | DIFF (F3) |
| reset_table / create_step / create_user_num / update_estimation_total_duel | EstimationRanking | same, except NULL edges (F6) |
| start_up_total_event / update_ranking | TotalDuelRanking, TotalEventRanking | same |

### db/ranking.rs
load, order_ranking, create_arrow, arrow_set, order_ranking_id, all_cache_delete, last_ranking, get_ranking, ranking_str, initialize, estimation, rank_of, weekly_order_ranking, ruby_range, weekly ranking_str. Compared with the *_ranking.rb models: same, except NULL edges.

### db/match_log.rs
create_room, lookup, get_cache, delete_cache, save, warn_same_ip, start_match, set_finish, abort_match. Compared with match_log.rb: same, except NULL and missing-row edges (F6). The NULL current_deck edge was already known from r10.

### db/card_cache.rs
weapon_restriction_charas, weapon_check_using_chara, string_restriction_charas, string_check_using_chara, chara_slot_color_num, weapon_passive_id. Compared with the CharaCard and WeaponCard caches: same.

### rule/reward.rs vs rule/reward.rb
reward_new, set_reward, reward_func (every phase and event), challenge, cancel, candidate_cards, select_genre, get_candidate, get_own_card_id, get_own_rare_card_id, get_random_card_id, get_search_card_id. Same. The only edges left are NULL rarity or level and a missing Charactor 9, and they need corrupt data.

### rule/rng.rs
MT19937 genrand, float (genrand_res53), limited, below, shuffle, sample, kernel and duel rng. Same as Ruby 2.7 (checked against local Ruby 2.7.8):
- rand(0) is a float and consumes 2 words;
- `sample` of length < 2 consumes nothing;
- shuffle uses limited(i-1).

### rule/feats3.rs (4351 lines, all read)
**Helpers** (l.53-505), with their Ruby counterparts:
- recheck_battle_point, cur_weapon_bonus_at, effective_weapon_status
- turn_list / set_turn_list: `@x["#{turn}"]` hashes
- grave_card_count / draw_grave_cards: deck.rb
- cool_down_feat4, bless_bump
- weasel_list / set_weasel_list / weasel_keep_table
- feat_big_bragg_pow, same_number_both_sides (entrant get_same_number_both_sides_table_count), same_card, others_by_hp_desc, min_value_indexes, battle_card_rotate_silence, burning_tail
- convert_to_arrow, fox_zone_deal_arrow (deal_arrow), get_battle_table_range, finish_kirigakure_effect
- phantomas (finish_phantomas_feat)

All same.

**325 match arms in feats_3** (344 distinct event names, because some arms cover several). Each was compared with its `def` in model/chara_card.rb (lines ~15800-25570), from black_arts through anger_back. Order checked:
- rand, shuffle, sort_by{rand} and sample calls (stampede, grace_cocktail, karmic_dor, kengi, hassen, one_act, constraint, renovate_atrandom, blue_ruin, third_step, rampage, scratch_fire, carp_quake, carp_lightning, arrest, cigarette, all_in_one, damage_transfer);
- set_state rand(100) consumption, and whether on_buff_event is unconditional or `if buffed`.

Integer arithmetic checked:
- Num division and modulo floor (balance_life, phantom_barrett, avengers, franken_tackle, schneepart);
- the i64 divisions all have non-negative operands (lichtzwang, weave_world, liberating_sword, wunderkammer, invert, harf_dead, foab, mole, moving_one_r).

Packet and event order and the guards were checked as well. All same.

**Status changes in feats3 since the earlier rounds:**
- the old feats3:1848 `cards_max -= 1` (finish_goes_to_dark) now calls `set_cards_max` (l.1844) and emits cards_max_update_event. Fixed.
- healing_schock (l.3456) does the same.
- crows_claw uses `get_feat_nos` (l.3024). Still fixed.

**Data check:** no Feats.csv row (ja) has a negative `pow`. Every pow that feats3 passes to `rand` (carp_quake 2-4, directional_beam 4) or divides by (schneepart 2-3, weave_world 3-4) is > 0.

**Coverage:** 12 files. Every fn and every match arm was read: about 390 Ruby defs mapped, 0 not found, 0 dead.

## (B) New findings

### F1 (low, LIKELY): the infection-collabo serial checksum counts chars where Ruby counts bytes
- Ruby infection_collabo_serial.rb:180-191
  ```ruby
  s.gsub!("-",""); ret = s.length == 13
  num = ret ? s[ES_SHUFFLE_NUM[0]].hex + s[ES_SHUFFLE_NUM[1]].hex : 0
  ```
  `s` is the ASCII-8BIT string from the socket, so `length` and `[]` count bytes.
- Rust live_avatar_money.rs:302-304
  ```rust
  let mut s: Vec<char> = serial.replace('-', "").chars().collect();
  let mut ret = s.len() == 13;
  ```
  rawstr maps each invalid byte to one char, but valid multibyte UTF-8 stays one char.
- **Trigger:** a client sends a serial with valid multibyte UTF-8 characters (for example 'Ａ' or other full-width characters).
  - Rust counts 13 chars, and `ruby_hex` of non-hex chars behaves like Ruby's `hex` (it stops at the first non-hex char).
  - Ruby sees 15 or more bytes and rejects the serial at once.
  - A crafted serial whose checksum works out over chars can therefore pass in Rust and grant the collabo presents, where Ruby rejects it.
- Needs a deliberately crafted input. LIKELY.

### F2 (low, LIKELY): player names that are not valid UTF-8, read from the DB as `String`
- **(a) social.rs:129-130**
  - Code: `sqlx::query_as::<_, (Option<String>, Option<i64>)>("SELECT name, state FROM players WHERE id = ?")`.
  - In Rust, the sqlx decode error aborts the whole friend-list request, so the client gets no list.
  - Ruby sends the raw bytes.
- **(b) regist.rs:88/101**, invite and invited.
  - In Ruby, `Player[:name=>uid]` in invite_friend builds the query with a regex gsub over a UTF-8-tagged string read from the DB. That raises ArgumentError on invalid UTF-8, so the request fails before regist.
  - `pl.invited?` in regist raises after `avatar.save`: the avatar exists, but no success packet is sent and no rookie present is given.
  - Rust binds the name and continues, so the client gets success plus the rookie present.
- Trigger: a players.name holding invalid UTF-8 bytes (the auth server stores the bytes it receives).
- The same plain-`String` read is in live_avatar_items.rs:954 and combine.rs:1214. Those are outside my scope and listed under (C).

### F3 (low, LIKELY): the weekly ranking writes the RawText-decoded name instead of the original bytes
- Rust ranking_update.rs:148-167
  - `avatar_name` decodes through `RawText` and returns `r.0 .0`, the String with U+10FF00+byte placeholders.
  - `w.name = name; w.save(...)` and the INSERT then bind that String.
- Ruby WeeklyDuelRanking.update_ranking: `w.name = Avatar[id].name; w.save`.
  - Sequel quotes the UTF-8-tagged invalid string with a regex gsub, which raises ArgumentError. That aborts the ranking script for this server_type.
- **Trigger:** an avatar whose name is not valid UTF-8 reaches the top 100.
  - Rust stores a re-encoded name, so the DB holds different bytes from avatars.name and the client later shows garbage.
  - Ruby aborts the update; the table keeps the old rows and the arrows go stale.

### F4 (low, CONFIRMED): set_stat skips the UPDATE when the clamped value is unchanged
- Ruby avatar_part.rb:180-183
  ```ruby
  @avatar.recovery_interval += num*60
  @avatar.recovery_interval = Unlight::AVATAR_RECOVERY_SEC if ... > MAX
  @avatar.recovery_interval = 60 if ... < 60
  @avatar.save_changes
  ```
  - The `+=` marks the column changed, so `save_changes` writes it even when the clamp restores the original value.
  - With the timestamps plugin it also bumps `avatars.updated_at`. The same applies to shorten_quest_find_time.
- Rust live_avatar_parts.rs:244: `if *slot != Some(v) { *slot = Some(v); self.save(...) }`.
- **Trigger:** equip a recovery-shortening part while recovery_interval is already 60, or unequip one while it is at the maximum.
  - Ruby issues the UPDATE and changes updated_at; Rust writes nothing.
  - The only visible effect is updated_at, which the bulk queries keyed on updated_at would see.

### F5 (low, CONFIRMED but hardly observable): estimation_rankings is not seeded at model load
- In Ruby, estimation_ranking.rb's class body runs `reset_table` when it creates the table, so every server process seeds the rows at boot.
- Rust ensure_models (mod.rs:146) creates only the table. The rows appear the first time `update_ranking` runs.
- **Trigger:** a fresh DB with no estimation_rankings table, where a server starts and a client asks for the estimated rank before the ranking script has run.
  - Rust: get_ranking reads no rows and falls back. Ruby: 300 zero rows.
  - The packet result is the same in both cases (rank 0/unknown), so the difference shows only in the DB.

### F6 (low, edge: NULL columns in data or the DB)
Each needs a NULL in a column that the seed data never leaves NULL:
- **real_money_items.rm_item_type NULL:** Rust's `n()` = 0 = RMI_TYPE_ITEM gives items. Ruby matches no `when`, gives nothing, and the name is "".
- **real_money_items.num NULL:** Rust loops 0 times. Ruby `nil.times` raises NoMethodError.
- **avatar_items.name NULL with num > 1:** Rust shows "×5". Ruby `nil + "×5"` raises.
- **avatar_parts.parts_type NULL:** Rust's `n()` = 0 = APT_B_BODY, so the part is treated as a body part. In Ruby `nil == 0` is false.
- **match_logs.warn NULL:** Ruby `nil | 1` gives `true`, and the following typecast raises. Rust writes 1.
- **MatchLog refresh on a deleted row:** Ruby raises; Rust keeps the stale values.
- **estimation_rankings NULL rank_index / NULL point in `before`:** Ruby raises; Rust treats them as 0.

### Log-only (not counted)
regist.rs does not emit these Ruby log lines:
- `"<UID:?>"` vs `self.id` in the regist log;
- the set_one_day_sale_start_check log;
- the AuthServer final log line.

### Ruby 2.7 FrozenError cases
None in scope.

## (C) Residual gaps
1. live_avatar_items.rs:954 and combine.rs:1214 read `players.name` as plain `String`. This is the same failure as F2a, outside my file list; the owner of those files should confirm.
2. `World::rand` (rule/mod.rs:362, not my file) casts a negative `n` to u64, while Ruby `rand(-n)` = `rand(n)`. No feats3 call can pass a negative value with the current Feats.csv (no negative pow). Callers in other rule files, such as passives and AI with computed differences, are not checked.
3. The Sequel quoting behaviour behind F2 and F3 is inferred: the Sequel gem is not installed. A Ruby regex gsub on an invalid-UTF-8, UTF-8-tagged String raising ArgumentError was verified with local Ruby.
4. Several feats3 ports (collection, probe, gaze, damage_transfer, lifetime_sound, sort_by{rand}) rely on Ruby `sort`/`sort_by` being stable on ties.
   - Ruby 2.7 uses glibc `qsort_r`. That is merge sort (stable) on older glibc, and stable in local tests on glibc 2.39.
   - If production ran a libc whose qsort is not stable, tie order could differ. This is environmental, not a code difference.
