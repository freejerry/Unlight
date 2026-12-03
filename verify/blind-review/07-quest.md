# 07 – Quest server (blind review: Ruby vs Rust)

Ruby root: `app/server/src`. Rust root: `server-rs/crates/unlight-server/src`.
I read only product code. I also read the Avatar quest methods in `model/avatar.rb` that `live_avatar_quest.rs` implements, because the controller depends on them.

## Scope and coverage

### controller/quest_controller.rb (50 defs) -> services/quest.rs, db/live_avatar_quest.rs
| Ruby def | Rust | Status |
|---|---|---|
| cs_avatar_update_check :17 | quest.rs:224 | same |
| cs_get_quest :22 | quest.rs:941 | same (edge case: F17) |
| cs_request_quest_map_info :34 | quest.rs:927 | DIFF (F9, cache) |
| cs_avatar_use_item :44 | quest.rs:750,989 | DIFF (F3) |
| cs_avatar_buy_item :59 | quest.rs:226 | same (buy is item scope) |
| cs_get_quest_log_page_info :64 | quest.rs:229 | same |
| cs_get_quest_log_info :70 | quest.rs:936 + live_avatar_quest.rs:445 | DIFF (F6) |
| cs_set_quest_log_info :81 | – | dead. The command is `cs_set_quest_log`, which has no method in Ruby (method_missing logs a warning). Rust bails. Neither sends a packet. |
| cs_quest_confirm :87 | quest.rs:234 | same |
| cs_quest_check_find :94 | live_avatar_quest.rs:718 | DIFF, low (F10) |
| cs_quest_start :100 | quest.rs:240, lAQ:757 | same |
| cs_quest_next_land :117 | quest.rs:253, 366 | DIFF (F4, F5, F7) |
| cs_quest_abort :229 | quest.rs:319 | same |
| do_determine_session :241 | quest.rs:434-457 | DIFF (F4, F7) |
| cs_quest_delete :274 | quest.rs:326 | same |
| cs_send_quest :280 | quest.rs:332, lAQ:1144 | DIFF (F1, F2) |
| regist_avatar_event :295 | quest.rs:112 flush (event filter) | same set of events |
| 27 event handlers :336-503 | quest.rs:115-176 | same (mapping checked one by one) |
| update_quest_max_event_handler :446 | – | dead (never registered) |
| pushout :509 | quest.rs:895-906 | same (session layer) |
| do_login :515 | quest.rs:187 | same |
| reset_current_param :525 | quest.rs:77 | same |
| do_logout :532 | quest.rs:840 | same |
| duel_finish_handler :554 | quest.rs:557, 640 | DIFF (F3) |

### protocol/quest_server.rb (3)
setup -> main.rs:112 `initialize_cpu_decks` (same); unbind -> quest.rs:1057 (same; the only difference is an extra log line); online_list -> session (same).

### model/quest.rb (23)
get_land_id, get_position_enemy/treasure/bonus_level/stage, get_end_position_set, land_set, next_set -> lAQ:280-330: same.
check_road_exist? -> lAQ:333: DIFF, unreachable (F15).
get_map_in_reality -> inlined in lAQ:403: same. get_map_in_boss -> lAQ:1336: same.
get_land_ids_str, get_nexts_str, get_data_csv_str: not found. Only the client tool `create_const_data.rb` uses them (dead in the servers).
check_land_exist?, check_next_exist?, create_route_array, next_to_route, check_route, solve: not found. No callers (dead).
data_version, refresh_data_version, version: not ported for quests. Data scope; refresh only runs on admin `after_save`.

### model/quest_map.rb (9)
get_quest_id -> lAQ:395 (same, but see F21). get_realty -> lAQ:378 (same). get_boss_quest_id and get_clear_capacity are inlined: same.
get_quest_map_list -> quest.rs:928: DIFF (F9).
refresh_cache: dead. The data_version family is data scope / not found.

### model/quest_land.rb (7)
treasure_genre, treasure_bonus_level -> lAQ:316-325: same.
enemy_chara_card_no: dead. get_data_csv_str: tool only. The version family is not found (data/admin).

### model/quest_log.rb (3)
to_text -> lAQ:445: DIFF (F6). get_page -> lAQ:432: same. write_log -> lAQ:1125 (unreachable from Quest).

### model/quest_clear_log.rb (2)
create_log -> lAQ:1055: same except F7. get_page: empty body (dead).

### model/avatar_quest_inventory.rb (14)
All 14 are ported: clear_land and land_cleared? (lAQ:845), clear_all (:187), get/set_damage_set (:197-234), restart_quest/damage_heal/damaged? (:1420/:1409/:1399), set_find_time (:707), quest_find? (:726, F10), shorten_find_time (:1383), send_avatar (:1222), unsolved? (:178), presented? (:182). All same except F10.

### model/treasure_data.rb (5)
get_treasure and check_condition -> lAQ:857-905: DIFF, data-unreachable (F8). The version family is not found.

### model/monster_treasure_inventory.rb (1)
get_treasure -> duel_load.rs:506: DIFF, data (F11).

### model/event_quest_flag.rb (1)
now_event: dead.

### model/event_quest_flag_inventory.rb (5)
- create_inv, get_avatar_event -> avatar.rs:582: same.
- inc_quest_clear_num -> lAQ:585: same. NULL edge: Ruby `nil + i` raises, Rust SQL gives NULL.
- quest_map_clear -> lAQ:563 (F10).
- inc_quest_map_clear_num (on the inventory): dead.

### model/cpu_card_data.rb (11)
- get_allocation_id and check_condition -> duel_load.rs:286: DIFF, data-unreachable (F8).
- chara_cards_id and weapon/equip/event_cards_id -> duel_load.rs:317-338, 436: same.
- treasure_items -> duel_load.rs:506 (F11).
- current_cards_ids -> matching.rs:368: DIFF, data-unreachable (F12).
- The version family is not found.

### model/cpu_room_data.rb (4)
cpu_card_data_id is matching scope (matching.rs:1311 reads cpu_card_data_no). The version family is not found.

### model/scenario.rb (11), scenario_inventory.rb (0), scenario_flag_inventory.rb (2)
eval_script and the 8 *_to_proc helpers -> scenario.rs:220. Same for every literal script; Ruby `eval` of arbitrary code is reduced to a literal parser, which errors on anything else.
get_script_set: re-evaluated on each start in both (Ruby's cache line uses `==`, so it never caches).
get_scenarios -> scenario.rs:297: same. Sort stability: F14.
ScenarioFlagInventory set_flag/get_flag: not found. Dead: lobby `flag_set_lobby_chara` calls the nonexistent `@avatar.flag_set_lobby_chara`, and `flag_check_lobby_chara` has the `flasg` typo.

### model/dialogue.rb (3), dialogue_weight.rb (7)
- quest_start_dialogue -> dialogue.rs:36: same.
- quest_clear_dialogue -> dialogue.rs:70: same.
- get_dialogue, get_dialogue_id, default_dialogue, select_dialogue_id -> dialogue.rs:92-231 (game duel use): same, including `rand(0)`.
- current_percent: dead.
- Dialogue data_version -> model.rs:20: same.

### Avatar quest methods reviewed in addition (model/avatar.rb -> db/live_avatar_quest.rs)
resend_quest_inventory (F16), get_quest_flag/get_quest_clear_num, get_quest, get_ex_quest, get_boss_quest, check_find_quest, quest_time_go, update_quest_state, quest_delete (F10), quest_start, next_land, get_land_*, get/set_damage_set, land_clear, check_end_position?, clear_quest_deck, quest_all_clear, quest_chara_all_heal/heal, inc_quest_clear_num, quest_flag/clear_capaciry?, quest_inventory_capacity?, quest_restart, update_quest_clear_num, quest_map_clear, week_record_clear_check, is_daily_record_clear, send_quest (F1, F2, F21), floor_count_check/up, set_quest_point, get_quest_find_pow, check_energy, energy_use, get_event_quest_flag_inventory. Everything else there is same.

### server-rs/protocol/quest_constants.json vs tools/dump_quest_constants.rb
I re-ran the dumper with the local ruby 2.7: the output is byte-for-byte identical in keys and values (264 keys). The only constant it drops is `TOTAL_EVENT_RANKING_CHECK_PRF_TIME` (a Time), which Quest does not use.
Constants hard-coded in Rust were checked against the Ruby source: QS_*, ERROR_*, caps, map starts, DLG_*, WEEK_DUEL_ACHIEVEMENT_CHECK_IDS, APS_USED, EVENT_DUEL_05, LOW_AVATAR_DUEL_RECORD_LV and the area lists. All match **except QUEST_SEND_SAME_IP_LIMIT (F1)**.
`TOTAL_EVENT_RANKING_TYPE_ACHIEVEMENT` is hard-coded as false in Rust (lAQ:1040). That matches the dumped value but would not follow a locale change.

---

## Findings

### F1 — medium — CONFIRMED: the same-IP quest send cooldown is 24 h instead of 8 h
- Ruby `constants/constants.rb:297`: `QUEST_SEND_SAME_IP_LIMIT = (60*60*8)`, used at `model/avatar.rb:4801` `CACHE.set("quest_sent_ip_check:#{a_id}", true, Unlight::QUEST_SEND_SAME_IP_LIMIT)`.
- Rust `services/quest.rs:31-32`: `const QUEST_SEND_SAME_IP_LIMIT: u64 = 60 * 60 * 24;`. The JSON also says 28800, but Rust ignores it.
- Scenario: two players on the same IP. A sends a quest to B, then sends another 9 hours later. Ruby accepts the second send. Rust returns `sc_error_no(83)` (ERROR_SEND_QUEST_SAME_IP) until 24 h have passed.

### F2 — low/medium — LIKELY: the same-IP cooldown is per process, not shared through memcache
- Ruby `avatar.rb:4797-4802` uses the global memcached `CACHE`. It is shared by every Quest server process/port and survives a Quest server restart. If memcache is down, `CACHE.get` returns nil, so there is no limit at all.
- Rust `quest.rs:51,203-211` uses an in-process `Mutex<HashMap<i64, Instant>>`.
- Scenario: two Quest servers (Ruby deployments ran several on different ports). A send on server 1 followed by a send on server 2 is blocked in Ruby and allowed in Rust. A restart also clears the cooldown in Rust.

### F3 — medium — CONFIRMED (needs a client that leaves the reward game open): unfinished reward game plus the next land duel
- Ruby `quest_controller.rb:569` sets `@reward = duel.result[@no][:reward]` only on the bonus path; the non-bonus path (606-636) leaves `@reward` untouched. `@reward` is cleared only in `reward_finish_handler` (`duel_controller.rb:1625`). `cs_result_up/down/cancel`, `cs_retry_reward` (duel_controller.rb:90-117) and `cs_avatar_use_item` (quest_controller.rb:48) all act on `@reward` whenever it is non-nil and unfinished. `cs_quest_next_land` only checks `@duel`.
- Rust:
  - `quest.rs:572` sets `conn.reward_on = bonus_on` on every duel finish.
  - `start_quest_duel` (quest.rs:469-473) replaces `conn.world` but leaves `reward_on` true.
  - `reward_command` (quest.rs:806) runs `conn.world.as_mut().is_none_or(|w| w.reward(0).finished)`, and `avatar_use_item` (quest.rs:783-784) runs `w.reward(0).finished` on the *new* duel World. `reward.rs:210` then panics: `self.rewards[s].as_mut().expect("no reward")`.
- Scenario: win on a bonus land, so the reward game starts. Without finishing it, the client sends `cs_quest_next_land` to a monster land, and during that duel sends `cs_result_up`:
  - Ruby continues the old high-low game and sends `sc_high_low_result` and the following packets.
  - Rust panics. `net.rs` logs it as `[docommand:] fatal error`, and nothing is sent.
- Same situation with `cs_avatar_use_item`: the item is consumed in the DB, then the panic loses the `sc_error_no` and the log line.
- After that duel ends on a non-bonus land, Ruby still lets the old reward be played; Rust has dropped it (`reward_on=false`).

### F4 — low/medium — LIKELY: an error after MultiDuel.new leaves Ruby locked in a phantom duel
- Ruby `quest_controller.rb:169-203` assigns `@duel = MultiDuel.new(...)`, then calls `do_determine_session`, which can raise:
  - `CharaCard[..].parent_id` on nil, or a nil charactor;
  - `Dialogue[dw.dialogue_id].content` on nil.
  `@duel` stays non-nil, so every later `cs_quest_next_land` hits `FAIL!! @duel is not null` (119-121) until logout.
- Rust `quest.rs:433-473` creates the World locally and only sets `conn.world` and `duel_on = true` at the end. Errors from `chara_card_parent_id` or `content` (dialogue.rs:16-31) leave `duel_on = false`, so the next request goes through.
- Trigger: data inconsistency, for example a `dialogue_weights` row of type 6 whose dialogue row is missing, or a chara card whose `charactors` row is missing.

### F5 — low — CONFIRMED but only visible in the RNG stream: `AI.chara_card_deck(0)` calls `rand(4)`
- Ruby `rule/ai.rb:26-27`: `if monster_no == 0 then CharaCardDeck.get_cpu_deck(rand(4))`. This is evaluated in `cs_quest_next_land:148` for every land, including lands with no monster.
- Rust `quest.rs:288` skips the CPU deck lookup when `enemy == 0` and makes no RNG draw.
- In Ruby that draw advances the process-global Kernel RNG that duels, quest rolls and dialogues share. Rust uses a per-duel `RubyRandom(seed)` (quest.rs:425-433) and `thread_rng` for quest rolls, so the streams are not comparable anyway. This matters only for seeded comparisons (`UNLIGHT_DUEL_SEED`).

### F6 — low — CONFIRMED: `QuestLog#to_text` with a NULL `created_at`
- Ruby `quest_log.rb:65`: `a << created_at.to_i.to_s`. `nil.to_i` is 0, so the field is `"0"`.
- Rust `live_avatar_quest.rs:454-456`: `let Some(created) = ...time::parse else { anyhow::bail!("undefined method `to_i' for nil:NilClass") }`.
- Scenario: a `quest_logs` row with a NULL or unparseable `created_at` (possible only for rows written outside `write_log`). Ruby replies `sc_quest_log_info(id, "a,t,ti,name,body,0")`; Rust sends nothing.

### F7 — low — data-dependent: deck card lists are not filtered the way `CharaCardDeck#cards` filters them
- Ruby `chara_card_deck.rb:64-93` (`cards`, used by `cards_id` and `cards.size`):
  - it drops inventories whose `CharaCard` does not exist;
  - for an inventory with a NULL `position`, the sort hits `a.positon = 2` (typo) and raises NoMethodError when there are 2 or more inventories.
- Rust:
  - `duel_load::deck_card_ids` (duel_load.rs:177-185): `ORDER BY COALESCE(position, 2), id`, no existence filter.
  - `LiveAvatar::deck_card_ids` (lAQ:627-635): `ORDER BY position, id`; NULL sorts first and maps to 0.
  - `deck_has_chara` (lAQ:824) uses a JOIN but never raises.
- Effects when a deck contains a dangling chara card id:
  - `sc_determine_session` player and foe id lists include the dangling id in Rust.
  - `do_determine_session` and the story dialogue (`cards.first.parent_id`) use the next existing card in Ruby; Rust bails at `chara_card_parent_id` (dialogue.rs:16).
  - `QuestClearLog` `chara_card_id_n` and `num` (hence `quest_point = difficulty*VALUE[num]`) differ (lAQ:1059-1073).
- NULL positions: Ruby raises, Rust sorts silently.

### F8 — low — UNREACHABLE with the shipped data: parsing of cost-allocation conditions
Affects `CpuCardData#get_allocation_id` (cpu_card_data.rb:99-108) and `TreasureData#get_treasure` (treasure_data.rb:96-104), versus Rust `duel_load.rs:293-306` and `lAQ:882-905`.
- A part with no `([\d~]+):(\d+)` match: Ruby `scan(...)[0]` is nil and `cond[0]` raises. Rust `split_once(':')` else `continue`.
- No `~` in the range (`"30:123"`): Ruby gets `range[1] == nil`, then evaluates `value <= nil` and raises ArgumentError when the low bound holds. Rust treats it as `lo < cost`.
- In the CPU path, `"5:abc"` makes Rust stop with `found = 0` (keeping the base monster), where Ruby raises.
- Missing current deck: Ruby raises on `nil.current_cost`. Rust `cpu_deck_id` silently uses the base monster (`cost=None`, quest.rs:289-292).
- When no treasure condition matches, Ruby returns the condition array, passes arrays to `get_treasures` and then to `get_quest_treasure_event(*trs)`, and fails in packing. Rust bails before `get_treasures`. Both have already saved the land progress.
- I checked every `allocation_type=1` row in `data/csv/ja/CpuCardDatas.csv` and `TreasureDatas.csv`: all are well formed (`a~b:id` or `a~:id`). With costs of at least 1, no difference shows.

### F9 — low — CONFIRMED: the region quest-map list is not cached
- Ruby `quest_map.rb:140-150`: the list is cached in memcache under `"region:#{reg}"` with no TTL until `refresh_cache`, which has no caller.
- Rust `quest.rs:928-929` runs a live `SELECT id FROM quest_maps WHERE region = ?`.
- Scenario: quest_maps are added or changed at runtime. Ruby keeps sending the stale list; Rust sends the new one.

### F10 — low — CONFIRMED: extra or unconditional row writes (`updated_at`, possibly stale values)
- `quest_delete` win path. Rust lAQ:973 always runs `UPDATE avatars SET quest_flag=?, quest_clear_num=?, updated_at=?`. Ruby `save_changes` (avatar.rb:3085) writes only changed columns, so nothing is written for event, tutorial or vote maps and for the "already cleared" branch. In Rust, the in-memory `quest_flag`/`quest_clear_num` can also overwrite a concurrent change, for example in the non-monster next_land path, where the row was last refreshed earlier.
- Event flag rows. `quest_map_clear` and `update_quest_clear_num` on event maps (lAQ:563, 585) always write `updated_at`; Ruby `quest_map_clear` (save_changes) writes only on change.
- `check_find_quest` (lAQ:726-728) always writes `status` and `updated_at`. Ruby `quest_find?` (avatar_quest_inventory.rb:120-127) does not write when the status is already QS_NEW.

### F11 — low — data-dependent: `MonsterTreasureInventory#get_treasure` with an unexpected slot_type
- Ruby `monster_treasure_inventory.rb:58-59`: `ret = {:step=>step, :item=>[SLOTS2REWARD[t.slot_type], ...]} unless SLOTS2REWARD[t.slot_type]==0`. A slot_type of 3 or more gives `[nil, value, num]` at that step; a negative one wraps around the array.
- Rust `duel_load.rs:533-543`: `_ => 0`, so the item is skipped and `(0,[0,0,0])` is pushed.
- Ruby also uses an unstable `sort{step}`; Rust uses `ORDER BY step, id`. This is the game-server wild-items path, not Quest.

### F12 — low — UNREACHABLE with the data: `CpuCardData#current_cards_ids`
- Ruby `cpu_card_data.rb:136-139` keeps the raw strings (`ret[i] = ids[i]`).
- Rust `matching.rs:380` applies `ruby_to_i` to each one.
- For the allocation-type rows (chara_card_id `"1~55:10087,..."`), Ruby sends the raw text and Rust sends `"1,-1,-1"`. No `CpuRoomDatas.csv` row points at those 102 CPU entries.

### F13 — low — timer model and test hooks
- Ruby `quest.rb:39-54` uses two global `EM::PeriodicTimer`s:
  - `MultiDuel.update` (0.3 s) and `AI.update` (1 s) run for all duels, at an arbitrary phase relative to each duel's start;
  - an exception in one duel aborts the rest of that tick for every duel.
- Rust `quest.rs:479-502` runs a per-connection 0.1 s ticker aligned to the duel's start, with per-connection error isolation.
- Product code also reads env hooks that change behaviour when set: `UNLIGHT_QUEST_FOE_DAMAGE` (foe HP set and the `sc_determine_session` fields, quest.rs:388-394), `UNLIGHT_DUEL_SEED`, `UNLIGHT_QUEST_TICK_MS`, `UNLIGHT_DUMP_DUEL`. With them unset, behaviour is the original.

### F14 — low — LIKELY: tie order of lobby scenarios
- Ruby `avatar.rb:4953` uses `ret.sort!{|a,b| b.priority <=> a.priority }` (ruby_qsort, unstable) and then `ret.first`.
- Rust `scenario.rs:331` uses a stable `sort_by`.
- With 3 or more scenarios of equal top priority, Ruby can pick a different scenario than the first in DB order.

### F15 — low — UNREACHABLE: `check_road_exist?` error ordering
- Ruby `quest.rb:227-233` reads `path = next_set[dept]` but only evaluates `path & ...` when `dept_raw+1 == dest_raw`.
- Rust `lAQ:338-340` bails as soon as `next_set[dept]` is out of range (dept ≥ 15).
- Reaching dept 15-17 requires quest data with a non-zero `next_4_x`.

### F16 — low — edge: `resend_quest_inventory` when the sender's avatar name is NULL
- Ruby `avatar.rb:2658`: `Avatar[...].name.force_encoding` raises on a nil name, which aborts the resend loop.
- Rust `lAQ:653-656` sends `"n"` and continues.

### F17 — low — edge: `cs_get_quest` from a player with no avatar
- Ruby: `@player.current_avatar` returns `Avatar.new` (player.rb:358). For a nonexistent map id, `get_quest` returns 31 and `sc_error_no(31)` is sent.
- Rust `quest.rs:944-946` bails, so no packet is sent.

### F21 — low — data-dependent: the Christmas quest swap in `send_quest` without QuestMap 226
- Ruby `avatar.rb:4815`: `QuestMap[QM_EV_XMAS2014_LAND].get_quest_id` raises NoMethodError when the map is missing.
- Rust `lAQ:1201` calls `get_quest_id`, which uses `map_or(0)` for the difficulty, so `boss = 0 >= 0` is true and it may pick a boss quest.

### Notes (no action / general)
- NULL DB columns are coalesced to 0 with `n()` throughout Rust: `monstar_no`, `stage`, `quest_flag`, `status`, `deck_index` and others. Ruby either passes nil on or raises. Examples:
  - `monstar_no` NULL: Ruby ends up at `@@CPU_DECK[nil]` and raises TypeError; Rust treats the land as having no monster.
  - deck `status` NULL: Ruby returns ERROR_DECK_IS_ALREADY_QUESTED; Rust treats it as CDS_NONE.
  - These need non-default data.
- `send_quest` friend check: Ruby uses `self.player.server_type` (player.rb:597); Rust uses the avatar's `server_type` (lAQ:1168). Social scope.
- I checked the protocol: `int` fields are unsigned on both sides (Ruby `unpack('N')`, Rust u32), so a negative `find_time` or `page` cannot happen. `char` fields (deck_index, next_no) are signed on both sides; negative deck indexes wrap the same way (`deck_at`/`ruby_index`).
- Messages after duel finish, the reward-phase ordering, and land_clear → damage → end-position → finish → story dialogue: same order on both sides.

## Coverage stats
- Defs in the listed Ruby scope: **161**. All 161 were read.
- Ported (or inlined) and compared: 123.
- Not found in Rust: 38. All are dead or admin/tool-only:
  - the data_version / refresh_data_version / version family for 6 models;
  - the route helpers (6) and the csv/str helpers (4);
  - refresh_cache, enemy_chara_card_no, QuestClearLog::get_page, now_event, EventQuestFlagInventory#inc_quest_map_clear_num, current_percent;
  - ScenarioFlagInventory (2);
  - cs_set_quest_log_info and update_quest_max_event_handler.
- About 40 Avatar quest methods from avatar.rb were reviewed in addition.
- Findings: 0 high, 3 medium (F1, F2, F3; F2 and F4 are rated low/medium), 13 low (2 of them unreachable with shipped data: F8, F12; F15 is unreachable with sane data).
