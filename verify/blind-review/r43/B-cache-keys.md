# Round 43 B: memcached keys shared across servers

- Ruby source: app/server. Rust source: R = server-rs/crates/unlight-server/src.
- Read only. I followed the blindness rules and ignored parity claims in Rust comments.
- Earlier cache work, used only to avoid repeats: r3/scripts-caches.md (S1-S12), r10/C-engine-cache.md, r17/C-cache.md (N1, N2).

## Method

- **Ruby enumeration.** I grepped app/server for:
  - `CACHE.` (133 lines);
  - `cache_store.` (about 120 lines);
  - `plugin :caching` (46 models);
  - `Dalli`, `fetch`, `add`, `incr`, `decr`.
- **Rust enumeration.** I grepped R for `cache::get/set/delete/flush_all` (185 lines) and `model_cache::*`.
- **Library behaviour, run rather than recalled.** I ran Ruby 2.7.8 with the unpacked gems (scratchpad/gemhome: dalli-2.0.5, sequel-4.49.0, sqlite3-1.3.13) against a real `memcached` on port 11299. The scripts are in scratchpad/r43b/t1-t5.
- **Dalli and Sequel facts confirmed by running them:**
  - **Reads.** `get` returns nil both for a miss and for a stored nil. A stored `false` comes back as `false`.
  - **`fetch`.** It re-runs its block when the stored value is nil.
  - **Unused operations.** Nothing in app/server calls `fetch`, `add`, `incr` or `decr`, so only get, set, delete and flush matter.
  - **Float TTLs.** `pack('N')` truncates them: 5400.7 gives 5400, -1.5 gives 4294967295, -3600.0 gives 4294963696. Rust's `f as i64 as u32` gives the same values (t5.rs).
  - **Key length.** Dalli checks `key.length > 250` after adding the namespace. Packet strings are ASCII-8BIT, so for client-built keys length equals bytesize, which matches Rust's byte check (`cache.rs check_key`).
  - **Values that cannot be marshalled.** `Marshal.dump` fails ("can't dump anonymous class") only for a model whose `@this` is set: a freshly created record, or one after `refresh`. Dalli then logs the error and `set` returns false without raising. After an update `save` or `save_changes`, the object marshals again. Every Ruby site that caches a model object checks out:
    - `cpu_player` and `prf_owner`: `create`, then `ret.save`, so `@this` is cleared;
    - `achi_check_inv`: set only after a `save_changes` that wrote.
  - **Oversized values.** Dalli raises `Dalli::DalliError "Value too large ..."` when the marshalled value is over 1,048,576 bytes. `Server#request` re-raises DalliError, so the caller sees the exception. Rust bails at the same limit on its JSON body (`cache.rs:258`).

## (A) Every key, with writers, readers and verdict

Notes on the table:
- "W" means writer and "R" means reader.
- Servers are named by their Ruby controller.
- TTL 0 means no expiry (Ruby passes no TTL, so Dalli sends 0).
- "same" means: byte-identical key (namespace `unlight:`, and nil interpolated as `""` wherever it can occur), the same TTL, the same writer and reader servers, a reader that decodes what the writer stores, and the same handling of nil, false and a missing entry.

| Key | W (servers) | R (servers) | TTL | Ruby value | Rust site | Verdict |
|---|---|---|---|---|---|---|
| `Unlight::<Model>:<pk>` (Sequel caching, 46 models) | any server on a pk miss; `before_update`/`delete` deletes | any `Model[pk]` / many_to_one | 3600 (1200 CharaCardStory, TotalCharaVoteRanking) | model | model_cache.rs:141-240 (row as a JSON object; `"5"` and `5` share one key; nil pk reads nothing) | same |
| `cpu_player` | Game/Quest/Match via `Player.get_cpu_player`; script delete_all_cpu_data | same | 0 | Player | duel_load.rs:461-479, scripts.rs:130-152 (both store the id as an int) | same (the create branch is known, r10 N1) |
| `prf_owner` | Raid/GlobalChat (auto vortex) | same | 0 | Player | player.rs:300-327 | same (stale snapshot known, S6) |
| `#{uid}}` (MatchLog uid→id) | Match (`create_room`/`set_cache`); Match `delete_cache` sets nil | Game, Watch `get_cache` | 0 | Integer / nil | match_log.rs:46,124,161-175 | same (a stored null reads as a miss, as Dalli does) |
| `watch_duel:#{uid}` | Game (`new_record`; `clear_duel_data` sets nil, TTL 1) | Watch `cs_watch_start`; Game finish (`get_cache_duel_data`) | 7200 / 1 | `{pl_id, foe_id}` / nil | watch_duel.rs:39-49,97; watch.rs:1489-1495 | same (the reader reads the same `pl_id`/`foe_id` fields) |
| `watch_duel_command:#{uid}` | Game (every command, finish, abort; cleared with nil, TTL 1) | Watch reader (`get_next_act_command`) | 7200 / 1 | Array of `{func, args}` | watch_duel.rs:73,102; watch.rs:885 | same (the size limit is a residual gap, as in r17) |
| `penalty_id:#{uid}` | Game abort (600 s); zero-turn penalty (3 days) | Match (6 reads) | 600 / 259200 | true | game.rs:1163,1210,1271; matching.rs:347 | same (role nil counts as non-admin in both) |
| `zero_turn_cut_cnt_player_id:#{uid}` | Game | Game | 604800, re-set on every write | Integer (0 kept) | game.rs:1158-1167 | same |
| `quickmatch_pair:#{a},#{b}` | Match | Match | 28800 | true | matching.rs:1427-1486 | same (`DUEL_IP_CHECK` is false in the sb locale, so leaving out `ip_check` changes nothing) |
| `update_card_inventory_info_#{pid}`, `update_slot_card_inventory_info_#{pid}` | Lobby | Lobby (`cs_inventory_update_check`) | 3600; deleted when done | true | lobby.rs:107-132 | same |
| `serial_error:#{uid}`, `collabo_serial_error:#{uid}` | Lobby | Lobby | 120 for the first error, then 1800 | Integer | lobby.rs:135-156 | same (`@uid` starts at 0 in both, ulserver.rb:38) |
| `oa#{id}` | Data | Data | 300 | Array | data.rs:319-331; social.rs:235-250 | same (from_json accepts nulls, so no cached entry is treated as a miss) |
| `channel_list_info_#{st}` | Data | Data | 120 | Array(19) | data.rs:376-386 | same (nil st gives `""`) |
| `global_chat_help_list:#{key}` | GlobalChat | GlobalChat | 864000 | String | global_chat.rs:80-91 | same |
| `quest_sent_ip_check:#{a_id}` | Lobby/Quest (send quest) | same | 28800 | true | live_avatar_quest.rs:1475 | same |
| `quest_log:#{id}` | Quest/Lobby `to_text` | same | 0 | String | live_avatar_quest.rs:498-524 | same (UTC timestamps, as with Sequel.default_timezone = :utc) |
| `region:#{reg}` | Quest/Lobby | same | 0 | Array of id | quest.rs:1095-1117 | same |
| `shop_type:#{shop}` | Lobby | Lobby | 0 | Array | live_avatar_items.rs:60-73 | same |
| `real_mone_item_sale_list:` | Lobby | Lobby | 0 | Array | live_avatar_money.rs:62-67 | same |
| `*Version` (Dialogue, CharaCardStory) | Data | Data | 0 | Integer | model.rs:30-40 | same |
| `weapon_card:restricrt:`, `weapon_card:passive_id:`, `equip_card:restricrt:`, `event_card:restricrt:`, `CharaCard:color_num:` | every duel/combine server | same | 0 | Array / Integer | card_cache.rs | same |
| `combine_case:cond:#{id}` | Lobby (combine) | Lobby | 0 | Array | combine.rs:886-908 | same |
| `achi_new_list#{clear_id}` | every server that runs achievement checks | same | 0 | Array of Achievement | achievement.rs:850-872 | same (Marshal 2-4 KB, JSON 3-6 KB on sb data, so neither nears 1 MB) |
| `selectable_items#{id}` | Lobby | Lobby | 0 | Array | achievement.rs:979-983 | same |
| `achi_check_inv:#{a_id}_#{ach}` | any server (`event_point_check`) | any (`event_point_cnt_check`) | 0 | AchievementInventory | achievement.rs:1122-1128,1966-1980 | same (cached progress is never nil, because `+=` would have raised first) |
| `achi_end_at_list`, `wc_mat_add_prm_*`, `CharaCardRequirementVersion` | – | – | – | – | none | dead in Ruby |
| `prf_#{id}_buffs` | Raid (set, unset, update, reset) | Raid (every player in the vortex) | `ttl.to_f*3600`, truncated; reset sets nil, TTL 1 | Hash id → `{value, turn, limit}` | profound.rs:354-371,645-711; raid.rs:258-285 | same (a nil `:limit` raises in both) |
| `profound_btl_fin_notice_#{prf_id}` | Raid/RaidData | same (appends each avatar's rank and re-sets) | 259200 | Array of Hash | profound.rs:1397-1463 | same (the ranks pile up as in Ruby) |
| `prf_#{prf_id}_ranking:{all, all_id, all_id_before, arrow}`, `prf_#{id}_ranking:#{st}_#{en}_str`, `profound_get_treasure_rank_#{id}[_avatar_id]` | Raid, RaidData, RaidRank | same | 60 / 86400 | **all: Array of ProfoundInventory**; others Array / String / Hash | profound.rs:1466-1760 | **DIFF R43B-1** (the `all` value size); everything else same |
| `prf_log_nowdmg_#{a_id}_#{prf_id}`, `prf_log_chara_ranking_#{prf_id}` | Raid | Raid | 7200 | Integer / Array | profound.rs:1839-1968 | same |
| `prf_comment_#{prf_id}` | RaidChat | RaidChat | 10, re-set on every read | Array of Hash | profound.rs:2020-2064 | same |
| `profound_max_ttl`, `prf_level_#{lv}_treasure_list` | Raid/RaidData | same | 2592000 / 86400 | Float / Array | profound.rs:219-281 | same |
| `get_friend_prf:#{av_id}` | Raid/RaidData | none | 86400 | Array | live_avatar_profound.rs:368-376 | known r17 N1 |
| `playing_prf_hash` | none (only re-set after a hit) | Raid/RaidData | – | – | live_avatar_profound.rs:334,568 | same (never written, so the branch is dead; `PRF_PLAYING_HASH_CACHE_TTL` is undefined in Ruby anyway) |
| `friend_link_get:#{pid}` | none (the `unless` line means it is never set); deleted on link changes | Lobby/Raid | – | – | social.rs:394-406, profound.rs:809 | same |
| `total_{duel,quest,frog,chara_vote}_ranking:{all, all_id, all_id_before, arrow}_#{st}`, `..._str` | Data (reads), Game/Quest/Lobby (`update_ranking` → `all_cache_delete`), every process at boot (`initialize_ranking`) | Data | 300 / 86400 | Array of model / Array / String | ranking.rs:40-262; live_avatar_items.rs:755-860 | same (1000 rows of about 120 B is about 120 KB, so no size risk) |
| `weekly_{duel,quest}_ranking:{all, all_id, arrow}_#{st}`, `#{a_id}_#{st}`, `_str` | Data; script update_ranking | Data, script | 300 / 0 | Array / model / nil | ranking.rs:380-482, ranking_update.rs:99-244 | same (the shape of all_id written by ranking.rs is what ranking_update.rs reads) |
| `percent_cash_*` | every process at boot | none | 0 | Hash | ranking.rs:259 | known S5 |
| flush_all | every Ruby process at constants load, scripts included | – | – | – | main.rs:83, unlight-admin | same (one process per service, flushed at boot as in Ruby) |

Cross-server timing:
- I traced each pattern where one server deletes or nils a key and another reads it inside the TTL. The cases are:
  - MatchLog `delete_cache` followed by a Game `get_cache`;
  - `clear_duel_data` (nil, TTL 1) followed by a Watch read;
  - ranking `all_cache_delete` followed by a Data read;
  - `set_damage` deleting the chara ranking.
- **Result:** in each case Rust reads an absent entry or a JSON null as a miss, and Dalli returns nil in the same situations, so every case comes out the same.
- **Rust-to-Rust shapes:** for every key that two different Rust functions read or write, I checked that the JSON written is the JSON read:
  - `cpu_player`
  - `penalty_id`
  - `weekly_duel_ranking:all_id_`
  - the profound ranking ids
  - `prf_log_*`
  - `watch_duel*`

  They agree.

## (B) Findings

### R43B-1 - MEDIUM (reachable only with a very large vortex) - CONFIRMED library behaviour, LIKELY reachability: a vortex with roughly 8,900 or more ranked members breaks every ranking path in Ruby, but works in Rust

**Ruby**, app/server/src/model/profound_inventory.rb:502-508. The cached `all` entry is the full list of ProfoundInventory model objects:

```ruby
def get_dmg_ranking(st_i=0, end_i=99, cache=true)
  ...
  unless ret
    ret = get_score_filter(self.profound_id).all
    rank_cache_set( @ranking_all, ret, PRF_RANKING_CACHE_TTL)   # CACHE.set(key, [ProfoundInventory...], 60)
```

**Rust**, R/db/profound.rs:1530-1532 and :922. It stores only `[avatar_id, score]` pairs:

```rust
let r = self.score_list(pool).await?;
self.rank_cache_set(pool, &self.rkey("all"), &pairs_json(&r), PRF_RANKING_CACHE_TTL).await?;
// fn pairs_json(l) -> Value::Array(l.iter().map(|(a, b)| json!([a, b])).collect())
```

**Measured** (scratchpad/r43b/t4.rb: Sequel 4.49 model with the profound_inventories schema, Dalli 2.0.5, real memcached):
- Marshal costs about 118.6 bytes per inventory.
- 8,800 rows give 1,044,134 bytes, and `set` returns true.
- 9,000 rows give 1,067,934 bytes, and `set` raises:
  ```
  [:raised, Dalli::DalliError, "Value too large, memcached can only store 1048576 bytes per key [key: unlight:prf_5_ranking:all, size: 1067934]"]
  ```
- The same 9,000 rows as Rust JSON pairs are about 130 KB, well under the limit.

**Reachability:**
- 247 of the 625 sb ProfoundDatas rows have `member_limit` 9999 (counted from data/csv/sb/ProfoundDatas.csv).
- That limit allows that many inventories in one vortex.
- Only inventories whose state is neither FAILED nor GIVE_UP count.
- Auto-created vortices are broadcast to all online players through the GlobalChat help list, so a big event vortex is the realistic case.

**Scenario:** an event vortex (`member_limit` 9999) holds 9,000 active ProfoundInventory rows and the 60-second `prf_N_ranking:all` entry is absent. The entry is always absent here, because Ruby can never store it.
- **Ruby:** every call that reaches `init_ranking` or `get_dmg_ranking` raises `Dalli::DalliError`:
  - joining the vortex: avatar.rb:2046, after the new inventory row is already INSERTed;
  - starting a boss battle: avatar.rb:2207, before `update_score` and AP use;
  - the reward check: avatar.rb:2751, before `get_reward`, so no rewards are paid and no notices are written;
  - the RaidData and RaidRank ranking lists: raid_data_controller.rb:148, raid_rank_controller.rb:13;
  - `give_up`: profound_inventory.rb:225.
- **Rust:** all of these succeed and send their packets, DB writes and rewards.
- **Observable result:**
  - Ruby: the error path, no ranking list packet and no reward items.
  - Rust: the normal ranking list packet, AP use, score update and reward items.

**Confidence:** the library behaviour and the size are CONFIRMED by running them. Reachability needs about 8,900 participants in one vortex: possible under the shipped `member_limit`, but only on a large population, so LIKELY.

No other key stores a value whose Ruby Marshal size and Rust JSON size fall on opposite sides of 1 MB:
- total rankings: at most 1000 rows, about 120 KB;
- weekly rankings: at most 100 rows;
- achievement lists: under 6 KB;
- sale list: one value per item from a 250 KB CSV;
- comments: at most 100.

### Checked and not reported

- **Model values that cannot be marshalled** (`@this` set after create/refresh, so Dalli logs and `set` returns false). No Ruby cache site stores such an object:
  - `cpu_player` and `prf_owner` call `ret.save` after `create`;
  - `achi_check_inv` stores only after a `save_changes` that wrote (`add_point > 0`);
  - pk lookups store fresh rows.
- **Float TTLs** (profound buffs `ttl.to_f*3600`, negative and very large values): identical wire TTL (t5).
- **Stored `false`** never occurs. **Stored `0`** (zero-turn counter, `profound_max_ttl` 0.0) is truthy in Ruby, and Rust treats it as a hit.
- **Key-length checks:** chars equal bytes for packet strings. Keys built from UTF-8 DB strings (names) do not exist.

## (C) Residual gaps

- The size of `watch_duel_command` (JSON against Marshal for a very long duel) was not measured. This is carried over from r17.
- No live mixed Ruby/Rust run; known S6.
- The SQLite fallback cache (`UNLIGHT_MEMCACHE=sqlite`) and its expiry rounding were not reviewed. It is not the default and Ruby has nothing like it.
- Reachability of R43B-1 depends on live player population; no production data was available.

## Coverage stats

- **Ruby cache call lines:** about 253 (`CACHE.*` plus `cache_store.*`) and 46 `plugin :caching` models, grouped into the 38 key families in (A). All were mapped:
  - 35 same;
  - 1 new DIFF (R43B-1);
  - 2 known (r17 N1, S5);
  - 3 dead.
- **Rust cache call lines:** 185 of 185 attributed to a Ruby key.
- **New findings:** 0 high, 1 medium (R43B-1), 0 low.
