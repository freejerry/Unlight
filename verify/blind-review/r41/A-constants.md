# r41-A: mechanical diff of every constant (Ruby 2.7.8 load vs Rust)

Tree: `rb` = 49999b8 (HEAD = 49999b8, nothing checked out or modified). Scripts and raw output are in
`/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r41a/`.

## 0. Method (how the constants were loaded and compared)

1. **Load order the servers use.** Every entry file (`authentication.rb`, `chat.rb`, ... `watch.rb`) does
   `require 'unlight'` and then `require 'protocol/<x>server'`. `unlight.rb` requires, in this order:
   `db_config`, optional `server_ip`, `constants/common_constants`, `reward_constants`, `cpu_data_constants`,
   `constants`, `locale_constants`, then rule/event, rule, all models, and `rule/ai`. The protocol files pull in
   `ulserver.rb` (which `require`s `net/crypt` and `script/constdata_keys.rb`) and the controllers.
   `locale_constants.rb` is gitignored. `app/client/script/switch_resorce.rb:10` makes it by copying
   `locale_constants.rb_sb`, so the `_sb` file is the one the servers load.
2. `load_all.rb` reproduces that load in a copy of `app/server` (`r41a/srv`): the real `unlight.rb`, then all
   13 `protocol/*server.rb` files, with Ruby 2.7.8 and the real gems (sequel 4.49.0, dalli 2.0.5,
   sqlite3 1.3.13 from `scratchpad/gemhome`). Only these are stubbed: EventMachine (no reactor), RubyInline
   (`inline do`), gmp, a Dalli client that keeps keys in memory (the real `flush_all` raises with no memcached
   running), `db_config.rb` (`STORE_TYPE = :sqlite3`), `net/crypt.rb` (copied from `crypt.rb_orig`) and
   `script/constdata_keys.rb` (placeholder keys). All 13 servers loaded without error. The models' own
   `create_table` calls built the 73 tables in the sandbox sqlite file.
3. `dump.rb` walks every module and class under `Object`, keeps the constants whose
   `const_source_location` is in the server tree, and serialises each one recursively to
   `ruby_consts.json`: Integer and Float kept apart, Symbol, Hash in order, Range, Time, Regexp. It also captures
   "already initialized constant" warnings. Result: **1,750 constants**. That is 918 at `Unlight::` level, 830
   inside classes and modules (625 of them in `CharaCardEvent`, plus `CharaCardSlotInventory`, `WeaponCard`,
   `Entrant`, `Reward`, `AI::FeatChecker`, the controllers and `ULServer`), and 2 at top level
   (`CONSTDATA_ENCRYPTKEY`, `IMAGEFILE_HASHKEY`).
   **Redefinitions:** none. A `ruby -W2` load prints no "already initialized constant", so every constant's
   value is its only definition. The names that grep finds twice in the constants files are hash keys
   (`CRULE_LOW => []`, `QUEST_TYPE_EVENT => [...]`, `SERVER_SB => [...]`), not reassignments. The one runtime
   override is `SV_IP`: the entry file sets `"0.0.0.0"`, then `server_ip.rb`, if present, sets it again (§3).
4. `rust_consts.py` reads every `const`/`static` item in the server-rs product code. It leaves out tests,
   `tests.rs`, `unlight-probe.rs` and `quest-sim.rs`. It evaluates each expression (literals, arrays, tuples,
   arithmetic, references to other consts, `Duration::from_*`, `include!` of the `.in` tables) into
   `rust_consts.json`: **1,474 items, 1,391 evaluated**. The other 83 are mutexes, atomics, LazyLock JSON
   loaders, SQL strings and regex tables, handled separately below.
5. `compare.py` matches the Rust items to Ruby by name. It tries `Unlight::NAME` first, then any `Class::NAME`.
   It compares structurally, with Symbol = String, Hash = ordered pairs or a position-wise tuple, and flags
   Integer vs Float. It then compares every key of the four `protocol/*_constants.json` files and the six event
   lists in `duel_events.json` (`CHARA_*_EVENT_NO`, `ACTION_EVENT_NO`) with the Ruby dump.
6. All eight dumpers in `server-rs/tools` were re-run against the current tree (`r41a/redump`), and their output
   was compared with the JSON files that are compiled in. `weapon_effects.json` and `item_effects.json` were
   compared directly with the Ruby `WeaponCard::WEAPON_EFFECTS` and `AvatarItem::ITEM_EFFECTS`. The sqlite
   schema that Ruby's `set_schema`/`create_table` produced (whose defaults are constants such as
   `DUEL_CHANNEL_MAX`, `RAID_*_DEF`, `PARAM2_DEFAULT` and `WEAPON_TYPE_NORMAL`) was compared with the `create`
   statements in `model_migrations.json`.
7. `refs.py` lists the Ruby constants that no Rust name or JSON key covers, and counts their references in the
   Ruby code. That excludes the definition line and comments. I also checked for `const_get` and for the
   `eval` uses: Feat conditions, CombineCase requirements and `delete_feat_hook`. None of them builds a
   constant name dynamically from data that ships. `valsearch.py` looks for each one's literal value in the
   Rust source. `triage.py` records the verdict for each (`triage_table.md`).

## A. Every site, with its verdict

### A.1 Rust named consts (1,474)

| Group | Count | Verdict |
|---|---|---|
| Same name as a Ruby constant, value equal | 1,254 | same. Includes all 397 `FEAT_*`/`PASSIVE_*` in the generated `feat_table.rs`, `LOGIN_BONUS_ITEM` (`lobby_login_bonus.in`, now 148 entries = Ruby), `DECK_LEVEL_EXP_TABLE` (`deck_level_exp.in`, 151), `SC_LEVEL_EXP_TABLE`, `COMB_PASSIVE_SET`, `LOT_REALITY`, the Duration timers (`RAID_HELP_SEND_TIME` 10 s, `PRF_AUTO_CREATE_INTERVAL` 10,800 s, `PRF_AUTO_HELP_INTERVAL` 180 s), and every TTL const (`QUEST_SEND_SAME_IP_LIMIT` is now 28,800 = Ruby) |
| Same name, different form only | 2 | `USE_DB_TYPE` (Ruby `{0=>[0]}`, Rust `[0]` = `USE_DB_TYPE[THIS_SERVER]`, `ranking_update.rs:24`) and `EVENT_ITEM_FULL_CHECK_IDS` (Ruby `[[379],[851..855]]` used as `[0].include?(id)`, Rust `(379,[..])` used as `== 379`, `achievement.rs:62/2526`). Both are used the same way. |
| Same value, Integer in Ruby, f64 in Rust | 1 (+1 renamed) | `DUEL_BONUS_POW` (`duel.rs:24`) and `CLEAR_LOG_VALUE` (`live_avatar_quest.rs:97`, Ruby `QuestClearLog::VALUE = [0,3,1.5,1]`). See F5: no observable difference. |
| Hash of `{type:,id:,num:,sct_type:}` ported as tuples | 3 | `COMEBACKED_PRESENTS`, `INFECTION_COLLABO_PRESENTS`, `CLAMPS_CLICK_PRESENT`. Fields are equal, in key order. |
| Not evaluable, checked by hand | 8 | `LEVEL_EXP_TABLE`/`LEVEL_ENG_BOUNUS` (read from reward JSON, equal), `WEAPON_EFFECTS` (JSON, 253/253 equal; key order does not matter because every reader looks keys up), `ITEM_EFFECTS` (JSON, 450/450 equal), `Feat::COND_DIST`/`COND_CARD`/`COND_PTN` (regex tables, same patterns; regex semantics are not this round's theme), `DUEL_NAME_WATCH` (alias) |
| Rust-only names | 210 | No Ruby constant has the name. They are infrastructure (atomics, mutexes, SQL column lists, trace codes, rng `N`/`M`, cache socket parameters equal to the Dalli 2.0.5 `DEFAULTS`: 1 s / 0.5 s / 2 / 0.01 s), nil sentinels (`*_NIL`), or ports of Ruby inline literals or other-named constants. I checked by hand: `AREA_*` = `QUEST_AREA_MAP_LIST` (the type mapping in `get_boss_quest` matches avatar.rb:2905-2917), `CC_KINDS_FOR_LEVEL_RECORD`, `PRF_INV_ENDED`, `NON_LIMIT_BUFFS`, `LONSBROUGH` = `CHARA_GROUP_MEMBERS["lonsbrough"]`, `EX_LIST` = `EX_MIKAZUKI_STATE_LIST`, `A1D1..A1E1` = `*_EVENT_CARD_ID`, `SWORD_AP..ARROW_DP` = `WeaponCard::BORNUS_TYPE_*`, `PE_*` = `AvatarPart::PART_EFFECTS` indices, `END_AT_TYPE_*`, `EVENT_GET_PART`, `LOT_TICKET_NUM`, the COMB masks (`combine.rs:61-80`, all 17 equal to `COMB_PARAM_MASK_*`), and `ES_SHUFFLE_SET` |

Raw lists: `r41a/cmp_rust_consts.txt`.

### A.2 Generated and embedded tables

| Table | Check | Verdict |
|---|---|---|
| `protocol/duel_constants.json` (3 keys) | redump identical; values = Ruby | same |
| `protocol/quest_constants.json` (264) | redump identical; 264/264 = Ruby | same |
| `protocol/regist_constants.json` (28) | redump identical; 27/28 = Ruby. `ONE_DAY_SALE_CHECK_AT` frozen to the dump host's TZ | F1 (unread) |
| `protocol/reward_constants.json` (34) | redump identical; = Ruby (GENRE_ODDS as ordered pairs) | same |
| `duel_events.json` lists (6) | = Ruby, element for element (nil entries kept) | same |
| `duel_events.json` rules: durations from `INIT_WAIT_TIME`, `BATTLE_WAIT_TIME` (120) and `AI_WAIT_TIME` (1) | redump identical | same |
| `item_effects.json` | redump identical; 450/450 = Ruby. The dumper keeps only `v[0]`/`v[1]`, but no entry has a third element | same |
| `weapon_effects.json` | no dumper in the allowed tools. Compared directly: 253/253 entries, values and key sets equal | same |
| `achievement_conditions.json` | redump identical | same |
| `commands.json` | redump identical | same |
| `model_migrations.json` | 73/73 tables. Ruby's sqlite DDL is equal to a Rust `create` statement, or to create + `add` for `total_chara_vote_rankings.server_type`. So every schema default that comes from a constant is equal | same |
| `lobby_login_bonus.in`, `deck_level_exp.in` | evaluated through `include!` | same (the old H4 extra row is gone) |

Runtime constant lookups: every `C["..."]`, `int("...")`, `ints("...")` and `list_events_rb("...")` key in the
Rust code exists in its JSON. That includes the dynamic keys: `TOWER_FLOOR_{71..11}_REWARD`,
`EVENT_QUEST_01..35`, `GODDESS_OF_FIRE_QUEST_01..03` (the same list and order as `quest_all_clear`), and
`EVENT_2014{12}/201701_RECORD_IDS[rarity]`.

### A.3 Ruby constants with no Rust name or JSON key (462)

- **205 have no reference** outside their own definition (`r41a/unreferenced.txt`). Examples: `APT_*`,
  `TUTE_TYPE_*`, `STAGE_*` names (the stage list itself is in `duel_constants.json`), `NOTICE_TYPE_*` unused,
  `PN_2015_NY`, `SAVE_INTERVAL`, `MOVE_WAIT_TIME`, `ULServer::CONNECT_LIVE_SEC`, `AI::FeatChecker::FEAT_CONDITION`
  and `CharaCardEvent::TRAP_KINDS`. All dead.
- **257 are referenced.** Each has a verdict in `r41a/triage_table.md`:

| Verdict | Count |
|---|---|
| ported inline or under another name, value checked equal (duel sets such as `RAMPAGE_DAMAGE_SET`, `SCRATCH_FIRE_DAMAGE_SET` and `DRAIN_STATE_SET` (`feats2.rs:1578`), `EX_FEATS`, `THIRTEEN_EYES` (`feats2.rs:68`, `feats1.rs:1606`), `MOVE_EVENT_CARD1..5`, the arrow event cards, `COMB_NORMAL_TYPE_PARAM_ID_RULE` (`combine.rs:642-654`), the `CombineCase::MOD_LIST` index (`combine.rs:1028`), `EventSerial`/`InfectionCollaboSerial ES_*` (`live_avatar_money.rs:305-327`), `DEBUG_CODE_*`, `MATCHING_TIME_LIMIT` = `60+kernel_below(61)` (`matching.rs:1037`), `DUEL_RADDER_MATCH_COST`=true, the cost branch is hard-wired at `matching.rs:1034/1399`, schema-default constants, and so on) | 122 |
| equal through a JSON table (`ITEM_EFFECTS`, `WEAPON_EFFECTS`, `CONDITION_SET`, the wait times) | 6 |
| dead: client CSV builder only (`ACHIEVEMENT_COND_TYPE_*` → `get_cond_info_str`) | 35 |
| dead: no server caller (`CharaCardRequirement.up_tree` / `COIN_SET`, because `cs_request_growth_tree_info` is not in the Lobby command table; `CharaCardSlotInventory.combine_check` / `CMB_*`; `RareCardLot#percent`, `get_percent` / `LOT_PERCENT`; `ReissueRequest`; `WeaponCard` `MAT_ADD_*`/`WC_MAT_*` = `get_data_csv_str` only), or known (`PRF_PLAYING_HASH_CACHE_TTL`, 08 N6) | 31 |
| dead: behind a false flag or only read inside constants files (`CHARA_VOTE_*`, `EVENT_WITH_FRIEND_*`, `TOWER_LOGIN_BONUS`, `EVENT_LOGIN_BONUS`, `TAG_INIT_CHECK_*`, `XMAS_EVENT_ON`, `DUEL_IP_CHECK`, `CPU_CHARA_CARDS`, ...) | 25 |
| `AI::FeatChecker::*` (module never included) and debug flags (`BOT_SESSION*`, `OUTPUT_EVAL`, `EVAL_OUTPUT`) | 12 |
| entry and matching timers that do nothing in Ruby (§3, F3) | 8 |
| infrastructure (`CACHE`, `DB`, loggers, `MEMCACHE_*`, `SQLITE3`, `STORE_TYPE`) | 9 |
| depends on load-time evaluation (Time / file read): see §3 | 5 |
| regex tables (`Feat::COND_*`, `COND_PTN`): same patterns | 4 |
| **untriaged** | **0** |

### A.4 Timers (entry files, `EM::PeriodicTimer`)

| Ruby | Rust | Verdict |
|---|---|---|
| game/quest/raid `MultiDuel.update` 0.3 s, `AI.update` 1 s | `game.rs:333`, `raid.rs:662` (300 ms / 1 s); `quest.rs:523-527` (`UNLIGHT_QUEST_TICK_MS` default 100 → 300 ms / 1,000 ms) | same, apart from the known env-hook class |
| game/match `60/GAME_CHECK_CONNECT_INTERVAL` = 6 s | `game.rs:345`, `matching.rs:485` (`GAME_CHECK_CONNECT_INTERVAL` = 10) | same |
| every server 60 s connection check; match 60 s `check_boot` + `update_login_count`; match 5 s radder update; watch 1 s; global_chat `RAID_HELP_SEND_TIME` 10 s | per-service `from_secs(60)`, `matching.rs:478/492`, `watch.rs:1433`, `global_chat.rs:34` | same |
| `DB_CONNECT_CHECK` 7 h timer | none | same (`DB_CONNECT_CHECK = false`) |
| global_chat `PRF_AUTO_CREATE_INTERVAL` / `PRF_AUTO_HELP_INTERVAL` | consts equal; behind `PRF_AUTO_CREATE_EVENT_FLAG = false` | same |
| matching `CPU_POP_TIME` (60 s) and `RADDER_CPU_POP_TIME` (2 s) | not ported | F3 (no-op in Ruby) |

## B. Findings

**No constant has a different value in Rust.** Every named Rust const, every compiled-in JSON key or table,
and every inline port I checked matches Ruby's only definition. The items below are differences in form or
load-time behaviour. None is client-reachable in a way that changes game state.

### F1 - low - `ONE_DAY_SALE_CHECK_AT` frozen to the dump host's time zone (UNREACHABLE)
- Ruby `locale_constants.rb_sb:82`: `ONE_DAY_SALE_CHECK_AT = Time.new(2016,5,5,18).utc` is evaluated at load in
  the server's local zone. On a JST host it is `2016-05-05 09:00:00 UTC`, on a UTC host `18:00:00 UTC`.
- Dumper `tools/dump_regist_constants.rb`: `Unlight::ONE_DAY_SALE_CHECK_AT.utc.strftime(...)` runs on the
  dump machine, and `regist_constants.json` holds `"2016-05-05 18:00:00"`, i.e. the dumper ran in UTC.
- By contrast, every other `Time.new(...)` locale constant that is read is recomputed per call with
  `time::local_to_utc`: `EVENT_START_ITEM_SEND_CHECK_AT` (`lobby.rs:373`),
  `TOTAL_EVENT_RANKING_CHECK_PRF_TIME` (`ranking_update.rs:33`) and `RECORD_OTHER_AVATAR_DUEL_CHECK_START`
  (`achievement.rs:2044`). `Time.gm` (`CHARA_VOTE_RANKING_HIDE_TIME`, `data.rs:404`) is a fixed UTC value.
  These follow the server zone the way Ruby does.
- Reachability: the only Ruby reader is `avatar.rb:5091` (one-day sale), behind `ONE_DAY_SALE_FLAG = false`.
  No Rust code reads the key (`regist.rs:274`). `TAG_INIT_CHECK_ST`/`ED` (the same Time.new pattern) sit behind
  `TAG_COLLECT_EVENT_ON = false` and are not ported. Observable result: none. The value only becomes wrong if
  someone turns the flag on and ports the reader.
- Confidence: CONFIRMED (dumper distortion), UNREACHABLE.

### F2 - low - `PERCENT_CASH` memcache key and value (UNREACHABLE)
- Ruby `rare_card_lot.rb:51`: `PERCENT_CASH = "percent_cash_#{File.dirname(__FILE__).gsub!("/","_")}"`.
  This is a load-time constant that depends on the install path. On my sandbox it was
  `percent_cash__tmp_..._srv_src_model`, and in production something like `percent_cash__home_unlight_..._src_model`.
  `initialize_percent` (run at load, `:242`) stores a 10×10 Float table from `LOT_PERCENT` under that key with
  no TTL.
- Rust `db/ranking.rs:259`: `cache::set(pool, "percent_cash_src_model", &json!([]), 0)`. That is a different key
  and an empty value.
- Reachability: the readers `RareCardLot#percent` and `RareCardLot::get_percent` have no caller in any server
  or script. Only an outside process that reads the shared memcached would see the difference.
- Confidence: CONFIRMED, UNREACHABLE.

### F3 - low - matching.rb CPU-room timers not ported (UNREACHABLE)
- Ruby `matching.rb:55-66`: every `CPU_POP_TIME` (60 s), when the UTC hour changes, runs
  `CPU_SPAWN_NUM[h].times { MatchController.cpu_room_update }`. `cpu_room_update`
  (`match_controller.rb:495-505`) does something only `if c && CPU_POP_TABLE[c.order]`, and
  `CPU_POP_TABLE = [false]*6`. Out-of-range `order` gives nil, also false. `Unlight::MatchServer` resolves
  because matching.rb does `include Protocol` in `module Unlight`. So it never raises and never creates a room.
- `matching.rb:93-100`: `RADDER_CPU_POP_ENABLE && rand(RADDER_CPU_POP_RAND) == 0`. ENABLE is false, so the
  expression short-circuits before `rand`. No RNG draw happens, so leaving it out does not move the Kernel
  rand stream.
- Rust `matching.rs:463-498` has only the 60 s, 6 s and 5 s timers. Result: identical.
- Confidence: CONFIRMED equivalent (reported for completeness of the timer sweep).

### F4 - low - entry-file constants (`SV_PORT`, `SV_IP`, `$SERVER_NAME`): config only
- Ruby entry files define `SV_PORT` only from `-p VAL`, as a **String**. Without `-p`, the next line
  `"GAME_SV#{SV_PORT}"` raises NameError and the server does not start. `SV_IP = "0.0.0.0"` is later
  overridden by an optional `server_ip.rb`. The only data use is `Channel.filter(:host=>SV_IP,:port=>SV_PORT)`
  (`matchserver.rb:69`). On sqlite the TEXT `'12016'` is compared with an INTEGER column and NUMERIC affinity
  applies, so it matches like an integer.
- Rust: default ports in `constants.rs:34-47`, `UNLIGHT_SV_IP` env (`matching.rs:503`), integer bind.
- Result: the same row is found when the deployment is configured the same way. The only difference is a
  server started without `-p`, which crashes in Ruby and starts on the default port in Rust.
- Confidence: CONFIRMED; deployment-only.

### F5 - info - Integer constants ported as f64 (`DUEL_BONUS_POW`, `QuestClearLog::VALUE`)
- Ruby `entrant.rb:1977` `@exp_bonus = DUEL_BONUS_POW * @reward_bonus` is an Integer. Rust `duel.rs:465` is
  f64. Every consumer casts to int (`game.rs:796`, `quest.rs:715`, `raid.rs:941`, `as i64 as u32`), and
  `(@base_exp + @exp_bonus).ceil` is the same. So the packets and DB match.
- `quest_clear_log.rb:90-92` `(difficulty*VALUE[num]).to_i` with VALUE = `[0,3,1.5,1]` (Integer, Integer,
  Float, Integer). Rust multiplies in f64 (`live_avatar_quest.rs:1355`). The results differ only for
  `difficulty*3 >= 2**53`, which shipped data can't reach. Ruby's `&&VALUE[num]` (truthy even for 0) equals
  Rust's `num < 4`.
- Confidence: CONFIRMED no observable difference.

### Already-known items seen again (not re-reported)
- `CONSTDATA_ENCRYPTKEY` / `IMAGEFILE_HASHKEY`: Ruby reads them at load from the deployment file
  `script/constdata_keys.rb` (random secrets made by `update_const_keys.rb`; missing file = LoadError). Rust
  uses env vars that default to `""` (`session.rs:25`). Known (01-net-auth, r30/D).
- `PRF_PLAYING_HASH_CACHE_TTL` (7,200 s memcache) vs a process-local static. Known (08 N6).
- `CACHE.flush_all` at load (`constants.rb:374`): reproduced (`cache.rs:217`).
- `MEMCACHE_OPTIONS[:timeout] = 1` is ignored by Dalli 2.0.5 (`server.rb` `DEFAULTS` has no `:timeout`; the
  socket timeout stays 0.5 s), and Rust uses 0.5 s. Same.
- `QUEST_SEND_SAME_IP_LIMIT` (old M3): now 8 h in Rust, equal.
- `LOGIN_BONUS_ITEM` (old H4): now 148 entries, equal.

## C. Residual gaps

- Inline numeric literals in Ruby method bodies that are not named constants were not swept
  mechanically. I looked at them only where a named constant led there (duel sets, combine, serials, matching,
  quest records, cache TTLs). I listed all 58 Ruby `CACHE.set/add` TTLs against the Rust `cache::set` TTLs.
  Every TTL constant and literal I could pair up is equal (watch 7,200/1, ranking, profound, penalty,
  serial-error 120/1,800, card-info 3,600, data `oa` 300, channel list 120, friend prf 86,400). The cache sites
  that are missing in Rust (`friend_link_get` 300 s, `playing_prf_hash`, the achievement caches) belong to the
  cache rounds (r17/C, 08 N6, M9) and are not re-reported.
- Regex constants (`Feat::COND_*`, `COND_PTN`) were compared as pattern text only, not for engine semantics.
- The deployment's real `locale_constants.rb` cannot be checked. I assumed it equals `_sb`, which is what
  `switch_resorce.rb` produces. Other locale variants (`_en`, `_tcn`, ...) are not in the repo.
- `Time.new(...)` constants depend on the server time zone in both implementations. Rust's
  `local_to_utc(...).earliest()` and Ruby's `Time.new` could disagree only for a DST-ambiguous or nonexistent
  local time, and none of the fixed dates is one in JST or UTC.

## Coverage stats

- Ruby constants loaded with the real server load path: **1,750**. Redefinitions: **0**.
- Matched to a Rust named const or compiled-in JSON: **1,288**. Value differences: **0**. Form-only: 6
  (USE_DB_TYPE, EVENT_ITEM_FULL_CHECK_IDS, 3 present-hash→tuple, ONE_DAY_SALE_CHECK_AT string).
  Int→f64: 2 (F5).
- Unmatched: **462** = 205 unreferenced (dead) + 257 referenced, all 257 triaged (122 inline-equal, 6 via JSON,
  103 dead or flag-off, 9 infrastructure, 8 no-op timers, 5 load-time, 4 regex; 0 untriaged).
- Rust const/static items: **1,474** (1,254 equal, 2 form, 8 evaluated by hand, 210 Rust-only, all classified).
- Tables: 8/8 dumpers re-run identical; weapon 253/253, item 450/450, schema 73/73, JSON keys 334 + 6 lists.
- Findings: high 0, medium 0, low 4 (F1-F4, all unreachable or config-only), info 1 (F5).
