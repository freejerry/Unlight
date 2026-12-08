# Round 4 recheck, area D: duel engine, feats, achievements, scripts, cache format

Commit compared: `rb` = fec02d6, against 38c8a2a, which rounds 2 and 3 reviewed.

R = server-rs/crates/unlight-server/src.

Blindness rules followed. I did not read tests, fixtures, tools/compare, READMEs, commit messages or memory. I ignored parity comments in the code.

Every hunk of `git diff 38c8a2a rb` was read for these files:
- rule/entrant.rs, rule/deck.rs, rule/duel.rs, rule/feats.rs, rule/feats3.rs, rule/live.rs, rule/mod.rs
- db/achievement.rs, scripts.rs, and db/cache.rs (the set path only)

I also looked at these where they bear on round-3 statuses:
- db/model_cache.rs, db/match_log.rs and bin/ulserver
- the callers `regist.rs:161` and `db::avatar_validate`

## (A) Status of earlier findings

### r2/12-duel-ai.md
| # | Status | Note |
|---|---|---|
| 12-F6, F9, F10, F11/F11b, F12, F13, F14, F16, F17; 13-F2, 13-F5 | STILL OPEN (low / unreachable) | Code unchanged. |
| N1: weapon arrays indexed with the chara-count index for a negative `current_chara_card_no` | **FIXED** | See note N1 below the table. |
| N2: `append_joker_card` find with a nil in the deck | **FIXED** | deck.rs:433-439 `position(... c.expect(..joker?..))` short-circuits like `find`: a nil before the first joker raises, and a nil after it does not. The draw_low_cards side note is also fixed. With border>0, Rust now shuffles a clone of the whole deck (nils included, same length, so the RNG use is the same) and then panics on a nil, as `shuffle.select` does. With border<=0, it panics on any nil, as `sort_by` evaluates every key. |
| N3: `Feat#caption` live instead of boot `@@condition_str_set` | **FIXED** | feats.rs:80 and feats3.rs:267 use `live::boot_caption` (live.rs:155). That is the boot master's caption, and it panics on a feat missing at boot or a NULL caption (feat.rs:68), like `nil.include?`. Order is kept: the live `Feat[fid]` lookup first (missing → raise), then the boot caption, then the live `feat_no`. |
| N4: master-data edges | **PARTLY FIXED** | See note N4 below the table. |

**N1 in detail.** The fix is in entrant.rs:155-179 (`rget`/`rref`/`rset`) and entrant.rs:232-349.
- Each array is now read with Ruby index rules on its own length:
  - `weapon_cards` always has the deck's 3 slots (duel_load.rs:321; 1 slot in 1VS1).
  - `wb` (the 8 `@sword_ap…` arrays) is filled with `rset(s)` for charas whose slot is present. Slots are `Some(vec![])` when empty, matching Ruby's truthy `[]`.
  - `weapon_passives` is filled only for a slot with at least one weapon, and a nil passive still extends the array, like Ruby's assignment.
  - `default_weapon_bonus` behaves like a Hash: a negative index gives nil and raises.
- Checked against entrant.rb:75-113, 226-357:
  - `weapon_bonus`, `has_weapon` (`blank?`), `has_weapon_status` (`nil != 0` is true)
  - `set_dummy_weapon`, `reset_current_weapon_bonus` (bonus arrays first, then `@weapon_cards[cur]=nil`; IndexError text for a too-small negative index)
  - `reset/set_current_default_weapon_bonus` (Hash nil → `nil[0]` raises)
  - `add_current_weapon_bonus` (nil → `+` raises), `battle_point_calc`/`get_effective_weapon_status` (`if @sword_ap[cur]`), `current_weapon_bonus_at`
  - the chara_change return value (entrant.rb:649 → entrant.rs:989 `weapon_bonus_at(raw)`), `weapon_bonuses`, `unknown_weapon_bonuses`
- Ruby's `reset_current_default_weapon_bonus` does `[0][0,7] = [0]*8`, which grows the array to 10 elements. The following multi-assignment still takes eight zeros, so Rust's `[0;8]` gives the same result.
- Phantomas (chara_card.rb:21105-21200 vs feats3.rs:425-490): same order of resets and raises, the same `shuffle[0]`, and the same up_list order.

**N4 in detail.** Two parts:
- Fixed: `fillers()` now returns `Option<EcRow>` with a nil entry when there is no filler and no EventCard 1 (mod.rs:243-250). The panic comes only when a filler is drawn (duel.rs:143/152), not at every duel.
  - Residual, unobservable: Rust panics before Entrant/Deck creation. Ruby raises later, inside `EventDeck.create_decks`, after `Deck.new` has shuffled. Only the shared random-seeded RNG stream differs.
- Still open: live.rs `ec_of`/`ac_of`/`ac_refresh` read NULLs as 0. That code is unchanged.

### r2/14-feats.md
| # | Status |
|---|---|
| 14-F2, 14-F6/17-F5, 15-F4, 15-F5, 16-F5, 16-F6, 17-F3, 17-F6 | STILL OPEN (low / unreachable / cosmetic). feats1.rs, feats2.rs, passives.rs and traps.rs are unchanged; feats3.rs changed only in the two hunks above. |
| N1: caption read from the live row | **FIXED** (same as 12-N3). |

### r2/18-achievement-scripts.md
| # | Status | Note |
|---|---|---|
| F5, F9, F15 | STILL OPEN (unreachable) | unchanged (achievement.rs:124, :319, :1619, :1797) |
| F7: halloween / deck check read the DB, not the cached association | STILL OPEN (low) | unchanged |
| F8: `chara_card_deck_check` card list | **FIXED** | See note F8 below the table. |
| F10: missing SERVER_LOG lines | STILL OPEN (low) | |
| F17: `ruby_to_i` `0d` prefix and Bignum | STILL OPEN (low) | achievement.rs:162 unchanged |
| F21: reset_model prompt | STILL OPEN (text only) | |
| N1: `item_calc_check` refreshes | **FIXED** | achievement.rs:1508 `item_count_no_refresh`, which is `item_count(i,false)`. |
| N2: `delete_all_cpu_data` does not set `cpu_player` with 2+ CPUs | **FIXED** | scripts.rs:143 sets the id with ttl 0, the same form `duel_load::cpu_player_id` reads. |
| N3: nil-progress residuals | **FIXED** | See note N3 below the table. |
| N4: bp_ranking weapon id text | **FIXED**, with a new residual | See D2. |
| N5: script saves skip Avatar validation | **FIXED** | See note N5 below the table. |
| N6: `reload_inv` on a deleted row | STILL OPEN (unreachable) | |
| N7: `ensure_models` transaction | STILL OPEN (unreachable) | |

**F8 in detail.** achievement.rs:1536-1553 now bails on a nil position when there are 2 or more inventories (the `positon=` typo, chara_card_deck.rb:70-83), and goes through `deck_cards_of`, which drops missing CharaCards and uses the rescue path. The same fix is in `get_own_vanguard_card_id` (:1943-1953). Residual: Ruby's unstable `sort` vs Rust `ORDER BY position, id` for equal positions, which is the project-wide stability note.

**N3 in detail.**
- event_point_check in the progress-update path: achievement.rs:1370-1374 raises on nil `progress` before the cache write, as `inv.progress += point` does.
- `progress_inheriting`: achievement.rs:935-945 copies nil and saves only when the value changed, like `save_changes`.

**N5 in detail.** `extend` on avatars (scripts.rs:47-52), the BP reset (:507-509) and `set_gems` (achievement.rs:2089) now call `avatar_validate` (db/mod.rs:233). That is `uniqueness_of :name`: skipped for a nil name; 0 rows, or 1 row that is self, passes; it includes the UTF-8 quote check. I checked it against Sequel 4.49 `validates_uniqueness_of`. It runs only when the column changed, as Sequel's `save_changes` does (`modified?`). Only Avatar and Player have validations, so the other script tables need none.

### r3/feat-events-traps.md
| # | Status |
|---|---|
| B1: Raul trap-chase nil guard | STILL OPEN (unreachable). traps.rs unchanged. |
| R2: transform_of_fire 1VS1 | STILL OPEN (unreachable). |

### r3/scripts-caches.md
| # | Status | Note |
|---|---|---|
| S1: BP reset skips NULL point rows | **FIXED** | See note S1 below the table. |
| S2: MatchLog model cache fails on non-UTF-8 | **FIXED** | model_cache.rs:174 decodes TEXT through `RawText` (rawstr) instead of `String`. I did not re-trace the game/watch callers. |
| S3: process control | **PARTLY FIXED** | See note S3 below the table. |
| S4, S5, S6, S7, S9, S10, S12 | STILL OPEN (low) | unchanged. For S6 (cache value format) see the new D1. |
| S8: import_csv header trailing empties | **FIXED** | scripts.rs:761-764 pops trailing empty labels, which also gives `[]` for an empty header like Ruby `"".split(",")`. |
| S11: delete_all_cpu_data without a transaction | **FIXED** | scripts.rs:161-184: one `pool.begin()` per deck around the before_destroy moves and the DELETE. |

**S1 in detail.** scripts.rs:499-525 now reads every row (`WHERE (1 AND server_type = 0)` and `WHERE 1`). It skips `point == 1500` (no `save_changes` write) and writes NULL rows.

**S3 in detail.**
- Fixed: `ulserver stop` now sends TERM, waits up to 20 s and then sends KILL, like Daemons.
- Still open: stop_all covers 13 servers vs Ruby's 10, the log_output and SERVER_LOG destinations differ, and `run`/`zap` are missing.

## (B) New findings in the changed code

### D1 (low, CONFIRMED): oversized cache value: Dalli 2.0.x raises, Rust now warns and continues
- Ruby: Gemfile `gem 'dalli', '~>2.0.2'`. In Dalli 2.0.5, server.rb:293 `serialize` does:
  ```ruby
  raise Dalli::DalliError, "Value too large, memcached can only store #{@options[:value_max_bytes]} bytes per key ..." if value.bytesize > @options[:value_max_bytes]
  ```
  `Server#request` re-raises `DalliError`, and `Client#perform` retries only `NetworkError`. So `CACHE.set` with a value over 1 MB raises into the caller. That aborts the request, and also a model-cache `cache_set`, which `ignore_exceptions` does not cover.
- Rust R/db/cache.rs:222-228 (new):
  ```rust
  if body.len() > 1024 * 1024 {
      tracing::warn!("Value for {key} over max size: ...");
      return Ok(());
  }
  ```
  This is the warn-and-return-false `guard_max_value` behaviour of later Dalli versions (2.7+). Dalli 2.0.x does not have it.
- Trigger: any `cache::set` with a value whose serialisation exceeds 1 MB. Ruby raises; Rust skips the store and continues.
  - The sizes being compared also differ: Ruby measures the Marshal dump and Rust measures the JSON. That part is old S6.
  - In practice this needs a very large list, for example a huge `achi_new_list` or ranking cache. It is rare.
- The SQLite cache fallback still has no limit (unchanged).

### D2 (low, CONFIRMED; operator input only): bp_ranking_reward `ruby_integer` reads leading-zero input as decimal where `Integer()` reads octal
- Ruby: `get_slot_card(SCT_WEAPON, val)` → `i.card_id = val` → Sequel 4.49 database/misc.rb:513:
  ```ruby
  (value.is_a?(String) && value =~ /\A0+(\d)/) ? Integer(value, 10) : Integer(value)
  ```
  The base-10 branch is taken only when the string *starts* with `0`. Whitespace or a sign before the zero sends it to `Integer(value)`, which detects the base: `" 010"` → 8, `"+010"` → 8, `" 08"` → ArgumentError → `Sequel::InvalidValue`.
- Rust R/scripts.rs:877-890 `ruby_integer` trims and parses decimal: `" 010"` → 10, `"+010"` → 10, `" 08"` → 8.
- The new SQL gate (scripts.rs:413, `WHERE id = ?` with the text) behaves like Ruby's `WeaponCard[val]`. SQLite's affinity reads `" 010"` and `"+010"` as 10, so both sides get past the check for weapon 10.
- Scenario: the operator types ` 010` (leading space) or `+010` for weapon id 10.
  - Ruby gives every top-N avatar a slot inventory with `card_id = 8`.
  - Rust gives `card_id = 10`.
  - With ` 08`/` 09`, Ruby aborts the script at the first avatar and Rust grants weapon 8/9.
- `0x…`, `0b…` and `_` forms cannot get past the SQLite gate, so they are unreachable.
- Related, low: the gate SELECT reads `weapon_cards` directly. Ruby's `WeaponCard[val]` goes through the caching plugin, with key `Unlight::WeaponCard:#{val}` (the raw text). A row deleted within the 1 h TTL still passes in Ruby. Ruby also stores junk keys such as `...: 5005`. This is the S7 pattern.

### D3 (low, CONFIRMED; malformed apology data only): get_apology_items TG_OWN_CARD with no count field
- Ruby avatar.rb:4665 `get_treasures(i[0],i[1],i[3],i[2])` → avatar.rb:2282-2284 `get_own_card(id, nil)`. When the own card is found, avatar.rb:2306-2307 `unless own_card.nil?; num.times` raises NoMethodError (`nil.times`). The apology date's notice is not written, the body is not cleared, and the request fails.
- Rust achievement.rs:2368-2383: the new nil-count guard covers CHARA_CARD, SLOT_CARD, AVATAR_ITEM, AVATAR_PART and GEM, but not TG_OWN_CARD. `get_treasures(.., g(2).unwrap_or(0), ..)` then runs `get_own_card(lv, 0)`, which grants nothing, writes the notice and clears the body (:2387-2402).
  - Also, for a 1-field item, `lv` is `0` where Ruby filters `level IS NULL`. Neither normally matches a card.
- Trigger: an avatar_apologies body item `6/<lv>` (genre 6 = TG_OWN_CARD with no count) for an avatar whose vanguard has a card at that level.

### D4 (low, cosmetic): unsaved-avatar invite path always UPDATEs the inherited progress
- Ruby (invite_succeed → `Avatar.new#achievement_check` → check_new_achievement → achievement_inventory.rb:115-121) has `self.progress = prev_ai.progress; save_changes`. After the INSERT, Sequel refreshes the row, so `progress` is the column default 0. An inherited 0 is no change and nothing is written.
- Rust achievement.rs:675-681 `unsaved_avatar_achievement_check` always runs `UPDATE ... SET progress = ?, updated_at = ?` when `get_inheriting_progress() != 0`.
- Effect: only `updated_at` of the new orphan (avatar_id NULL) row differs when the inherited progress is 0. Both sides then raise "Record not found".
- The main path (`progress_inheriting`, :935-945) does compare.
- Minor: Rust takes `get_inheriting_progress` from the cached new-list row, where Ruby reads `new_ai.achievement` (the model cache). These differ only if the achievement row is edited after the list was cached.

### Checked, no difference (changed hunks)
- **`get_new_list`** (achievement.rs:602-626): the prerequisite filter is now `== Some(0) || == Some(a_id)`. That matches `a.prerequisite == 0 || clear_id == a.prerequisite`, where a nil prerequisite is excluded. The old `unwrap_or(0)` admitted nil, so this is a correct fix.
- **`unsaved_avatar_achievement_check`** compared with Sequel 4.49 behaviour. Only the first list entry is processed, because the unsaved avatar's `refresh` raises "Record not found":
  - the association on an unsaved object is `[]` with no query;
  - an unset `level` is nil, so EVENT_DUEL_05 gives `nil >` and raises before the INSERT;
  - INSERT columns: avatar_id NULL, achievement_id, state, end_at only if set, and the stamps;
  - `filter(avatar_id: nil)` is `IS NULL`, and a missing previous row raises.
- **`confirmed_friend_num`** (achievement.rs:1831-1850): `avatar.player` nil raises. `FriendLink::get_link` runs the cache get, and its query always runs because of the bare `unless` with the assignment on the next line. `server_type IS ?` handles nil. TYPE_FRIEND is 1.
- **`get_own_card`** reborn `unlight_charactor_id` with a nil charactor_id raises (chara_card.rb:204-206).
- **`set_gems`** validation (avatar.rb:1533-1536).
- **get_apology_items guards** for CHARA, SLOT, ITEM, PART and GEM (avatar.rb:2249-2286):
  - `gem && id==0` → `id = num`;
  - `nil.times` for CHARA/SLOT/ITEM, and for PART only when not a dupe;
  - `set_gems(nil)` refreshes first, then `+ nil` raises the TypeError.
  - An extra `parts_dupe_check`/refresh when the count is nil and the part is a dupe only re-reads data.
- **delete_all_cpu_data cache key and form; bp reset; extend validation.** See the (A) tables.
- **`boot_caption`.** feat.rb:188-203 builds `@@condition_str_set` only in `initialize_condition_method` at load time. The `__CONDITION__`/`__POW__` substitutions cannot add a `[攻撃:` marker.

## (C) Coverage
- Changed hunks reviewed: all hunks in my 10 files, 100%.
  - entrant.rs: 9 hunks. deck.rs: 2. duel.rs: 2. feats.rs: 1. feats3.rs: 2. live.rs: 1. mod.rs: 1.
  - achievement.rs: 11. scripts.rs: 6. cache.rs: 1.
- Ruby defs re-compared for those hunks (34): entrant.rb initialize, weapon_bonus, add/adjust/reset/set/has*/dummy/current*/weapon_bonuses/weapon_passives*/unknown_weapon_bonuses, battle_point_calc, get_effective_weapon_status, chara_change return; deck.rb draw_low_cards, get_joker_card, append_joker_card; multi_duel.rb filler loops; event_card.rb filler init; feat.rb initialize_condition_method and caption; chara_card.rb finish_phantomas_feat, get_feats_list_as_for, burning tail; achievement.rb get_new_list, event_point_check, item_calc_check, chara_card_deck_check, get_inheriting_progress, get_end_at; achievement_inventory.rb progress_inheriting; avatar.rb check_new_achievement, achievement_check, get_own_vanguard_card_id, get_own_card, get_treasures, set_gems, parts_dupe_check, get_apology_items, binder, get_slot_card; chara_card_deck.rb cards and cards_id; player.rb get_cpu_player, invite_succeed, confirmed_friend_num; friend_link.rb get_link; chara_card.rb unlight_charactor_id; scripts bp_ranking_reward, extend_limit, extend_sale_limit, delete_all_cpu_data, import_csv_data; Sequel validates_uniqueness_of and typecast_value_integer; Dalli 2.0.5 serialize, request and perform.
- Earlier findings re-checked: 62. That is r2/12 23, r2/14 22, r2/18 28 plus N1-N7, r3 B1+R2, and r3 S1-S12, counting only the ones still open before this round.
  - Newly FIXED this round: 15. These are 12-N1, N2, N3; 14-N1; 18-F8, N1, N2, N3, N4, N5; r3 S1, S2, S8, S11; plus fillers, which is half of 12-N4.
  - PARTLY FIXED: 2 (12-N4, S3).
  - Everything else is STILL OPEN, all low or unreachable.
- New findings: 0 high, 0 medium, 4 low (D1-D4). D1 is an over-correction toward later Dalli behaviour.
