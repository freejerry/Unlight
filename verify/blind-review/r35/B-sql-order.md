# Round 35 B: SQL row order and query shape

Scope: every Sequel dataset read in app/server/src (models, controllers, protocol, the operator scripts that `unlight-admin` ports) and the Rust query that replaces it (server-rs/crates/unlight-server/src, tree at the `rb` checkout). I checked four things for each read:
1. Ordering: ORDER BY, or the order SQLite picks when there is none.
2. Filter semantics: nil, empty and nil-containing arrays, ranges, `exclude`, booleans, CAST and type affinity, LIKE.
3. LIMIT and OFFSET, including values that come from the client.
4. Aggregate results.

## How I checked

- **Ruby schema DB.** I loaded the whole Ruby app with Ruby 2.7.8 and Sequel 4.49 / sqlite3 1.3.13 from the scratchpad gemhome. `inline` was stubbed, memcached ran locally and `locale_constants.rb` was a copy of `locale_constants.rb_sb`. All 72 tables were created in `r35b/schema.db`.
  - The 58 `CREATE INDEX` statements it produces match byte for byte the index DDL in `server-rs/protocol/model_migrations.json`, which `db::ensure_models` runs. So both sides plan against the same indexes.
  - Every index is on a single column. There are no composite indexes.
  - `card_inventories.chara_card_deck_id`, `avatars.player_id` and `quest_logs.avatar_id` have no index, so reads by those columns are full scans in rowid order.
- **Association SQL and plans.** I generated the SQL of every `one_to_many` / `one_to_one` association reader from the live Sequel models and ran `EXPLAIN QUERY PLAN` on each (`r35b/assoc.txt`).
  - None of the 21 association readers has `:order`.
  - Each plan is either `SEARCH … USING INDEX <fk>_index (fk=?)` or `SCAN`. Both return rows in rowid (= `id`, an `INTEGER PRIMARY KEY AUTOINCREMENT`) order.
  - So Rust's `ORDER BY id` on these reads gives the same rows in the same order.
- **Sequel's generated SQL.** I ran Sequel directly for the semantics the brief lists:
  - `exclude(:s=>3)` → `(s != 3)`
  - `exclude([[:s,[3,4]]])` → `(s NOT IN (3, 4))`
  - `exclude([[:a,[]]])` → `(1 = 1)`, and `filter([[:a,[]]])` → `(1 = 0)`
  - `filter(:a=>[nil,1])` → `(a IN (NULL, 1))`, and `filter(:a=>nil)` → `IS NULL`
  - `1..5` → `>= AND <=`, and `1...5` → `>= AND <`
  - `filter(:a=>true)` → `(a = 1)`
  - `Sequel.like` → `LIKE '…' ESCAPE '\'`
  - `cast_string(:a) <= 100` → `CAST(a AS varchar(255)) <= 100`
  - `limit(10,-10)` raises `Sequel::Error` "Offsets must be greater than or equal to 0".
  - `limit(0)` and `limit(-1)` raise "Limits must be greater than or equal to 1".
  - `~{hash}` raises NoMethodError, because core_extensions are not loaded. Neither the app nor the Gemfile loads them.
- **SQLite behaviour.** I checked these with the sqlite3 CLI (3.45.1, the same library the Ruby sqlite3 gem links):
  - Friend-link OR filters plan on `friend_links_server_type_index` with both Ruby's `= 0` and Rust's `IS ?`.
  - A LIKE with an ESCAPE clause never uses the name index.
  - `ORDER BY x` and `ORDER BY x LIMIT n` both keep ties in rowid order. I tested this on 500 rows with many ties: `point DESC LIMIT 100` keeps the same tail rows as the full sort, and `rank_index LIMIT 1` returns the same row as `.all.first`.
  - So Rust's added `, id` tiebreakers (`ORDER BY \`order\`, id`, `ORDER BY step, id`) give the same result as Ruby's single-key ORDER BY on a rowid scan.

## (A) Sites and verdicts

"rowid" means that both sides return rows in id order, as shown by the plan check above.

| # | Ruby site | Rust site | Verdict |
|---|---|---|---|
| 1 | 21 association readers (avatar.chara_card_decks, part_inventories, avatar_quest_inventories, achievement_inventories, profound_inventories, scenario_inventories, avatar_notice/avatar_apology LIMIT 1, chara_card.feat/passive inventories, requirements, deck.card_inventories, slot inventories, cpu_card_data.monster_treasure_inventories, player.avatars, quest_map.quests, weapon_card.combine_cases) | `ORDER BY id` (or `ORDER BY id LIMIT 1`) at avatar.rs:322-375, 636; live_avatar.rs:379/708/882/894; duel_load.rs:217-346; combine.rs:188/1362; achievement.rs:1013/2175/2927; scenario.rs:525 | same (rowid) |
| 2 | `player.avatars[0]` / `current_avatar` | `… player_id = ? ORDER BY id LIMIT 1` (13 sites), profound.rs:766 and scripts.rs:146 with no ORDER BY | same (avatars.player_id is a full scan in rowid order) |
| 3 | avatar.rb:588/595/662 `ItemInventory.filter(avatar_id)[.and(state…)]` | live_avatar_items.rs:330, avatar.rs:991 `ORDER BY id` | same |
| 4 | avatar.rb:2305 `CharaCard.filter(name, level, rarity 1..5, cid).first` | achievement.rs:2341 `ORDER BY id LIMIT 1` | same (the name index, then rowid) |
| 5 | avatar.rb:428 `get_some_weapon_list` (IN on chara_card_deck_id, which is index-ordered) | achievement.rs:1877 JOIN `ORDER BY s.id` | order differs, but only the distinct count is used: same |
| 6 | avatar.rb:2558/2559 deck payment logs and deck items (IN lists) | live_avatar.rs:468/481 | same (sum and count; nil num raises on both sides) |
| 7 | avatar.rb:2569 `get_real_money_item` loop (with `return` inside) | live_avatar_money.rs:453 (no ORDER BY) | same (rowid) |
| 8 | avatar.rb:4918 `AvatarItem.filter(:cond => id.to_s).first.id` | lobby.rs:431 `cond = ? LIMIT 1` with a string bind | same |
| 9 | avatar.rb:4097/4122 `achievement_inventories.sort{achievement_id}` | achievement.rs:1556/1590 stable `sort_by_key` over `ORDER BY id` | same (assumes the stable glibc qsort noted in SUMMARY) |
| 10 | avatar.rb:4939-4953 `scenario_inventories`, `Scenario.get_scenarios` (`.all do`), `sort!` by priority | scenario.rs:525/562 | same (rowid, stable sort) |
| 11 | avatar.rb:4992 `ScenarioFlagInventory.filter.all.first`, :5038 `scenario_flag_inventories.first` | not ported | dead: `FlagCheck` / `FlagSet` raise first (lobby.rs:208-213) |
| 12 | avatar.rb:2680 `new_profound_check` raw SQL (`IN` + JOIN) | live_avatar_profound.rs:546 | same SQL; used only for membership; a nil id gives `IN (,x)` and an error on both sides |
| 13 | avatar.rb:2071/2089/4550 and player.rb:459-613 `FriendLink::get_link` (OR, `!= BLOCK`, server_type) | profound.rs:808, social.rs:414/551, live_avatar_profound.rs:255, global_chat.rs:420 (no ORDER BY) | same: same shape and plan. social.rs:551 `IS NOT ?` also lets NULL friend_type through, but the caller keeps only TYPE_FRIEND rows |
| 14 | player.rb:417 `get_link_offset` / `…black/request…_offset` `ORDER BY id LIMIT count OFFSET offset` (client u32 values) | social.rs:113 | same: Rust raises Sequel's "Limits must be >= 1" for count 0, and a nil count means no limit |
| 15 | player.rb:426-433 `Player/Avatar.filter([[:id / :player_id, list]])`, `ava_cache` (last avatar wins) | social.rs:132/137 `ORDER BY id DESC LIMIT 1` | same (an avatars scan ends on the highest id) |
| 16 | friend_link.rb:142/148/213/214 block checks, `check_already_exist?` (a→b, else b→a; `.first.friend_type` at raid_data_controller:177) | social.rs:379/525/534 | same |
| 17 | friend_link.rb:89/98/107 counts | social.rs:87/93/99 | same |
| 18 | player.rb:73 `logout_all` (`state = ST_LOGIN`), :287 `auth_off_all` (`state >= ST_AUTH`) | player.rs:393/406 (no ORDER BY, load first) | same |
| 19 | player.rb:78 `state_clear_all` (`~{}` raises), avatar_notice.rb:91 `get_massage_notice` (`~{}`) | not ported | dead (no callers) |
| 20 | player.rb:124 `get_cpu_player` (`role = CPU`, `rand(size)`) | duel_load.rs:461 `ORDER BY id` | same |
| 21 | player.rb:141 / authserver `Player[:name=>…]`, `Player.filter(:name=>u).all.first` | player.rs:168/207/305, social.rs:179 | same (unique index) |
| 22 | data_controller.rb:156 `cs_find_avatar` LIKE prefix | model.rs:77 (same literal and ESCAPE, `server_type IS ?`) | same (both SCAN; `'` doubled like Sequel) |
| 23 | quest_log.rb:79 `limit(20, page*20).order(desc created_at)` | live_avatar_quest.rs:486 | same: `page` is an unsigned `:int` (`unpack('N')`), so the offset is never negative; ties stay in rowid order on both sides (a quest_logs SCAN) |
| 24 | quest.rb:119/121/127 `get_map_in_reality` / `get_map_in_boss`, `q[rand(q.count)]` | live_avatar_quest.rs:450/1620 | same |
| 25 | quest_map.rb:144 `region` (nil → IS NULL) | quest.rs:1083/1100 | same |
| 26 | profound.rb:70 `get_playing_prf` | profound.rs:388 | same (no index; time literal format identical, `%.6f`) |
| 27 | profound.rb:127/136 `search_profound`, `q[rand]` | profound.rs:456 | same |
| 28 | profound.rb:147 `get_profound_for_hash` `.all.first` | profound.rs:379 `LIMIT 1` | same (the hash index, then rowid) |
| 29 | profound_inventory.rb:133/138/144 check, battle and for-id lists | profound.rs:1095/1105/1115 | same |
| 30 | profound_inventory.rb:127 `get_profound_avatar_num` (`NOT IN` with NULL, empty list → `(1 = 1)`) | profound.rs:1083 | same |
| 31 | profound_inventory.rb:498 `get_score_filter` `ORDER BY score DESC` | profound.rs:1496 | same (identical tie order) |
| 32 | profound_inventory.rb:83/90/96/102/108/115 data list, acquired, defeat, found, avatar list | not ported | dead (no callers) |
| 33 | profound_log.rb:77/111/133 `order(:id)` (`exclude(avatar_id)` is `!=`) | profound.rs:1832-1927 | same |
| 34 | profound_log.rb:93/96 `get_all_damage` (`select_append sum`, nil → 0) | profound.rs:1866/1871 | same |
| 35 | profound_log.rb:141 chara ranking `GROUP BY atk_charactor ORDER BY sum_damage DESC LIMIT rank_limit` | profound.rs:1943 | same SQL; see F1 for `rank_limit` <= 0 |
| 36 | profound_comment.rb:75 `limit(100)…order(:id)` | profound.rs:2028 | same |
| 37 | profound_data.rb:90 `ORDER BY ttl DESC LIMIT 1`; profound_treasure_data.rb:48 `ORDER BY prf_trs_type, rank_min` | profound.rs:224/287 | same |
| 38 | achievement.rb:1906 `get_rare_card_check` (`graph` + filters, count) | achievement.rs:1981 JOIN count | same |
| 39 | achievement.rb:2098 `raid_all_damage_check` (sum nil → progress kept) | achievement.rs:1902 (filters in code) | same |
| 40 | achievement_inventory.rb:118 `prev_ai .all.first` | achievement.rs:1231 `ORDER BY id LIMIT 1` | same |
| 41 | clear_code.rb:63/66 `count > max`, `.all.first` (kind nil → IS NULL) | achievement.rs:1287/1297 | same |
| 42 | shop.rb:70/108, rare_card_lot.rb:137/162, real_money_item.rb:97 `.all` | live_avatar_items.rs:90/881, live_avatar_money.rs:82 | same |
| 43 | chara_card_requirement.rb:74/97/104 `down_tree`, exchange (`limit(3).each`, `nums[k].pop`) | live_avatar_items.rs:1080/1098/1131 | same |
| 44 | chara_card_requirement.rb:56 `up_tree`, lobby `cs_request_growth_tree_info` | not ported | dead (not a lobbycommand.rb command) |
| 45 | chara_card_deck.rb:250/259 monster decks `.all.first` | duel_load.rs:579/717 | same |
| 46 | chara_card_deck.rb:55 `before_destroy` (`avatar.chara_card_decks[0]`) in script/delete_all_cpu_data.rb | scripts.rs:174 `LIMIT 1` without ORDER BY | same (the avatar_id index, then rowid) |
| 47 | dialogue_weight.rb:55-113 (`.first`, `ORDER BY weight`, `IN (p, c)` with nil, `ORDER BY chara_id, other_chara_id`, CAST text compare, `level` nil → IS NULL) | dialogue.rs:41-228 | same (a bound integer has no affinity, so the text comparison is the same as with Ruby's literal) |
| 48 | channel.rb:83 `all_order` + server_type check | social.rs:304 `ORDER BY \`order\`, id` | same (the stable sorter over a rowid scan) |
| 49 | channel.rb:238/253 next and before channel; matchserver.rb:69 `filter(host, port).all.first` | matching.rs:587/504 | same |
| 50 | match_controller.rb:526 `CpuRoomData level 1..99`, `rs.all[rand(rs.count)]` | matching.rs:1557 (an empty table draws `rand(0)`, a Float) | same |
| 51 | reward.rb:590/592 `get_search_card_id` (`all[rand(count)]`) | rule/live.rs:208 | same |
| 52 | quest_controller.rb:520 `ActionCard.dataset.count` | quest.rs:209 | same |
| 53 | total_ranking.rb:38/52/96/106/115/137 (`ORDER BY point DESC LIMIT 100`, `.all.last`, `min(point)\|\|0`, count) | ranking.rs:104/294/301, live_avatar_items.rs:793-821 | same |
| 54 | weekly_duel_ranking.rb:64/79/119 (`.all.first`, `CAST(id) <= 100`), weekly_quest_ranking.rb:64/79 (`id <= 100`) | ranking.rs:400/432 | same |
| 55 | weekly_duel_ranking.rb:127-224 `update_ranking` (MatchLog scan, hash order, stable sort, `ORDER BY id ASC`) | ranking_update.rs:98-240 | same |
| 56 | weekly_quest_ranking.rb:119/126-200 (the CAST id query and `update_ranking`) | not ported | dead (script/update_ranking.rb runs only the weekly *duel* update) |
| 57 | estimation_ranking.rb:111 (`ORDER BY rank_index` then `.all.first`), :212 `ORDER BY id ASC`; total_duel_ranking.rb:91 `point_avatars` | ranking.rs:315 `LIMIT 1`, ranking_update.rs:321/335 | same |
| 58 | total_event_ranking.rb:180/182 `start_up_prf_all_dmg` (IN list, `select_append sum`, nil → raise) | ranking_update.rs:392/402 | same |
| 59 | total_event_ranking.rb:109/149/157/166/213/245, total_chara_vote_ranking.rb:83-154 | not ported | flags off (TOTAL_EVENT_RANKING_TYPE_PRF_ALL_DMG only, CHARA_VOTE_EVENT false) |
| 60 | event_card.rb:122 filler cards | ranking.rs:253 (count, then `EventCard[1]` when there are none) | same (`get_random_filler_card` has no caller) |
| 61 | event_serial.rb:84, infection_collabo_serial.rb:95, invite_log.rb:81/98, comeback_log.rb:74 | live_avatar_money.rs:223/347, regist.rs:105, social.rs:181/204 | same |
| 62 | event_quest_flag_inventory.rb:52 | avatar.rs:870, live_avatar_quest.rs:651/670 | same (rowid) |
| 63 | `Model.order(:updated_at).last` (data versions, 20 models) | model.rs:22 `ORDER BY updated_at DESC LIMIT 1` | same (Sequel `.last` reverses the order) |
| 64 | script/extend_limit.rb, extend_parts_limit.rb, extend_sale_limit.rb, delete_all_cpu_data.rb, bp_ranking_reward.rb | scripts.rs:40-530 | same shapes (load all, then save each) |

No Ruby dataset read uses `.last` on an unordered dataset; every `.last` is on an Array or an ordered dataset. Every `.first` on an unordered dataset maps to a Rust `LIMIT 1` or `ORDER BY id LIMIT 1` on the same index path.

## (B) Findings

No client-reachable difference was found under this theme. One difference exists but only operator data can trigger it.

### F1 (low, operator data only, UNREACHABLE with the shipped data): rage-against ranking limit of 0 or less

- **Ruby.** `chara_card.rb:1017` → `profound_log.rb:141-146`:
  ```ruby
  ProfoundLog.filter(...).select_group(:atk_charactor)...order(Sequel.desc(:sum_damage)).limit(rank_limit).all
  ```
- **Rust.** `rule/passives.rs:343` → `services/raid.rs:482` → `db/profound.rs:1943`:
  ```rust
  "... GROUP BY atk_charactor ORDER BY sum_damage DESC LIMIT ?" .bind(rank_limit)
  ```
- **Behaviour.** `rank_limit` is `PassiveSkill.pow` of passive 6 (Rage).
  - With pow 0 or negative, Sequel raises `Sequel::Error` "Limits must be greater than or equal to 1" (I confirmed this with Sequel 4.49). The exception goes into the raid boss's passive check, and nothing is cached.
  - With pow 0, Rust runs `LIMIT 0` and gets an empty set, so Rage is switched off.
  - With a negative pow, Rust runs `LIMIT -1`, which means no limit, so every attacking character counts.
- **Shipped data.** ja/PassiveSkills.csv row 6 has pow 3, so the shipped data cannot trigger this.
- **Confidence.** CONFIRMED as a code difference; UNREACHABLE with the shipped data.

## (C) Residual gaps

- **SQLite version.** Ruby's sqlite3 gem links the system SQLite (3.45.1 here; the production version is unknown). Rust's libsqlite3-sys 0.30.1 bundles 3.46.0.
  - Unordered reads with identical SQL plan the same way on both versions tested.
  - If production ever ran `ANALYZE`, the friend-link OR queries could switch to a MULTI-INDEX OR plan, which returns relating-side rows first. That would affect both sides equally, except where Rust's SQL text differs from Ruby's (`IS ?` against `= n` on server_type). I found no `sqlite_stat1` and nothing that runs ANALYZE.
- **Ruby's Array#sort.** Equal keys keep their order only on glibc versions whose `qsort_r` is a merge sort. glibc 2.37 and later uses introsort, which is not stable. This is the same caveat as SUMMARY's; it affects rows 9, 10 and 55.
- **Cached associations.** In-memory association caches that Ruby mutates (append order after moves) are outside this SQL-shape sweep. Round 31 B covers them.
- **Dead or flag-off sites** were checked for reachability but not compared line by line: rows 11, 19, 32, 44, 56 and 59, plus Rust's unused `profound_battle_count` (live_avatar_money.rs:616). Unlike Ruby's `exclude`, that function's `(state IS NULL OR state NOT IN …)` counts NULL states, but nothing calls it.

## Coverage

- **Ruby dataset reads.** 152 `filter` / `where` / `exclude` call sites, 21 association readers, about 20 `order(:updated_at).last` sites, and the order, limit, count and aggregate sites from the grep. All of them are classified above in 64 grouped rows.
- **Rust SELECTs.** All 314 extracted SELECT literals in non-bin Rust were scanned. Every multi-row read without ORDER BY (about 40) was checked against its Ruby counterpart's plan.
- **Not found in Rust.** Six groups, all dead or flag-off: rows 11, 19, 32, 44, 56, 59.
- **Coverage.** 100% of the theme's sites were reviewed.
