# Round 27, flow C: achievement judgment, traced per achievement kind (rb 77d3a90)

Scope: the shipped `data/csv/*/Achievements.csv` (sb: 1,205 rows; the other locales are subsets with the same ids and conds), CONDITION_SET (achievement.rb:294-1503) and its dump `server-rs/protocol/achievement_conditions.json`, `achievement_inventory.rb`, the achievement part of `avatar.rb`, and every Ruby call site of `achievement_check` / `week_record_*` / `check_set_end_at_records` / `cleared_achievement_progress_update` / `get_card_level_record_check`. For each kind I traced four things: when it is checked, how progress is counted, when it clears, and what is granted and sent. I compared each against `db/achievement.rs` and the Rust call sites.

Blindness rules followed. Earlier reports read for known items: SUMMARY.md, 18-achievement-scripts.md, r2/r4/r5/r6/r9/r11/r17 achievement sections.

## (A) Sites traced

### Data facts used

- Both implementations load the same DB, which `import_csv_data` fills. The Ruby script and the Rust port both shell out to `sqlite3 .import`. Empty `*_at` fields become NULL; empty `exclusion` and `set_loop` stay "".
- In every shipped locale, id == cond for every row except **695**. Row 695 has cond 1 and prerequisite 9999999, and there is no `CONDITION_SET[695]`. Ruby `is_any_time_check` and `get_progress` key by **id**, while `cond_check` keys by **cond**. Rust does the same (`is_any_time_check(a.id)`, `get_progress` → `condition(self.id)`, `cond_check` → `ach.cond`).
- Rows active on 2026-12-08 (no end date, or an end date in the future): 96 rows. They cover these kinds: level 1-19; duel_win 20-30 and 73; quest_clear 31-36, 48, 136, 177 and 679-683; friend 37-42; quest_no_clear 180-182 and 415-417; get_card_level 285-287; week_duel 288-301; get_weapon 376-377; week_quest 429-442; invite 689-693; and 695. Every other kind belongs to an expired event. Those were traced too, because changing a date or the clock re-enables them.

### Engine (one code path for every kind)

| Ruby | Rust | Status |
|---|---|---|
| avatar.rb:4239 `achievement_check` (zero check, exclusion skip, START + target filter, `check_time_over?`, `ai.refresh`, `cond_check`, info lists) | achievement.rs:1304 | same |
| success branch: `get_treasures(i0,i1,i3,i2,false)`, Clear event or notice, selectable notice, ACHI_SUCC notice, rookie sale notice, `finish`, exclusion, `check_new`, loop or stop, set_loop, weapon recheck | achievement.rs:1352 `clear` | same order and same events. See **N1** for an object that has no `@event`. |
| `check_new_achievement` (get_new_list, already-held test, EVENT_DUEL_05 FAILED, create, inheriting, AddNew only when START, refresh, `any_time` → immediate check with zero_check false/true) | :1428 | same. `get_new_list` is now cached with no TTL, so M9 is fixed. |
| `check_exclusion_achievement` (failed on any state, Delete, refresh, chara → targeted, else full check) | :1464 | same |
| `check_set_loop_achievement` (finish_delete, Drop, min id, create, inheriting, AddNew, refresh, check) | :1489 | same |
| add/stop loop | in `clear` | same (restart writes state + progress 0; stop writes FAILED + Delete) |
| AchievementInventory restart/finish(code)/failed/finish_delete/is_end/check_time_over?/progress_inheriting | :1124-1210 | same (F10 logs still missing) |
| `Achievement#cond_check`, `progress_update`, `get_items`, `get_selectable_*`, `get_end_at`, `check_expiration`, `get_inheriting_progress`, `get_progress` | :491-590, :1630 | same |
| `week_record_check`, `all_week_record_check`, `check_set_end_at_records`, `week_record_clear_check`, `is_daily_record_clear` | :1567, :1560, :1537; live_avatar_duel.rs:244; live_avatar_quest.rs:1175 | same (the constant-mutation note in `is_daily_record_clear` is known and has no observable effect) |
| `get_card_level_record_check` / `Achievement::get_card_level_record` | :2861 | same |
| `get_treasures` / `get_item` / `get_part` / `get_slot_card` / `get_chara_card` / `set_gems` / `get_own_card` | :2351-2560 | same |

### Call sites (trigger timing)

| Ruby site | Rust site | Status |
|---|---|---|
| lobby `do_login`: `cleared_achievement_progress_update` (login before 2012-12-20), login bonus, `check_set_end_at_records`, `all_week_record_check` | lobby.rs:363-395 | same order |
| lobby `cs_create_avatar`: rookie_present (no `@event`), info (card check), `all_week_record_check` | lobby.rs:849-886, regist.rs:286/318 `no_event` | same |
| lobby `cs_achievement_clear_check` / `special_clear_check` / `cs_request_achievement_info` | lobby.rs:929-946 | same |
| data login `get_avatar_info_set` → card-record check | data.rs:117-133 | same |
| game_controller.rb:178-214: vote points, `set_special_result`, EVENT_DUEL_04/05, `failed_achievement`, weekly duel, rule records, other-avatar records | game.rs:818-859 | same order and same guards |
| avatar.rb:1576/1579 `set_result` ([1205], [356,361]) and 1586 `set_special_result` | live_avatar_duel.rs:209-240 | same |
| match_controller.rb:409/608/613 (`Avatar[..]`, no event) and 846 | matching.rs:953 (`no_event = true`), :1155/:1160/:1268, :1833 | same |
| quest `quest_delete` weekly quest (record_check rules) | live_avatar_quest.rs:1199-1218 | same |
| `quest_all_clear` ROOKIE/EVENT_QUEST_01-35/GODDESS records, the 348-353 ×1/3/5 loop, vote points | live_avatar_quest.rs:1286-1311 | same |
| `send_quest` present records (2014 / 201412 / 201701) | live_avatar_quest.rs:1482-1493 | same |
| player.rb:549 invite records (`pl.current_avatar`, no event) | regist.rs:166-188 | same |
| comeback presents on `current_avatar` | player.rs:435 (`no_event = true`) | same |
| use_item EVENT_USE_ITEM_RECORD_ID | live_avatar_items.rs:494-506 | same |
| get_part EVENT_GET_PART_01-03, get_item EVENT_ITEM_FULL_CHECK, get_slot_card GET_WEAPON | achievement.rs:2452/2485/2518 | same |
| exchange / get_chara_card / reward cancel card list → card records + level records | live_avatar_items.rs:1136, achievement.rs:2853, live_avatar_duel.rs:283-293 | same |
| raid: `is_vanished_profound` / `set_damage` EVENT_PRF_SET_01, find profound, raid battle count, ALL_DMG, OTHER_RAID_BTL | live_avatar_profound.rs:186/326/491, raid.rs:330/982/984/1160 | same |
| raid_controller.rb:624-628 SELF_PRF_CLEAR for the session avatar or the **finder** | raid.rs:971-977 | **DIFF (N1)** |

All the hard-coded Rust id lists match the Ruby constants (common_constants.rb and locale_constants.rb_sb): EVENT_DUEL_01/04/05, EVENT_CPU_DUEL_01, DUEL_RULE_ACHIEVEMENTS, WEEK_*, DAILY_*, GET_WEAPON, EVENT_GET_PART_*, EVENT_ITEM_FULL_CHECK_IDS, EVENT_USE_ITEM_RECORD_ID, RARE_CARD ids, FIND_PROFOUND_*, RAID_BTL_CNT_*, PRF_*, EVENT_PRF_SET_01, INVITE_RECORD_IDS, 1183/264, and the 348-353 ranges.

### Rows walked through both implementations, by kind

| Kind (rows) | Trigger | Progress / clear | Reward and packets | Status |
|---|---|---|---|---|
| level_check (1-19; 695) | any_time: zero-check creation, full check (lobby/match clear-check, exclusion/set_loop full checks) | progress = `avatar.level` (in-memory avatar / mem_row); `>= v` | e.g. row 2: item 9 ×1, chara 10006 ×7 (each with card and level record checks), selectable → GET_SELECTABLE_ITEM "2"; then Clear ×2, AddNew 3, Update | same |
| duel_win_check (20-30, 73) | any_time full checks only (set_result passes [1205]/[356,361]) | progress = win; `>= v` | rows 24/26/28 are 3-field ("4/80/1"): type nil, Clear slot 0, notice "4_80_1_" | same |
| quest_clear_check (31-36, 48, 136, 177, 679-683) | any_time | map < 2008: `quest_flag`; ≥ 2008: the event inventory's raw `quest_flag`, created when missing | row 31: gem id 0 → `set_gems(3000)`, Clear(31,5,0,3000,0) | same (r11 A4 nil case now raises in Rust too: fixed) |
| friend_num_check (37-42) | any_time | `confirmed_friend_num` (FriendLink, `server_type` match, TYPE_FRIEND) | items | same |
| quest_no_clear_check (180-182 ROOKIE; 415-417 exclusive; 306…344 → 345) | targeted lists after quest win | progress += 1, `>= v` (success_cond ignored); rare ids also run `achievement_check([345])` inside the check | 415: exclusion 416/417 → FAILED + Delete + full check each; 181 is created but not visited in the same loop | same |
| record_clear_check (108, 345 …) | nested from quest_no_clear | += 1 | 345's exclusion fails 305-344, including the outer record that is still being checked (then outer `finish` overwrites FAILED) | same |
| get_card_level_check (285-287) | `get_card_level_record_check` after any chara card grant/exchange | += 1 vs `v[3]`; card kind ∈ {0,6,8,13}, level / rarity rule | items | same |
| week_duel / week_quest (288-301, 429-442) | creation/rollover at login (login_bonus_set) and creation; clear on PvP finish / quest progress | += 1 vs success_cond; next day chain 288→294, reset after a gap or after 294 | 435: weapon 5000 → after clear `achievement_check([376,377])` | same |
| get_weapon_check (376-377) | GET_WEAPON after a weapon slot card (direct, or deferred after an achievement reward) | += 1 vs success_cond | 376 → event card 33 (no recheck) | same |
| invite_count_check (490-492, 689-693) | inviter's `current_avatar` (no event) | += 1; 690+ inherit progress from the prerequisite's inventory | ACHI_SUCC notice; 691/693 selectable → notice | same |
| item_num / item_full_num / item_later_* / item_calc / item_set_calc / item_check / item_complete (expired) | any_time full checks; item gain (379 → 851-855) | counts NOT_USE (or all) inventories, refresh as Ruby; set_calc bit-packed 6 bits; later_* by `created_at > inv.created_at` | items | same |
| chara_card_check (52 …, expired) | card list at info set (is_update false) or on grant (true) | 8-bit packed progress, capped per card | progress string "a,b,c" | same |
| chara_card_deck_check (58), halloween_check (49-51) | any_time | deck card ids / rarity set | — | same (F7 cached association, known) |
| duel_clear / duel_clear_win / quest_present / multi_quest / raid counters / use_item / get_part / daily / other_raid / self_raid (expired) | targeted lists | += 1 vs v (duel_clear family) or success_cond (week/raid family) | loop rows 251/252/624/625: restart + AddNew; 1087: loop_stop → FAILED + Delete | same, except 943 for the finder (N1) |
| raid_all_damage_check (512-…, 847-849, 890-892, 986, 1090) | PRF_ALL_DMG after a raid duel / logout | SUM(damage) of logs after the inventory's created_at, else progress kept | set_loop 512+513+514 etc.: Drop all, re-create the lowest | same |
| created_days, quest_point, weapon_multi_num, event_point(528, 798-807), event_point_cnt(529-534), get_rare_card(63-65), other_duel_cnt(822-825) | as Ruby | as Ruby | — | same. other_duel_cnt is now ported (M8 fixed: Ruby's 2115 start date means progress is always 0 in both). event_point_cnt raises on a cache miss in both (F2 fixed). |
| set_end_type "1:1" (DAILY ids) | end_at = next UTC midnight | `check_set_end_at_records` drops all of them once one has expired | Drop events | same |
| clear_code_type (676) | — | `ClearCode::get_code` on finish | code string in the info list | same |

## (B) Findings

### N1 (low-medium, CONFIRMED by reading; client-reachable when a self-raid record is active): the raid finder's record clear writes no ACHI_SUCC notice in Rust

**Ruby** raid_controller.rb:621-629 (boss defeated by someone other than the finder):
```ruby
finder_avatar = Avatar[finder_id]
finder_avatar.achievement_check(PRF_SELF_PRF_CLEAR_CHECK_ID) if finder_avatar
```
`Avatar[...]` is a new object, and `init` (avatar.rb:2996, the only place `@event` is assigned) never runs on it. So in `achievement_check` (avatar.rb:4282-4306) every granted item goes to `notice_items`, and the record ends with
`self.write_notice(NOTICE_TYPE_ACHI_SUCC, "#{id},#{i0}_#{i1}_#{i2}_#{i3}...")`.

**Rust** raid.rs:975-977:
```rust
if let Some(mut finder) = LiveAvatar::load(pool, fid).await? {
    finder.check(&PRF_SELF_PRF_CLEAR_CHECK_ID).await?;
}
```
`LiveAvatar::load` → `Achievements::new` sets `no_event: false` (achievement.rs:926), and nothing sets it to true here. `clear` (achievement.rs:1365-1376) therefore takes the `fire(AchEvent::Clear(..))` branch. That event goes into the finder object's queue, which is dropped. No notice is written.

Every other Ruby site that runs records on an `@event`-less avatar sets `no_event = true` in Rust:
- matching.rs:954
- regist.rs:167/260/286
- player.rs:436
- live_avatar_quest.rs:1256/1504
- global_chat.rs:198

This site is the only one missed.

**Scenario.** Shipped row 943, "発見した渦の討伐に3回成功する" (self_raid_claer_check, v=3, items `3/367/1/0`), dated 2016-04-27 to 2016-05-04. Player X finds a vortex, and player Y defeats its boss for the third such time:
- **Ruby:** X gets item 367 and an avatar notice `1:943,3_367_1_0`. The client shows it as a record clear at X's next notice fetch.
- **Rust:** X gets the item silently. There is no notice and no clear announcement.

Row 985 has only a selectable reward. Its GET_SELECTABLE_ITEM notice is written in both implementations, so 985 is unaffected. The DB state (inventory FINISH, the item) is the same in both. Only the notice text differs.

Fix direction: set `finder.ach.no_event = true` before `check`.

### Status changes of earlier findings in this flow (not new)

- **M8 / F3 `other_duel_cnt_check`:** now ported (achievement.rs:1981-2005). It matches Ruby's query, `(a = id OR b = id) AND start_at > 2115-09-16 13:00 local`. Progress is 0 in both, so the records never clear. Only the two SERVER_LOG lines are missing (F10 class). **FIXED.**
- **M9 / F1 `get_new_list` cache:** now cached under `achi_new_list#{id}` with no TTL (achievement.rs:843-867). **FIXED.**
- **F2 `event_point_cnt_check` cache miss:** Rust now raises on a miss, as Ruby does through `method_missing`. **FIXED.**
- **r11 A4 `quest_clear_check` NULL event `quest_flag`:** now read raw (`event_flag_opt`) and raises through `set_progress_opt`. **FIXED.**
- **r11 A2 `get_own_vanguard_card_id` NULL `current_deck`:** now raises (achievement.rs:2227). **FIXED.**

## (C) Residual gaps

- **The in-memory avatar.** Level, win, quest_flag and quest_point come from Ruby's in-memory `@avatar`, which goes stale between processes. Rust uses `mem_row`/`pending_row`. Whether these two agree after a refresh elsewhere in the same request depends on the r18 E1 two-copies issue, which I did not re-trace per call site.
- **Data server listeners** (r9 A-4/B-7) and **F10 logs**: still open, not re-counted.
- **Locales:** I walked the sb CSV. The ja/scn/tcn row sets are identical; en/fr/kr/thai/id are subsets with the same id/cond pairs, so there is no kind-specific difference.
- **Timing of `cs_achievement_clear_check`.** Clears of the any_time kinds (level, duel_win, quest_clear, friend) depend on when the client sends this command. That is client behaviour, the same for both servers.

## Coverage

- Achievement kinds in CONDITION_SET: 43. All 43 were walked through with at least one shipped row, plus the loop, set_loop, exclusion, prerequisite chain, set_end_type, clear_code, selectable and 3-field-item variants.
- Ruby trigger sites: 70 `achievement_check` call lines plus 6 week/end/progress entry points. All were mapped to Rust (100%). None are missing.
- New findings: 1 (N1, low-medium). Five earlier findings changed status to FIXED.
