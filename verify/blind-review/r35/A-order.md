# Round 35 / A: iteration and sort order (Ruby 2.7.8 vs Rust 9566c25)

Scope: every Ruby site in app/server/src and app/server/script where Hash insertion order, Array order
(uniq, &, |, -, delete, delete_at during each), sort / sort_by tie order, min/max/min_by/max_by
choice, or class-variable collection order reaches a packet, a DB write, a random draw, a notice
string, a cache value or a loop with side effects. Rust side: every HashMap / HashSet / BTreeMap /
BTreeSet, every `sort*`, `max*`/`min*`, `dedup`, `position`/`rposition`/`rev().find`, every
serde_json object iteration, and every SQL `ORDER BY` in server-rs/crates (tests, probe, quest-sim
and the compare/legacy tools not read).

## 0. Language facts checked by running Ruby 2.7.8 (glibc 2.39, this host)

| Fact | Command result |
|---|---|
| `Array#sort {}` and `sort_by` keep ties in input order | stable for n = 10, 1 000 and 100 000 (5 distinct keys, desc and asc). Ruby 2.7 calls glibc `qsort_r`, which takes the merge-sort path. |
| `Hash#sort_by` keeps ties in insertion order | stable for n = 100 000 |
| `max_by` / `min_by` give the FIRST extreme | `[[1,:a],[3,:b],[3,:c]].max_by` → `[3,:b]`; `min_by` → first |
| `Array#max` with ties | `[3,1,3].each_with_index.max` → `[3,2]` (pairs compare by index); plain `max` + `index` gives the first index |
| Re-assigning an existing key keeps its position; delete then insert moves it to the end | `{a:1,b:2}; h[:a]=5` → keys `[:a,:b]`; after `delete(:a); h[:a]=1` → `[:b,:a]` |
| `uniq`, `&`, `\|` keep first-occurrence order | `[1,2,2,3,1].uniq` → `[1,2,3]`, `[3,1,2]&[2,3]` → `[3,2]`, `[1,2]\|[3,1]` → `[1,2,3]` |
| `Array#each` with `delete` of the current element skips the next one | `[1,2,3,4].each{ delete(2) if x==2 }` → `[1,3,4]`, and 3 is never visited |
| `Find.find` sorts each directory | find.rb:63 `fs.sort!` |

serde_json is built without `preserve_order`, so a JSON object read in Rust iterates in key order
(BTreeMap). I therefore checked every `as_object()` iteration and every JSON dumper that produces a
Hash.

## A. Every site and its verdict

"same" means I read both sides and the order (or the tie choice) that is observable is identical.

### A1. Class-variable lists and caches (packet order, loops with side effects)

| Ruby | Rust | Verdict |
|---|---|---|
| ulserver.rb:230 TERM `@@online_list.clone.each_value { logout }` and `@@online_list[id]=self` (re-assign keeps its position) | session.rs:35-109 `Registered.seq` (kept on re-assign, new max+1 after delete), `exit_order` sorts by seq | same |
| ulserver.rb:268 `@@check_connect_split_list.each`, `@@check_list` | session.rs:47-140 `Check.entries` Vec (duplicates kept) | same (Auth still uses a HashMap, known F11, logging only) |
| chat_controller.rb:21/29 `online_list.each_value`, :38/52/61 `channel_list[..].each_value` | chat.rs:66-71 `Vec<(i64,Peer)>`, `Vec<Vec<(Key,Member)>>`, `hash_set` keeps the position | same |
| watch_controller.rb:181/1285/1298 `@@audience_list` | watch.rs:980-997 `audience: Vec`, `set_audience` keeps the position, walk at :1464 | same |
| global_chat_controller.rb:35-180 `@@recipient_list.keys`, `@@sending_key_list`, `slice(idx,cnt)` + `concat(slice(0,cnt))` (duplicates possible), `index(last)+1` | global_chat.rs:300-450 | same (known M12 unaffected) |
| match_controller.rb:101/159 `@@radder_match_waiting_list` (re-register keeps position), :170 `list.sort{bp, check_val}`, :229 `tmp_list.each` with shared values, :259 `del_list.each delete` | matching.rs:1022-1033, 1371-1465 (Vec, stable `sort_by`, mixed nil bp raises) | same |
| match_controller.rb:268 `cpu_radder_matching_check` sort | not ported (RADDER_CPU_POP_ENABLE false) | dead |
| channel.rb:114 `room_list` = OrderHash (constants.rb:468-555: newest key first, `reject!` drops only the last matching key from `@keys`) | matching.rs:169-202 `OrderHash { keys, map }`, `reject_empty` | same |
| match.rb:112 `exit_room` each_value with `reject!` during the walk (skip semantics) | matching.rs:783-795 index loop over the live `keys` | same |
| match.rb:167 `room_list_info_str`, channel.rb:217 `player_exist?` (last match wins) | matching.rs:1620-1635 and the room lookup | same |
| multi_duel.rb:21 / ai.rb:20 `@@current_list.each { update }`, `destruct`/`finish_ai` delete (skips the next one) | ticks.rs:33-128 Vec in creation order; walk by index after the service re-syncs the list | same |
| avatar.rb:2670-2730 `@@playing_prf_hash` (built from `get_playing_prf`, re-read from cache, `reject!`), `add_prf_list` order | live_avatar_profound.rs:48, 320-340, 520-570 Vec of pairs | same |
| profound_inventory.rb:595 `@@prf_ranking_str_set.each { delete }` | profound.rs `RANKING_STR_SET` Vec | same (order irrelevant) |
| total_ranking.rb:149 `@total_ranking_str_set.each { delete }` | ranking.rs:58 BTreeSet filtered by prefix | same (deletes only) |
| raid_controller.rb:417/501, profound.rb:287/307 boss `buffs.each` | raid.rs:257-295, 534-575; profound.rs:645-713 | same (r-earlier) |
| event_card.rb:118 `@@filler_cards.size` | n/a (size only) | same |

### A2. Duel engine

| Ruby | Rust | Verdict |
|---|---|---|
| chara_card.rb:808-815 TARGET_TYPE_HP_MIN `hps.sort{a[1]<=>b[1]}[0][0]` per hit | feats.rs:543-550 (stable `sort_by`; sorting the same vector again is a no-op) | same |
| :12215-12222 Stone Care, :13955-13968 Easy Injection, :14005-14016 Blood Collecting, :14518-14526 Infallible Deed, :24533-24545 Damage Transfer (`shuffle!` of 2 equal then stable sort, `.shift`, remaining order for heal events) | feats2.rs:577-588, 1225-1270, 1429-1437; feats3.rs:3900-3915 | same |
| :12592-12606 Irongate of Fate (`hps_s.sort[0]` on an empty list raises) | feats2.rs:697-712 (`expect`) | same order; both raise |
| :19395-19412, :19495-19511 Balance Life / Lifetime Sound (`(b[1]<=>a[1]).nonzero? \|\| a[0]<=>b[0]`, then `hps.sort{b[1]<=>a[1]}[0][0]`) | feats3.rs:237-242 (`then(a.0.cmp(&b.0))` reproduces the Ruby tie key) | same |
| :937, :6098, :17742 `foe.cards.dup.sort_by{rand}`; :18523 `buff_list.sort_by{rand}` after `rand(2)` | feats1.rs:65-68 `sort_by_rand` (one float per element in order, stable sort); feats3.rs:1398-1412 (`rand(2)` first) | same |
| :13144 `battle_table.clone.sort_by{get_value_max}.pop` (last of the ties) | feats2.rs:932-937 (`sort_by_key` + `pop`) | same |
| :22404 `sort_by{get_value_max}.reverse_each` (last ties first) | feats3.rs:3150-3160 (`sort_by_key`, `iter().rev()`) | same |
| :23185 / :23257 `saca.sort_by{get_value_max(type)}[0]` (first of the ties), else `cards.shuffle[0]` | traps.rs:195-203 | same |
| :23706 Probe `sort_by{ swd*10 + spc > 1 ? spc*9 : 3 + arw }` (Ruby precedence) and `shift` | feats3.rs:3600-3620 | same |
| :24376 Gaze `sort_by{[u_value,b_value]}`, first two | feats3.rs:3852-3854 | same |
| deck.rb:86 `@deck_cards.sort_by{[u,b]}.first` | deck.rs:428 `min_by_key` (returns the first minimum) | same |
| deck.rb:63 `card_list.shuffle.last`; deck.rb:43 `@deck_cards.last` | deck.rs draw paths | same |
| deck.rb:99/106/117/165/176 `Array#delete(card)` (removes every equal element) | deck.rs (`position` + `remove`) | same: STAGE_DECK ids are unique per stage (common_constants.rb:798), so one element at most |
| event_deck.rb:83 `use_card(@deck_cards.shift)`; EventDeck#use_card (event_deck.rb:49) only appends | deck.rs:186-195 | same (I first suspected `Deck#use_card`'s delete, but EventDeck overrides it) |
| event_deck.rb:76 `@special_event_cards[ac_id] = ...` (re-assign keeps position), :115 each_value | deck.rs:179-182 Vec with in-place update | same |
| entrant.rb:1475-1482 `get_table_card_types` `uniq`; chara_card.rb:20530-20547 `@one_act_card_types & foe_card_types`, `[rand(size)]` | feats.rs:104-116; feats3.rs:2409-2433 (first-occurrence fold) | same |
| entrant.rb:1690 `ret.sort!` (event card ids) | feats3.rs:367 `ret.sort()` | same |
| entrant.rb:1820/1823 `value_list.max` | get_max_value_type | same |
| entrant.rb:1887 `@feat_battle_table_on_list.each_value { ret \|= v }` | OR is commutative | same |
| entrant.rb:1934 `card_replace` `dst.uniq!` (Sequel `eql?`) | entrant.rs:581-631 | same (known F5, fixed) |
| entrant.rb:117 `FIELD_STATUS.each_key` (count only) | fixed-size array | same |
| entrant.rb:899-940 `use_action_card`/`discard`/`discard_table` (`index` + `delete_at`) | entrant.rs:1148-1176 | same |
| chara_card.rb:621/627 `@feats_enable.each`/`@passives_enable.each` (set false) | order irrelevant | same |
| chara_card.rb:7339-7348 Hassen `buff_list.shuffle!`/`reverse!` | feats ports | same |
| chara_card.rb:9748, 13273, 13582, 21638 `get_enable_feats(...).keys & LIST` (size only) | size only | same |
| chara_card.rb:12181 `updated_state.sort.each` (buff events in state order) | feats2.rs:570 `upd.sort()` | same |
| chara_card.rb:16360 `now_on_feats.each` (sum of indexes) | sum | same |
| chara_card.rb:20893-20917 Renovate Atrandom `proc_list` (keys in `status_list` order) | feats3.rs:2539 ff. | same |
| chara_card.rb:21160-21178 `up_list.each` then `& under_nine`, `[rand(size)]` | feats3.rs:451-481 (insertion-ordered Vec) | same |
| chara_card.rb:21831-21897 `@override_feats.each`, `other_feats.each_key { @feats.delete }`, `@feats[fno]=fid` | override_feats.rs:27-48; chara.rs:115-148 (Hash insertion-order dedup) | same |
| chara_card.rb:25625-25700 `trap.each` / `trap.delete(kind)` | traps.rs | same |
| chara_card.rb:26071-26078 `get_feats_range`: `range.uniq!`, `sort!` | feats.rs:282-299 | same |
| chara_card.rb:26262 `now_on_feats.each`, :26312 `get_feat_inventories_index` (`@feats.each` until match) | feats.rs:234 `position` | same |
| chara_card.rb:26330-26372 `easing_condition_all_type` (`ac_cond_list` Hash, delete first of the priority type, `collect`) | feat.rs:365-410 | same |
| chara_card.rb:16427 `a.min` (min-value indexes) | feats3.rs:244-248 | same |
| feat.rb:298-475 `search_card` / `search_wld_card` / `greater_card` / `below_card` / `greater_card_set` / `wild_card` (`del` Hash keyed by card, a card counted twice by two signs, `cards.delete(k)`) | feat.rs:380-400 and the condition checker | same |
| ai.rb:170-183, 247-258, 329-335, 415-432 (`@hand_value`, `@hand_useless_value`, `@hand_move_value`, `@chara_feat_value` Hashes keyed by card objects; `delete_if` order decides the card order in `move_card_add_action` etc.) | ai.rs:28-127, 192-268, 413-448, 520-540, 585-595 (ordered Vecs, in-place update, push when absent) | same |
| ai.rb:285 `@chara_change_value.index(@chara_change_value.max)` | ai.rs:480-485 (`reduce` with `o > self` keeps the first maximum, `position` with numeric `==`) | same |
| reward.rb:403-430 `select_genre` (`GENRE_ODDS.dup`, `delete(g)`, cumulative walk in Hash order) | reward.rs:485-509; dumper writes `[[genre, odds], ...]` (dump_reward_constants.rb:26) | same |
| reward.rb:201 / :524 `@candidate_list.last` | reward.rs | same |
| event.rb:297 `start_event_handlers.uniq!`; hook `sort!` by priority | event.rs:492-519 (`sort_by_key`, stable) | same |
| context.rb:54-142 context stack `last`/`delete` | duel_ctrl / event chains | same (r12) |

### A3. Avatar, Lobby, items, achievements

| Ruby | Rust | Verdict |
|---|---|---|
| avatar.rb:265-268 `invited_item_set` Hash → notice `TG_AVATAR_ITEM_id_num` list | regist.rs:165-180 (Vec, find-or-push) | same |
| player.rb:530-541 `pre_nums` → invite notice | regist.rs:260-272 | same |
| avatar.rb:170 `parts & REGIST_PARTS == parts` (order and duplicates matter) | regist.rs:40-42, 204 `subset_unique` | same |
| avatar.rb:452-466 `exchange`: `ex[1].each` (requirement Hash order with overwrite), `nums[k].last.id` then `pop` | live_avatar_items.rs:1036-1150 (`down` Vec with in-place overwrite; per-card Vec in binder order) | same |
| avatar.rb:439-446 `exchangeable?` (`Hash.new([])`) | none | dead (no caller) |
| avatar.rb:2453-2471 `use_coin` (`nums[cid].last.id`, `pop`) | live_avatar_items.rs:191-215 | same |
| avatar.rb:889 `all_params_check(...).each { method(k).call(v) }` | avatar.rs:772-815 (plain setters; order irrelevant) | same |
| avatar.rb:1598 `other_avatar_ids.uniq!` | `other_duel_cnt_check` not ported (known M8) | known |
| avatar.rb:4074-4089 `CONDITIONS_DAILY_ACHIEVEMENT_IDS` | achievement.rs | same |
| avatar.rb:4097, 4122 `achievement_inventories.sort{achievement_id}` (ties keep association order), `records[-1]`, `each_with_index` last match for `next_idx`, `delete_ids` loop | achievement.rs:1550-1625 (`sort_by_key` over the `ORDER BY id` list, `rposition`, drain in order) | same |
| avatar.rb:4316 `now_exclusion_list.uniq!` | achievement.rs | same |
| avatar.rb:4479 `a_set.sort{to_i}.first.to_i` | achievement.rs:1518 `min` of `to_i` | same (ties have the same value) |
| avatar.rb:4662-4677 `get_apology_items`: `get_body` Hash keyed by `Time.new(y,m,d)` (later date string replaces the value, keeps the position) then `ret.sort` | achievement.rs:2925-2960 (BTreeMap keyed by the normalised date; `insert` replaces the value) | same |
| avatar.rb:4716-4730 `Hash[*args]` lookup (`arg_set[a.last]`: last duplicate wins) | live_avatar_money.rs:588 `rev().find` | same |
| avatar.rb:4953 lobby scenario `sort!{b.priority<=>a.priority}.first` (nil mixed with Integer raises) | scenario.rs:520-595 | same |
| avatar.rb:5052-5064 `get_event_quest_flag_inventory` (last match) | avatar.rs:870-878; live_avatar_quest.rs:648-676 (`rev().find`) | same |
| achievement.rb:95, 124 `CONDITION_SET.each` (`get_card_check_achievement_ids`, `get_card_level_record`) | achievement.rs:90-150, 2885 (`order` Vec; dumper sorts by id and the literal is ascending) | same |
| achievement.rb:68-80 `get_new_list` (`Achievement.all` order, cached for ever) | achievement.rs:845-872 (JSON array keeps the order; each row is a key map) | same |
| achievement.rb:1559-1562 `r_list & v`, `v.sort! == r.sort!` | achievement.rs:1775-1785 | same |
| achievement.rb chara_card_check counting | achievement.rs:2038-2066 (HashMap used only for lookups) | same |
| chara_card_deck.rb:70-84 `cards` sort by position (ties keep association order; nil position hits the `positon=` typo) | achievement.rs:1840-1850, 2255-2262 (`ORDER BY position, id`) | same |
| chara_card_deck.rb:171-222 slot sorts by `card_position` | live_avatar.rs:908-930 | same |
| chara_card_deck.rb:302 `position_list_card` | live_avatar.rs:1047, 1166; avatar.rs:403 | same |
| chara_card_deck.rb:408/449 `costs.max` | avatar.rs:898-975 | same |
| chara_card_requirement.rb:108 `down_req.each` | live_avatar_items.rs:1040-1110 | same |
| combine_case.rb:111-178 `ok`/`list` Hashes keyed by `limited` (first-occurrence order), `ret + r`, `choose_one` reverse walk, `get_update_param_hash` merge (position of the first key, points summed) | combine.rs:1113-1215 | same |
| chara_card_slot_inventory.rb:837-940 `combine_update` `result.each`, `normal_combine_id_check` `set_list.each`; :258, :702 `reverse.each_with_index`; :1085-1125 `use_sci_id_list.each` | combine.rs:154, 348, 438, 535-640 | same |
| combine_weapon_card_inventory.rb:102-135 `use_materials.each`, `sort` + `uniq!` | none | dead (class never referenced) |
| cpu_card_data.rb:182 `monster_treasure_inventories.sort{step}` | duel_load.rs:901, live.rs:265 `ORDER BY step, id` | same |
| quest_controller.rb:251 `split(",").last` | quest.rs:473-476 | same |
| lobby_controller.rb:444/454 script dispatch | lobby.rs | same |

### A4. Rankings, Raid, Data, scripts

| Ruby | Rust | Verdict |
|---|---|---|
| weekly_duel_ranking.rb:115-200 `avatars` Hash in match_log order, `to_a.sort{b[1]<=>a[1]}` (ties keep first-win order), arrows from the unordered id query | ranking_update.rs:97-240 (Vec find-or-push, stable `sort_by`, same SQL) | same |
| weekly_duel_ranking.rb:209-220 `point_avatars` | not called by any server or script | dead |
| total_duel_ranking.rb:86-97 `point_avatars` (nil points skipped) | ranking_update.rs:315-325 | same (only counts are used) |
| estimation_ranking.rb:180-200 `create_user_num` | ranking_update.rs:281-302 | same |
| total_event_ranking.rb:104-260 friend / achievement / item variants with `sort_by{-value}` | only the shipped PRF_ALL_DMG branch is ported (ranking_update.rs:386-410) | dead branches (flags false) |
| total_ranking.rb:33-160 `order(desc point).limit(1000)`, `.all.last`, arrows, `@total_ranking_str_set` | ranking.rs:100-200; live_avatar_items.rs:821 | same SQL, same walk |
| weekly_quest_ranking.rb:138/222, total_quest_ranking.rb:97, total_chara_vote_ranking.rb:89 sorts | only `get_ranking_str` paths are reachable; Rust reads the stored rows | not reached by update_ranking.rb |
| profound_inventory.rb:493-710 `get_score_filter` (`order desc score`), arrows, `last_ranking` sort (mixed nil raises), `get_treasure_rank` / `get_avatar_treasure_rank` (score groups in first-occurrence order), `get_finish_ranking_notice_str` | profound.rs:1440-1720 (`group_by_score`, same SQL) | same |
| profound_treasure_data.rb:45-75 `order(:prf_trs_type,:rank_min)`, `rank_bonus` Hash | profound.rs:285-305 (HashMap used for lookups only; the cache JSON object is only read back by key) | same |
| profound_inventory.rb:132-145 check / battle lists (unordered) | profound.rs:969-1110 (same unordered SQL) | same |
| profound_log.rb:104-160 `order(:id)`, GROUP BY + `order(desc sum_damage)` | profound.rs:1925-1950 | same |
| player.rb:420-450 friend list (`order(:id)`, `ava_cache` keeps the last avatar of a player) | social.rs:76-175 (`ORDER BY id DESC LIMIT 1`) | same |
| channel.rb:140-205 `all_order` then filter | social.rs:295-330 (`ORDER BY order, id` with the filter in SQL) | same (SQLite returns ties of the sort in scan order, so the extra `id` key changes nothing) |
| channel.rb:238/253 `order(:order)` | matching.rs:587 | same |
| dialogue_weight.rb:52-137 `order(:weight)`, `order(:chara_id).order_more(:other_chara_id)`, `weights.rindex` | dialogue.rs:60-240 | same |
| quest_log.rb:79 `order(desc created_at).limit` | live_avatar_quest.rs:484-495 | same |
| raid_data_controller.rb:79, :103 lists | raid_data.rs | same |
| script/backup_db.rb:68 `Find.find('./src/model')` order | scripts.rs:591-605, 823 (sorted by `<model>.rb`; I checked that all 77 entries of model_migrations.json equal the file stems) | same |
| script/import_csv_data.rb:52-140 `Find.find` order, `@file_list.invert` | scripts.rs:657-800 | same |
| script/ranking_event_reward.rb:22-40 `ITEM_SET_LIST.each` until `val > total` | scripts.rs:299-339 (array in literal order) | same |
| script/delete_rental_card.rb | stops at the missing `sql_create.rb` on both sides (scripts.rs:111-120) | same |
| script/bp_ranking_reward.rb:26/70, event_ranking_reward.rb:28-29 `.all.last.point` | scripts.rs:386-480 | same SQL |
| script/create_font_swf.rb:143-154 | client build tool | dead for the servers |

### A5. Rust containers whose order could leak (checked even without a Ruby counterpart above)

| Rust | Use | Verdict |
|---|---|---|
| services/auth.rs:36-38 `HashMap` online / check | check_connection walks `check.values()` | known F11 (log order only) |
| services/matching.rs:173, 284, 288 | `map` lookups (order kept in `keys`); `socks`/`conns` lookups and `any` | same |
| services/game.rs:164-187 sides / duels / logs / channels | gc and `sync_ticks` (ids sorted, then `ticks::Lists` keeps creation order) | same |
| services/chat.rs:71 `watch_room` | lookup by connection | same |
| services/watch.rs:979 `viewers` | lookup; walk order comes from `audience` Vec | same |
| session.rs:43, 51 | see A1 | same |
| db/profound.rs:155 `TreasureList.rank` HashMap | `get(&rank)` only | same |
| db/duel_load.rs:26, live_avatar_items.rs:43, 193, 1120, achievement.rs:91, 2039, scenario.rs:442/463, social.rs:341, rule/mod.rs:209-268, rule/deck.rs:134/253/265, rule/reward.rs:121, rule/chara.rs:99, rule/defs.rs:57-61, rule/duel.rs:110 | lookups, or order-free rewrites (event.rs:344-367 `rekey_obj`) | same |
| BTreeMap/BTreeSet: duel_load.rs:848, combine.rs:1135, ranking.rs:58, achievement.rs:2937, net.rs:563/629/826 | keyed caches; apology dates (see A3); timer deadlines and live connections ordered on purpose | same |
| serde_json objects: profound.rs:184 (read back by key), defs.rs:75-116 (rules by name), model_cache.rs:99 (row columns), trace.rs | no ordered output | same |
| `game.rs:457` `sort_unstable` + `dedup` | connection ids for `sync_after_raise` (each side refreshed once; no packet) | same |

## B. Findings

No new confirmed or likely difference in iteration or sort order. Every client-reachable site
listed in A either keeps the Ruby order with an insertion-ordered Vec, a sequence number or the same
SQL, or uses the order only for lookups, sums or deletions.

Two places I first suspected and then cleared by rereading:
- `EventDeck#replace_event_cards` (event_deck.rb:81-85): `use_card(@deck_cards.shift)` looked like
  it would lose the shifted card through `Deck#use_card`'s `@deck_cards.delete`, which returns nil.
  EventDeck overrides `use_card` (event_deck.rb:49-51) so that it only appends, which is what
  deck.rs:186-193 does.
- `feats3.rs:240` adds an index tie key to an hp sort. This is the Ruby comparator
  `(b[1] <=> a[1]).nonzero? || (a[0] <=> b[0])` (chara_card.rb:19409 and :19503), not an invented key.

Operator-data-only observations (not order-related, outside this theme, listed so the next round
can decide): avatar_part.rb:150-160 `part.power` nil raises in Ruby, while avatar.rs:786 uses
`unwrap_or(0)`; chara_card_deck.rb:404-415 `cc.deck_cost` nil raises in Ruby, while avatar.rs:905
uses `unwrap_or(0)`. Both columns need operator data with NULLs. Check r16/defaults.txt before
reporting them.

## C. Residual gaps and assumptions

1. **Sort stability depends on the C library.** Ruby 2.7's `sort` and `sort_by` are stable only
   because glibc `qsort_r` takes its merge-sort path. Every Rust port assumes a stable sort
   (`sort_by` / `sort_by_key`). This holds on glibc 2.39 up to 100 000 elements, the largest size
   I tested. A deployment on a libc whose `qsort_r` is unstable (musl, BSD, or a glibc build without
   the merge path) would change tie order in the rankings, `hps` selections, AI chara choice and
   card sorts.
2. **Association order.** Ruby associations (`one_to_many` with no `:order`) emit SQL with no
   ORDER BY, while Rust mostly adds `ORDER BY id`.
   - This is the same on SQLite because the `id` columns are INTEGER PRIMARY KEY (rowid) and every
     declared index is a single column (`:index=>true`). Lookups through either kind of index return
     rows in rowid order.
   - A composite index added later, or a backend other than SQLite, could make the two differ.
3. **Same-SQL ties.** Where both sides send the same `ORDER BY x` without a tie key (rankings by
   `point`, profound `score`, `sum_damage`), the tie order is whatever SQLite's sorter gives. It is
   the same on both sides only because the SQL text is the same. I did not prove it is stable across
   SQLite versions.
4. **Not re-derived.** I did not re-derive the dumpers' output, which earlier rounds verified
   byte-for-byte. I checked only that no dumper turns a Hash whose order matters into a JSON object:
   GENRE_ODDS is dumped as pairs, and CONDITION_SET is sorted but its literal is already ascending.

## Coverage stats

- Ruby sites enumerated: 112 (A1 16, A2 44, A3 30, A4 22).
- Reviewed against Rust: 112.
- Dead or unreached: 8 (`exchangeable?`, CombineWeaponCardInventory, cpu radder sort,
  weekly/total quest and vote ranking sorts, `point_avatars` of WeeklyDuelRanking, the total event
  variants other than PRF_ALL_DMG, create_font_swf).
- Rust order-bearing containers checked: 41.
- New findings: 0 high, 0 medium, 0 low.
