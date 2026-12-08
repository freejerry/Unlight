# 07 – Quest server, round 2 (rust-backend 38c8a2a vs round 1 at c2403c8)

Ruby root: `app/server/src`. Rust root: `server-rs/crates/unlight-server/src`.
Diffs read: `services/quest.rs` (883 diff lines), `db/live_avatar_quest.rs` (918), the quest parts of `db/duel_load.rs` (`deck_cards`/`deck_card_ids`, `cpu_deck_id`, `cpu_player_id`, `wild_items`), `db/dialogue.rs`, `db/scenario.rs` and the `duel_ctrl.rs` hunk `debug_code_arg`. For context I also read `ticks.rs`, `db/cache.rs` get/set and the `db/model_cache.rs` header.
Blindness rules followed. One note: the `live_avatar_quest.rs` diff contains an inline `#[cfg(test)]` module. I skipped it and did not use it.

## (A) Status of the round-1 findings

| R1 | Topic | Status | Notes |
|---|---|---|---|
| F1 | Same-IP send cooldown was 24 h | **FIXED** | `live_avatar_quest.rs` `QUEST_SEND_SAME_IP_LIMIT = 60*60*8`. |
| F2 | Cooldown was per process | **FIXED** | It now uses the shared `db::cache` key `quest_sent_ip_check:#{a_id}` (memcached when configured, else `rs_cache`). |
| F3 | Unfinished reward plus the next duel: panic / reward lost | **FIXED** | `reward_on` is set only on the bonus path (quest.rs:563-566). `reward_world` keeps the bonus World across later duels. `reward_command` and `avatar_use_item` swap it in, so `@reward` and `@avatar.get_reward` are the old Reward, as in Ruby. The trailing `@reward.update` after `reward_finish_handler` now raises (quest.rs:844), as Ruby's `nil.update` does. Paths checked: bonus → monster duel → `cs_result_up`; bonus → non-bonus finish → `cs_result_up`; second bonus land; finished reward plus use_item. |
| F4 | An error after `MultiDuel.new` leaves Ruby with a phantom `@duel` | **STILL OPEN** | quest.rs:426-482 still builds the World locally and sets `duel_on` only at the end. Now that the ticks are global, Ruby would also keep updating that MultiDuel in `@@current_list` (multi_duel.rb:99); Rust has nothing listed. |
| F5 | `AI.chara_card_deck(0)` `rand(4)` draw | **FIXED** | quest.rs:300-305 calls `kernel_below(4)` and `cpu_deck_id(no, None)` on the shared kernel RNG. A side issue remains in N3. |
| F6 | `QuestLog#to_text` with NULL `created_at` | **FIXED** | NULL now gives `"0"`. The `"quest_log:#{id}"` no-expiry cache of the text is also ported. |
| F7 | Deck card filtering (`CharaCardDeck#cards`) | **CHANGED** | Fixed: `duel_load::deck_cards`/`deck_card_ids` now drop dangling chara cards, so the `sc_determine_session` lists and the story-dialogue `cards.first` match. `create_clear_log` `num` now counts with a JOIN. Still open: (a) `create_clear_log` `chara_card_id_0..2` still come from the unfiltered `LiveAvatar::deck_card_ids` (lAQ:705, `ORDER BY position, id`, NULL first) while Ruby uses `cards_id` (filtered, NULL last); (b) a NULL `position` still never raises (Ruby's `a.positon = 2` typo raises with 2+ inventories). New side effect of the fix: **N1**. |
| F8 | Parsing of cost-allocation conditions | **CHANGED** | Treasure path FIXED: lAQ:1041-1061 uses the regex, `nil[0]` raises, `"30:x"` raises when `lo <= cost`, an empty part raises. CPU path `duel_load::cpu_deck_id` is unchanged and STILL OPEN: `split_once` + `continue`, `hi=None` treated as 0, a missing current deck silently uses the base id. It cannot be reached with the shipped CSV (as in R1). |
| F9 | Region map list not cached | **FIXED** | quest.rs `CsRequestQuestMapInfo` uses cache key `region:{r}` with ttl 0, and caches empty lists too, like Ruby (`[]` is truthy). |
| F10 | Unconditional row writes | **FIXED** | `quest_delete` writes only the changed `quest_flag`/`quest_clear_num`, with `sync()` before and after to mimic a refresh that drops them. The event-flag `quest_map_clear` UPDATE is guarded. `check_find_quest` writes nothing when the status is already QS_NEW. |
| F11 | `MonsterTreasureInventory#get_treasure` with an odd slot_type | **STILL OPEN** | duel_load.rs:656-664 is unchanged (`_ => 0`). Game-server path, data-dependent. |
| F12 | `CpuCardData#current_cards_ids` | **FIXED** | matching.rs:368-386 keeps the raw strings. A nil `chara_card_id` raises at `split`. |
| F13 | Timer model and env hooks | **CHANGED** | Now there is one server-wide walk over shared lists (`ticks::spawn_conn`). It runs `@@current_list.each` in creation order, stops the tick on a raise and skips the next entry after a removal. Remaining: the timers start at the first duel, not at server start (phase only, see N4). The env hooks `UNLIGHT_QUEST_FOE_DAMAGE`, `UNLIGHT_DUEL_SEED`, `UNLIGHT_QUEST_TICK_MS` and `UNLIGHT_DUMP_DUEL` are still in product code; inert when unset. |
| F14 | Ties in the lobby-scenario sort | **STILL OPEN** | scenario.rs:335 still uses a stable `sort_by`. |
| F15 | `check_road_exist?` error ordering | **STILL OPEN** | lAQ `check_road_exist` still bails on `next_set[dept]` out of range before testing `dept_raw+1 == dest_raw`. Unreachable. The nil `dest` case is now handled correctly. |
| F16 | `resend_quest_inventory` with a NULL sender name | **FIXED** | lAQ:727-736 raises on `Some(None)` (`defined?` holds, then `nil.force_encoding`). Events already queued are flushed on error (quest.rs handle wrapper). |
| F17 | `cs_get_quest` without an avatar | **FIXED** | `get_quest_without_avatar`: 31 for a missing map, AP_LACK for a nil ap, otherwise raises "Record not found" (Avatar.new `refresh`). |
| F21 | Xmas swap without QuestMap 226 | **FIXED** | `get_quest_id` now bails when the map is missing. The quest's rarity is reloaded after the swap, matching Sequel 4's many_to_one autoreload. |
| Notes | NULL `monstar_no`, NULL deck status | **FIXED** | `position_enemy` returns `None` for a NULL monstar_no, which raises `@@CPU_DECK[nil]` after the current params are set, as in Ruby. A NULL deck status equals no CDS_* value. |
| Notes | `send_quest` friend check used the avatar's server_type | **FIXED** | It now reads `players.server_type`. A missing player raises `friend?` on nil. |

Summary: 13 FIXED (F1, F2, F3, F5, F6, F9, F10, F12, F16, F17, F21, plus the two note items). 3 CHANGED (F7, F8, F13). 4 STILL OPEN (F4, F11, F14, F15).

## (B) New findings

### N1 — low — CONFIRMED (data-dependent): a CPU deck whose chara cards are all missing now counts as "no monster"
- Ruby `quest_controller.rb:148-149`:
  ```ruby
  ai_chara_card_deck = AI.chara_card_deck(enemy, @player)
  if enemy !=0 && ai_chara_card_deck.card_inventories.length>0
  ```
  It counts the raw `card_inventories`, unfiltered.
- Rust `services/quest.rs:296-298`:
  ```rust
  if !duel_load::deck_card_ids(pool, cpu_deck).await?.is_empty() {
      return Ok(Some(DuelStart { .. }));
  }
  ```
  `deck_card_ids` now goes through `deck_cards`, which drops inventories whose `CharaCard` row is missing (duel_load.rs `deck_cards` → `deck_cards_of`). The R1 version did not filter here, so this difference came in with the F7 fix.
- Scenario: a land's `Monster: N` deck has card_inventories, but all of their chara_card rows are gone.
  - Ruby starts the MultiDuel, then raises in `do_determine_session` (`CharaCard[nil].parent_id`) and keeps the phantom `@duel` (F4).
  - Rust takes the no-enemy branch: `land_clear` (DB progress, treasure), `check_end_position`, and possibly `quest_all_clear(..., RESULT_WIN)` with `sc_quest_finish(WIN)`. That is different DB state and different packets.

### N2 — low — CONFIRMED (RNG stream and log only): `cs_get_quest` with a nil `find_time` skips Ruby's `rand(MAP_REALITY_NUM)` draw
- Ruby `avatar.rb:2848-2853` → `quest_map.rb:81-82,123-125`:
  - `get_quest_id(clear_num, nil, ...)` first logs `[get_quest_id] clear_num:..,time:,...`;
  - then `QuestMap::get_realty(nil)` runs `r = rand(MAP_REALITY_NUM)`, which consumes one Kernel RNG draw;
  - only then does `MAP_REALITY[nil]` raise TypeError.
- Rust `live_avatar_quest.rs` `get_quest`, else-branch:
  ```rust
  let Some(timer) = timer else { anyhow::bail!("no implicit conversion from nil to integer") };
  let qid = get_quest_id(&self.pool, map_id, clear_num, timer, cleared).await?;
  ```
  It bails before `get_quest_id`, so there is no log line and no `kernel_below` draw.
- Scenario: a client sends `cs_get_quest` with only the 4-byte map id. The DB and packets are the same in both (nothing saved, nothing sent). The shared Kernel RNG that duels, quest rolls and dialogues now use (`rule::rng::kernel`) is one draw behind Ruby's.

### N3 — low — LIKELY: `get_cpu_deck` no longer uses an in-memory `@@CPU_DECK`, so every lookup re-resolves the CPU player through the cache
- Ruby `chara_card_deck.rb:243-251`:
  ```ruby
  if @@CPU_DECK[ccd_id]&&@@CPU_DECK[ccd_id].card_inventories.length>0
    @@CPU_DECK[ccd_id]
  else
    CharaCardDeck.filter({ :name =>"Monster: #{ccd_id}", :avatar_id=>Unlight::Player.get_cpu_player.current_avatar.id}).all.first
  ```
  For any id that has CpuCardData, the deck object cached at server start is returned without calling `get_cpu_player`.
- Rust `duel_load.rs` `cpu_deck_id` always runs `cpu_avatar_id` → `cpu_player_id`. On a miss of the `cpu_player` cache key, that draws `kernel_below(ai.len())`, may pick a different CPU player, and re-sets the key.
- Scenario: the memcached `cpu_player` entry is evicted, or memcached restarts, while the Quest server runs, and there are two or more ROLE_CPU players.
  - Ruby keeps using the decks it resolved at startup.
  - Rust consumes an extra RNG draw on the next land (including the `rand(4)` no-enemy lookup of F5). If it picks the other CPU player, Rust either finds that player's `Monster: N` decks, or none, and then bails with `card_inventories for nil`.
- With the SQLite cache fallback (ttl 0, never evicted) and a single CPU player, there is no difference.

### N4 — low — CONFIRMED (timing phase only): the quest duel/AI timers start at the first duel, not at server start
- Ruby `quest.rb:39-54` creates the 0.3 s and 1 s `EM::PeriodicTimer`s right after `EM.start_server`.
- Rust `services/quest.rs:483-496` starts them with `self.ticker.call_once` inside `start_quest_duel`.
- Effect: the phase of every duel's update relative to wall-clock differs. Both are arbitrary per duel, so this is not observable in practice. It is listed only because the rest of F13 is now aligned.

### N5 — low — CONFIRMED (logs and cache side effects only): truncated-field commands outside the whitelist fail before Ruby's side effects
- Rust `services/quest.rs:913-941` rejects a nil last field (`decode_nils`) for every command not listed. Ruby runs the handler with `nil`. Ruby effects that Rust skips, with no packet difference:
  - `cs_get_quest_log_page_info(nil)`: Ruby logs `[cs_get_quest_log_page_info]`, then raises.
  - `cs_get_quest_log_info(nil)`: Ruby logs, then raises when packing nil.
  - `cs_request_quest_map_info(nil)`: Ruby runs `QuestMap.filter(region: nil)` and caches `"region:"` with `[]`. It would send `sc_quest_map_info` and then raise on packing only if a quest_map had a NULL region.
  - `cs_avatar_buy_item(shop, nil)`: Ruby refreshes the avatar and reads or caches the shop list. It buys nothing unless a shop row has a NULL `article_id`.
  - `cs_quest_check_find(nil)` and `cs_quest_delete(nil)`: Ruby is a silent no-op (`AvatarQuestInventory[nil]` is nil); Rust logs a decode error.

### Checked and found equal (new code)
Nil handling of the truncated last field in the whitelisted commands:
- `cs_quest_confirm`: nil deck_index stores NULL.
- `cs_quest_start`: raises at `chara_card_decks[nil]` after the inv/AP/status checks.
- `cs_quest_abort`: `clear_quest_deck(nil)` is skipped.
- `cs_quest_next_land`: `check_road_exist?(.., nil)` is false.
- `cs_avatar_use_item`: the 4 map effects raise after the item is marked used; others get 0.
- `cs_send_quest`: `[nil]` gives WRONG_QUEST.
- `cs_get_quest`: see N2.

Model and persistence paths:
- `insert_pending_quest_inv` reproduces Sequel's save_changes INSERT (no status), the refresh and the full `save` UPDATE.
- `get_quest` re-reads `QuestMap` for each use, and uses `get_quest_find_pow` with a nil raise.
- `update_quest_state` raises on a nil status.
- `quest_clear_capaciry?` raises on a nil difficulty.
- The `deck_state_event` nil pack raise is only in the Quest listener.
- `land_clear` re-reads the treasure. The removed refresh matches Ruby's in-memory `floor_count`.
- `allocated_treasure` caches the cost per `player.current_avatar`.
- `get_quest_id` for an empty list draws `rand(0)` (a float).
- `get_boss_quest` / `get_boss_quest_id` use kernel draws.
- `chara_card_parent_id` uses the blank-or-0 parent rule.
- `quest_clear_dialogue` raises on a missing dialogue (`r.dialogue.id`).

Duel/reward plumbing:
- `sc_update_energy_max(ret[0])`: Rust sends `m & 1` (Integer#[] bit 0, same for negatives).
- The `pump` / `MSG_REWARD_DONE` ordering.
- Login: waiting for the pushed-out connection's logout (PushOut ack).

## (C) Changed code covered
- `services/quest.rs`: the whole diff, with each hunk compared to `quest_controller.rb`, `duel_controller.rb` (reward commands, `reward_finish_handler`), `quest.rb` (timers) and `protocol/quest_server.rb` (`unbind`).
- `db/live_avatar_quest.rs`: the whole diff. Ruby references: `avatar.rb` (get_quest, get_ex_quest, get_boss_quest, check_find_quest, update_quest_state, quest_delete, quest_start, next_land, land_clear, clear_quest_deck, quest_all_clear, quest_clear_capaciry?, update_quest_clear_num, quest_map_clear, send_quest, resend_quest_inventory, set_quest_point), plus `avatar_quest_inventory.rb`, `quest.rb`, `quest_map.rb`, `quest_log.rb`, `quest_clear_log.rb`, `treasure_data.rb`, `event_quest_flag_inventory.rb`, `avatar_item.rb` (map effects), `item_inventory.rb#use` and `player.rb` (current_avatar, get_cpu_player).
- `db/duel_load.rs` quest parts: `deck_cards`/`deck_card_ids`, `cpu_deck_id`, `cpu_player_id`/`cpu_avatar_id`, `wild_items` (unchanged). The `load_deck`/`load_master` changes belong to the deck/duel-core areas and were not reviewed here.
- `db/dialogue.rs` (quest functions plus `duel_start_dialogue` nil-level handling), `db/scenario.rs` (Scenario lookup through model_cache), `duel_ctrl.rs` `debug_code_arg`/`debug_code_shown` (the rest belongs to area 10).
- Infrastructure read only as far as Quest uses it: `ticks.rs`, `db/cache.rs` get/set, the `db/model_cache.rs` header and model list, `rule/rng.rs` `duel_rng`/`kernel_*`, `net.rs` error handling of `handle`.

Counts: R1 findings rechecked: 18 rows. New findings: 5 (all low; N1 changes DB state but only with dangling-card data).
