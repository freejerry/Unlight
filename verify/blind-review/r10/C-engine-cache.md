# Round 10 - C: engine + cache whole-file re-read (rb = c0c9197)

## (A) Coverage

All 6 assigned files were read in full, top to bottom, next to their Ruby counterparts.

### rule/live.rs (315 lines)
| Rust fn | Ruby counterpart | Status |
|---|---|---|
| run, lookup | (DB/cache access helper) | same apart from transport; a cache error panics (known class) |
| ac_of, ec_of | ActionCard[] / EventCard[] field reads | known r2-12 (NULL becomes 0), still open |
| ac, ac_rescued, ac_refresh | ActionCard[], deck_with_context rescue, refresh | same / known |
| ec, feat, boot_caption | EventCard[], Feat[] | same / known |
| passive_no | PassiveSkill[pid].passive_skill_no | DIFF N3 (NULL becomes 0) |
| reward | RewardData[step] | same |
| cc_search | reward.rb:586-597 | same (SQL text, bind order) |
| charactor_parent / charactor_name | chara_card.rb:195, Charactor[cid].name | same |
| wild_items | cpu_card_data.rb:180 treasure_items; monster_treasure_inventory.rb:50-68 | known F1a/b/c, still open |
| chara_card | change_current_chara_card(20011) path | see E1 |

### rule/entrant.rs (1311 lines) vs rule/entrant.rb (2008 lines)

All of the following are **same**:

- initialize / create_entrant
- weapon_bonus, weapon_bonuses, unknown_weapon_bonuses
- has_weapon, has_weapon_status, set_dummy_weapon
- reset_default_weapon_bonus / set_default_weapon_bonus (the `[0,7]=` quirk has no observable effect)
- add_current_weapon_bonus and its adjust
- battle_point_calc, get_move_table_point (+ focus point), get_table_max_value
- point_check, point_check_silence
- cards_max=
- card_replace (reject!/uniq! with Sequel eql? semantics)
- move_card_add/remove, battle_card_add/remove/rotate, card_rotate, card_lock, clear_card_locks
- move, chara_change (except the missing log: N4), the *_done actions
- damaged, party_damaged, healed, party_healed, hit_point_changed
- dealed, use_action_card, discard, discard_table
- battle_phase_init, move_phase_init
- special_message
- bp_calc / dp_calc / mp_calc
- update_exp / update_gems (ported in rule/duel.rs:449-479)

### db/duel_load.rs (748 lines)

| Rust fn | Ruby counterpart | Status |
|---|---|---|
| load_master | — | same |
| chara_card | — | same; offline only |
| cc_row | — | NULL edges known |
| deck_card_ids / deck_cards | chara_card_deck.rb:63-170 | known F7b (COALESCE, no positon raise) |
| weapon_effect | weapon_card.rb:166, 450-481 | same |
| load_deck | multi_duel.rb:25-145 | same, including mixed-nil position raise, alive check, exp nil bail, shared ai |
| cpu_avatar_id / cpu_player_id | player.rb:121-136, 350-361 | DIFF N1 (with initialize_cpu_decks) |
| ai_init | ai.rb:24-41 | same |
| cpu_deck_id | chara_card_deck.rb:243-251 | known 07-F8 (allocation parsing), plus N1 |
| ruby_split, cpu_slot_ids | — | same |
| deck_cards_id | — | same (positon raise kept) |
| deck_slot_ids | chara_card_deck.rb:174-215 | DIFF N2 |
| complete_destroy | chara_card_deck.rb | same |
| initialize_cpu_decks | chara_card_deck.rb:254-300 | DIFF N1 |
| CPU_DECK table | cpu_card_data.rb:95-131 | same |
| cpu_deck_inventories, cpu_deck_card_inventories | card_inventory.rb:61; chara_card_slot_inventory.rb:182-224, 343, 757-814 | same |
| wild_items fallback | — | known F1 |

### db/model_cache.rs (247 lines)

Compared against sequel-4.49.0 plugins/caching.rb. **Same**:

- key format `Model:pk`
- TTL 3600, with 1200 for CharaCardStory and TotalCharaVoteRanking
- ignore_exceptions applies to get and delete, not set; MatchLog has no ignore
- before_update and destroy invalidate the key
- Model[nil] returns nil
- the 46-model list matches

### db/cache.rs (300 lines)

Dalli 2.0.5 emulation: get, set, delete, flush_all (boot flush per constants.rb:374), key validation, and "Not found" treated as a miss. **Same**, apart from the known S6 (JSON vs Marshal) and the byte-vs-character key-length check.

### db/profound.rs (2073 lines; the in-file tests module was not read)

**ProfoundData:** get, ttl_secs, get_max_ttl, boss data/name/max_hp, level treasure list. Same. `ruby_to_f` does not parse exponents or the leading "." form. That is unreachable with the shipped ttl values.

**Profound:** all same apart from E3 and the known nil edges. Methods:

- get, find_by_hash, get_playing_prf, refresh, p_data, make_profound_hash
- search_profound, get_new_profound, battle, finish
- is_finished, is_vanished, vanish, is_defeat
- set_losstime, set_defeat_avatar_id, param_view_start_damage, get_treasure_list
- boss buff get/set/unset/reset/update, check_non_limit_buff
- change_copy_type, change_set_defeat_reward, member_limit

**AvatarBrief / get_friend_avatar_ids / friend_links:** same (the Ruby `unless` newline quirk is kept).

**ProfoundInventory:** all methods, save_changes, and the ranking set. Same apart from E2 and E4 and the known nil-score / nil-rank items. Ranking methods:

- init_ranking, score_list, get_dmg_ranking, get_arrow_set, get_order_ranking_id, create_arrow
- all_cache_delete, get_ranking_str, last_ranking
- get_self_rank, get_treasure_rank, get_avatar_treasure_rank

**ProfoundLog:** set_damage, get_start_boss_damage, get_all_damage, get_now_damage(_nil), get_profound_damage_log, get_chara_ranking_no_set. Same.

**ProfoundComment:** set_comment (log line missing, N4), get_comment (same).

Constants were checked against common_constants.rb, including SCT_WEAPON/EQUIP/EVENT = 0/1/2 at lines 845-847.

## (B) New findings

### N1 - HIGH (conditional on DB state) - CONFIRMED: Rust servers refuse to start when the CPU player has no avatar; Ruby runs

- **Ruby, chara_card_deck.rb:243-277** (get_cpu_deck / initialize_CPU_deck):
  ```ruby
  Player.get_cpu_player.current_avatar.id
  ```
  - player.rb: `current_avatar` returns an unsaved `Avatar.new` when the player has no avatars, so `.id` is nil.
  - The filter becomes `avatar_id IS NULL`, and `CharaCardDeck.create(avatar_id: nil)` succeeds because no validation stops it.
  - The server boots, and CPU and quest duels use decks with avatar_id NULL.
- **Rust, duel_load.rs** (initialize_cpu_decks, the `None` arm of `cpu_avatar_id`):
  ```rust
  anyhow::bail!("undefined method `charactor_id' for nil:NilClass (no CPU avatar)")
  ```
  - `cpu_deck_id` returns `Ok(None)` when there is no avatar.
  - main.rs:116/127/155/199 call `initialize_cpu_decks(&pool).await?`, so the Quest, Game, Raid and Watch servers exit at startup.
- **Scenario:**
  - A fresh install: no shipped script creates a CPU avatar, because `Avatar.regist("CPU", ...)` raises at `CharaCard[nil].charactor_id`.
  - First boot: both implementations create the CPU player (player.rb:128-130) and both raise.
  - Every later boot: Ruby finds the player, takes the nil-avatar path and runs; Rust bails every time.
  - The same applies when several CPU players exist and the random pick has no avatar.
  - (scripts.rs delete_all_cpu_data handles a missing avatar, so this is not uniform across Rust either.)
- **Confidence:** CONFIRMED by code. Reachability depends on whether operators ever populate a CPU avatar.

### N2 - LOW - CONFIRMED (operator data): duplicate position-sort port is not fixed

- **Rust, duel_load.rs** `deck_slot_ids`:
  ```rust
  rows.sort_by_key(|r| r.0)
  ```
  This accepts a mix of NULL (None) and non-NULL card_position.
- **Ruby, chara_card_deck.rb:174-215** (weapon_cards_id / equip_cards_id / event_cards_id):
  ```ruby
  sort{ |a,b| a.card_position <=> b.card_position }
  ```
  `nil <=> Integer` returns nil, so this raises `ArgumentError: comparison of ... failed`.
- The sibling path (load_deck / deck_cards_id) was fixed to reproduce the raise; this copy was missed.
- **Scenario:** an existing Monster/CPU deck has slot rows where some card_position values are NULL and others are not.
  - Ruby raises during check_CPU_deck at server start, or when the deck is read.
  - Rust carries on, with NULLs sorted first.
- **Confidence:** CONFIRMED; needs data that is unusual but possible.

### N3 - LOW - UNREACHABLE with shipped data: NULL passive_skill_no read as 0

- **Rust:**
  - live.rs `passive_no` reads with `i()`, so NULL becomes 0.
  - duel_load.rs `cc_row`: `n(row.opt_i64("passive_skill_no"))`.
- **Ruby, chara_card.rb:295-315:**
  - `CHARA_PASSIVE_SKILL_EVENT_NO[nil]` raises TypeError in init_event, and so does `@passives[nil]`.
  - In Rust, entry 0 is `[]`, which is truthy, so it still counts toward the 4-passive cap and execution continues.
- Shipped PassiveSkills data has no NULLs.

### N4 - LOW (log only) - CONFIRMED

- entrant.rb chara_change logs:
  ```ruby
  SERVER_LOG.info("ENTARANT: CHARA_CHANEGE #{@current_chara_card_no}, #{i}")
  ```
  Rust has no equivalent.
- profound_comment.rb:49: `puts "set_comment"` to stdout. Missing in Rust ProfoundComment::set_comment.

### Edge observations (low, LIKELY, operator-data or unrealistic)

- **E1 (transform_of_fire / card 20011):**
  - Ruby: the change_chara_card event packet is sent before the init raise that happens when the feat for 20011 is missing.
  - Rust: the lookup panics before the event is sent.
  - Only reachable with broken master data.
- **E2:**
  - Ruby: `get_finish_ranking_notice_str` with `avatar_id == 0` returns the whole hash.
  - Rust: does not mirror that.
  - Unrealistic (no avatar id 0).
- **E3/E4 (all_cache_delete):**
  - Rust takes (clears) RANKING_STR_SET before deleting the member keys, so a memcached error partway through the loop leaves those keys orphaned.
  - Ruby keeps the set until each delete succeeds.
  - Needs a memcached failure.

### Interaction / ordering re-check (round-10 focus)

- Rust load_deck now raises on mixed-nil card_position, but deck_slot_ids does not (N2). This is the one stale duplicate found.
- The CPU-avatar handling disagrees between duel_load.rs (bails) and scripts.rs (tolerates). Ruby tolerates in both (N1).
- No fix was found undoing another in entrant.rs. In damaged, healed and chara_change, the order of DB writes and packet sends is the same as in Ruby.
- No ordering difference in the profound inventory save/ranking path. Same as earlier rounds.

## (C) Residual gaps (known, still open; not re-reported)

- 07-F8: allocation parsing in cpu_deck_id
- F7b: deck_cards COALESCE / no positon raise
- F1a/b/c: wild items (slot_type F11/F1b, NULL step/num, tie order)
- r9 F6: cards_id "" path
- r2-12: ac_of / ec_of NULL becomes 0
- S6: cache JSON vs Marshal; Dalli key length counted in bytes vs characters
- Profound: nil profound_id printed as "0"; nil score as 0 in ranking strings; N-a range with nil rank
- cc_row: NULL name read as "" (Ruby nil changes the get_search_card_id branch); other NULLs read as 0
- Not read: the in-file `#[cfg(test)]` module of profound.rs (blindness rule)
- Ruby 2.7 FrozenError cases: none new noted in scope

## Summary

- Coverage: 6/6 files and every fn in them reviewed (100%).
- New findings: 1 HIGH (conditional), 2 LOW (one confirmed, one unreachable), 1 LOW log-only, and 3 edge observations.
