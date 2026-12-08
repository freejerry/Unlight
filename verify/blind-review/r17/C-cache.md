# Round 17 C: caching and expiry, traced across files

- Branch: `rb`. Ruby source: app/server.
- Read only. I followed the blindness rules: no tests/, fixtures, tools/compare, tools/legacy, READMEs, commit messages or memory, and I ignored parity claims in comments.
- Earlier cache work, used here only for context:
  - r3/scripts-caches.md (key and TTL mapping, S1-S12)
  - r10/C-engine-cache.md (model_cache, cache.rs, profound)
  - r5/gem-semantics.md (Sequel and Dalli behaviour)
  - r2, r6 and r9 (CPU_DECK, association caches)
- Known items are not reported again.
- R = server-rs/crates/unlight-server/src.

## (A) Sites traced

### A1. memcached through `CACHE` / `cache_store`

308 Ruby lines (list in r17/rbcache.txt) against about 120 Rust `cache::get/set/delete` lines.

For each site I compared:
- the key text, including the nil interpolations `friend_link_get:`, `shop_type:`, `region:`, `prf_comment_` and the quirky MatchLog key `"#{uid}}"`;
- the TTL and when it is set;
- the hit test (Ruby truthiness against Rust `is_some` / `!= false` / `!is_null`);
- what a miss rebuilds;
- which writes delete or refresh the entry.

All of the following are **the same**:

| Ruby site | Rust | What was checked |
|---|---|---|
| constants.rb:374 `CACHE.flush_all` on every process load | main.rs:83; bin/unlight-admin.rs:70 (every subcommand except update_const_keys, which loads no models in Ruby either) | same |
| Dalli 2.0.5 client (namespace `unlight`, `:timeout` ignored, socket_timeout 0.5, two failures then down for 1 s, 1 MB limit, key over 250 raises) | db/cache.rs | same (S6 JSON vs Marshal is known) |
| player.rb:122/139 `cpu_player`, `prf_owner` (no TTL) | duel_load.rs:387, player.rs:297 | same; a stale cached prf_owner is known (S6) |
| match_log.rb:109-140 uid key, get_cache, delete_cache (sets nil) | match_log.rs:124-170 | same |
| watch_duel.rb (2 h TTLs; clear by `set nil, 1`) | db/watch_duel.rs | same |
| game_controller.rb:334/365/396-404 penalty and zero-turn counter (each write restarts the 7-day TTL) | game.rs:1100-1211 | same |
| match_controller.rb penalty reads and `quickmatch_pair` (8 h) | matching.rs:307, 1251, 1305 | same |
| lobby_controller.rb update_*_inventory_info (1 h; deleted when done) and serial_error / collabo_serial_error (1 then 2 min, n+1 then 30 min, more than 20 blocks) | lobby.rs:105-155 | same |
| data_controller.rb `oa#{id}` 300 s; channel.rb `channel_list_info_#{st}` 120 s | data.rs:281, 339 | same |
| global_chat_controller.rb help list (10 days) | global_chat.rs:86-91, 294 | same |
| avatar.rb:4797 `quest_sent_ip_check` (8 h, admin exempt) | live_avatar_quest.rs:1433 | same (r1 M3 is fixed) |
| avatar.rb:2059/2717 `playing_prf_hash` (never written before it is read, so `@@playing_prf_hash` becomes nil after every find and every `new_profound_check`) | live_avatar_profound.rs:334, 563 plus the static | same |
| avatar.rb:2077 `get_friend_prf:` (24 h, no reader) | live_avatar_profound.rs:368 | **DIFF N1** (no reader) |
| friend_link.rb get_link (the `unless` on its own line means the entry is never set; deletes on link changes) | social.rs:370-395, profound.rs:806 | same |
| profound.rb buffs (`ttl.to_f*3600` truncated; a reset sets nil with TTL 1; unset with no entry stores nil; update drops `limit`) | profound.rs:640-707 | same |
| profound_data.rb `profound_max_ttl` (30 days) and profound_treasure_data.rb `prf_level_#{lv}_treasure_list` (24 h) | profound.rs:221, 274 | same |
| profound_inventory.rb rank_cache_* with keys that stay unset until `init_ranking`; @@prf_ranking_str_set; arrows; str 60 s; before 1 day; notice 3 days | profound.rs:1404-1650 | same, apart from known r10 E3/E4 |
| profound_log.rb nowdmg and chara_ranking (2 h, deleted on set_damage) | profound.rs:1825-1950 | same |
| profound_comment.rb (10 s, re-set on every read, so it never expires while polled; appended only when present) | profound.rs:1995-2046 | same |
| total_ranking.rb and the 4 TotalRanking models (all, all_id, arrow 300 s; all_id_before 1 day; the per-class str set) | ranking.rs:40-245 (STR_SET filtered by `total_#{data_type}_` prefix) | same |
| weekly_duel / weekly_quest `#{a_id}_#{st}` (no TTL), all / all_id / arrow / _str (300 s), string `CAST(id)` filter | ranking.rs:380-482, ranking_update.rs:102-243 | same |
| rare_card_lot.rb PERCENT_CASH | ranking.rs:259 | known S5 (no reader) |
| achievement.rb `achi_new_list` (forever; expiry checked when cached), `selectable_items`, `achi_check_inv` | achievement.rs:680-702, 806, 906-914, 1754 | same; `achi_end_at_list` is dead |
| shop.rb `shop_type:`, real_money_item.rb sale list, quest_map.rb `region:`, quest_log.rb `quest_log:` (all no TTL) | live_avatar_items.rs:60-73, live_avatar_money.rs:65-76, quest.rs:1043-1065, live_avatar_quest.rs:497-521 | same |
| combine_case.rb `combine_case:cond:` (no TTL; the after_save deletes a wrong key, `weapon_card:cond:`) and the @@condition_*_proc memo | combine.rs:870-930 (COND_PROCS) | same |
| weapon_card / equip_card / event_card `restricrt`, `passive_id`, CharaCard `color_num` (no TTL, no ignore_exceptions) | card_cache.rs | same |
| *Version keys: Dialogue, CharaCardStory (Data login) | model.rs:30-40 | same; the other *Version readers are dead or admin only |
| `wc_mat_add_prm_`, CharaCardRequirementVersion, `achi_end_at_list` | none | dead in Ruby (r3) |

### A2. Sequel `plugin :caching` (46 models)

- R/db/model_cache.rs: 46 models; TTL 3600, or 1200 for CharaCardStory and TotalCharaVoteRanking; ignore_exceptions on all but MatchLog.
- The key is `Unlight::Model:pk`, so `"5"` and `5` share one entry.
- On a miss the row is read and then set. Misses are not cached.
- `set` is not guarded.
- **Invalidation:** I listed every cached model the servers write with an instance save and checked whether anything reads it by pk or through a many_to_one association:
  - **MatchLog.** Read through `get_cache`, `MatchLog[...]` and Watch. Invalidated by start_match, set_finish, abort_match and warn_same_ip. Rust match_log.rs:173-191 deletes the key only when a column changed, which is when Sequel's `save_changes` deletes it.
  - **EstimationRanking.** `EstimationRanking[cnt+1]` / `[er.id-1]` are read; the update_ranking saves invalidate (ranking_update.rs:80, 374).
  - **QuestLog** is never updated after create. **TotalDuelRanking**, **AvatarNotice**, **AvatarApology**, **EventSerial**, **ClearCode** and the weekly/total ranking rows have no pk or many_to_one reader (`avatar_notice` / `avatar_apology` are one_to_one, which goes through a dataset). Their invalidation cannot be observed apart from S6.
- **Reverse direction:** I grepped Rust for `FROM <cached table> WHERE id = ?`. Nine sites came up. All are:
  - fresh-on-purpose `refresh` ports (ActionCard `ac_refresh`, MatchLog `refresh` / `save` compare);
  - not cached in Ruby either (one_to_one notice/apology);
  - offline fallbacks (`duel_load::chara_card`; `duel_load::wild_items`, which online is overridden by `live::wild_items` in reward.rs:191);
  - or env-gated fixture code (combine.rs:1243).
- No new bypass on a client path.

### A3. Process-lifetime class variables and constants

| Ruby | When Ruby fills it | Rust | Status |
|---|---|---|---|
| feat.rb:188-240 `@@condition_set`, `@@condition_str_set`, `@@pow_set`, `@@dice_attribute_set`, `@@ai_*_cond_set` (`initialize_condition_method` in the class body, :623) | process boot | `Master.feats` from `load_master`, `OnceCell` on the first duel load (game.rs:360, quest.rs:381, raid.rs:679, watch.rs:1409) | **DIFF N2** (snapshot time) |
| passive_skill.rb:84-95 `@@pow_set` (:113) | boot | `Master.passive_skills` (feats.rs:599) | **N2** |
| charactor.rb:41-50 `@@chara_attribute_set` (:80) | boot | `Master.charactors` (rule/mod.rs:305 `chara_attribute_includes`) | **N2** |
| event_card.rb:117-126 `@@filler_cards` (+ `EventCard[1]`) | boot | `Master.event_cards` / `fillers()` (rule/duel.rs:131) | **N2** |
| channel.rb:69-70 `@@channel_list` (`Channel.all` at load) | boot | game.rs:302 `channels` (in `GameServer::new`) | same |
| matchserver.rb `@@server_channel`, and match.rb `room_from_player_id` asking a different object | lazy | matching.rs | same (r2 09 N4 is known) |
| chara_card_deck.rb `@@CPU_DECK`, ai.rb `@@init` | server setup | duel_load.rs CPU_DECK, INIT | same (r9 fixed; r10 N1 is known) |
| scenario.rb `@@script_set` / `@@script_str_set` | lazy | scenario.rs SCRIPT_SET | same (r5 and r6) |
| combine_case.rb `@@condition_base_proc`, `@@condition_add_proc`, `@@combine_param` | lazy, never invalidated | combine.rs COND_PROCS | same |
| profound_inventory.rb `@@prf_ranking_str_set` | lazy | profound.rs RANKING_STR_SET | same (r10 E3 is known) |
| total_ranking.rb `@total_ranking_str_set` (one per class) | lazy | ranking.rs STR_SET (prefix filter) | same |
| avatar.rb `@@playing_prf_hash` | lazy | live_avatar_profound.rs PLAYING_PRF_HASH | same |
| rare_card_lot.rb `@@percent` / `@@rarity` | boot | none | dead (`percent` and `get_percent` have no callers) |
| authserver.rb `@@invited_id_set`, friend_link.rb `@@link_cache` | — | none | dead (never read) |
| global_chat `@@help_key_list` / `@@recipient_list`, watch `@@audience_list`, match `@@radder_match_waiting_list`, event.rb lists, MultiDuel/AI `@@current_list`, matching.rb `@@current_time` | runtime state, not data caches | covered by earlier service rounds | — |

### A4. Instance memoisation and association caches

- **chara_card_slot_inventory.rb:347-620**, `@combine_* ||=` (0 is truthy, so a value is memoised once per instance):
  - Combine was ported with `Slot` state (combine.rs).
  - The memo is never reloaded on the same instance in either implementation; earlier combine rounds covered this.
- **avatar.rb:587-596, 660-665**, `item_inventories(r)` / `full_item_inventories(r)` / `unused_item_inventories(r)`:
  - These are plain instance variables, so `refresh` does not clear them.
  - `unused_item_inventories(false)` is used only by `get_avatar_info_set` (items_num, item_inventories_list_str, item_list_str, item_state_list_str).
  - On a second call on the same Avatar object, Ruby would send the item list from the first call. Rust db/avatar.rs:990 queries every time.
  - **UNREACHABLE.** get_avatar_info_set runs once per Avatar object:
    - lobby `cs_create_avatar` uses a new object;
    - data `do_login` gets a new Player from `negotiation` (ulserver.rb:156);
    - a second `login` on the same connection pushes itself out and nils `@player` before `do_login`.
- **player.rb:350** `@current_avatar` memo: known (r3 friends-combine).
- **match_log.rb:114-121** `@a_avatar` / `@b_avatar` memo: Rust reads the avatars in `start_match`, which is the only reader. Same.
- **profound_inventory.rb:478** ranking keys memoised per instance and nil until `init_ranking`: profound.rs keeps them as `Option` keys. Same.
- **LiveAvatar / Avatar** `decks`, `notice`, `prf_invs`, `parts`, `quests`, `ach`, `quest_treasure_cost`, and `CharaCardRow.charactor` (OnceCell): compared in r2, r5, r6 and r11. Nothing new found.

## (B) Findings (client-reachable first)

### N2 - LOW - CONFIRMED: the duel master tables are captured at a process's first duel, not at process boot

- **Ruby.** These class bodies run when the model file is required, so every server process builds the sets once at boot from the rows of that moment, and keeps them until restart:
  - feat.rb:623 `initialize_condition_method`: `Feat.all` gives pow, dice_attribute, the caption strings with `__POW__` / `__CONDITION__` filled in, the generated condition checkers and the AI conditions.
  - passive_skill.rb:113 (`PassiveSkill.pow`).
  - charactor.rb:80 (`Charactor.attribute`).
  - event_card.rb:126 (`@@filler_cards`).
  ```ruby
  # feat.rb:622
  # 読み込み時に初期化する
  initialize_condition_method
  ```
- **Rust.** db/duel_load.rs:33 `load_master` reads feats, passive_skills, charactors and event_cards. It runs through `self.master.get_or_try_init(...)` the first time a duel needs it:
  - services/game.rs:360
  - services/quest.rs:381
  - services/raid.rs:679
  - services/watch.rs:1409

  After that the engine reads these values from the snapshot:
  - `self.m.feat(id).pow()` (rule/feats.rs:50)
  - `dice_attribute` (rule/chara.rs:300)
  - `boot_caption` (rule/live.rs:155)
  - the AI conditions (rule/ai.rs:269/291/536)
  - `m.passive_skills[&id].1` (rule/feats.rs:599)
  - `chara_attribute_includes` (rule/mod.rs:305)
  - `w.m.fillers()` (rule/duel.rs:131)
- **Scenario.** An operator edits `feats.pow`, `feats.condition`, `passive_skills.pow`, `charactors.chara_attribute` or `event_cards.filler`, or adds a feat, after a Game/Quest/Raid/Watch process started but before that process ran its first duel.
  - Ruby keeps the boot values until restart. A feat added after boot has no checker or pow entry, so a duel that uses it raises.
  - Rust uses the edited values in every duel of that process.
  - Players see different feat damage, feat trigger conditions, filler cards and attribute-dependent effects on the two servers until the next restart.
- The values match whenever the rows do not change between boot and the first duel, which covers normal operation.
- **Confidence:** CONFIRMED by code. It needs a live master-data edit.

### N1 - LOW (cache entry only, no reader) - CONFIRMED: `send_profound_friends` picks friend avatars differently

- **Ruby, avatar.rb:2069-2083:**
  ```ruby
  other_player = Player[a.other_id(self.player_id)]
  other_avatar = other_player.current_avatar if other_player
  if other_avatar
    list = CACHE.get("get_friend_prf:#{other_avatar.id}")
  ```
  - For a friend player with no avatars, `current_avatar` returns an unsaved `Avatar.new` (player.rb:357), which is truthy with id nil. The profound id is then appended to the key `get_friend_prf:`.
  - For a friend id with no `players` row, the friend is skipped.
- **Rust, live_avatar_profound.rs:357-372:**
  ```rust
  if let Some(av) = AvatarBrief::current_of(&pool, other).await? {
      let key = format!("get_friend_prf:{}", av.id);
  ```
  - `current_of` (profound.rs:765) queries `avatars WHERE player_id = ?` and never checks the player row.
  - A friend player without an avatar is skipped, so the `get_friend_prf:` entry is not written.
  - An orphan avatar whose player row is gone gets an entry that Ruby would not write.
- **Trigger:** `cs_send_profound_friend` (raid_data_controller.rb:201) while a friend link points at a player without an avatar, or at a deleted player whose avatar remains.
- **Effect:** different memcached contents only. No server reads `get_friend_prf:*`, so the client sees nothing. It matters only for an operator inspecting the cache or in a mixed deployment.

### Not findings (checked and the same)

- **MatchLog `save_changes`.**
  - Sequel decides "changed" from the in-memory `@values`; Rust compares against the current DB row (match_log.rs:173-183).
  - The object is the freshly cached or refreshed row on every path (`set_finish` refreshes first; start/abort/warn act on the row loaded by `get_cache` in the same command), so the outcome is the same.
- **Total and weekly rankings.** Key strings, TTLs, the per-class string sets, the arrow rebuild and the string `CAST(id AS varchar)` comparison all match.
- **`get_new_list`.** Expiry is checked when the list is cached, the cached objects are snapshots, and `Achievement.all` uses natural order. Same.
- **TTL edge cases.**
  - No shipped TTL is above 30 days (memcached's absolute-time threshold).
  - `profound_max_ttl` and `RECORD_OTHER_AVATAR_DUEL_CACHE_TIME` are exactly 2592000, which memcached still treats as relative.
  - Float TTLs are truncated by `pack('N')` in Dalli and by `as i64` in Rust.

## (C) Residual gaps

- No live memcached test was run; the Dalli behaviour and the Rust binary-protocol emulation were compared by reading only (as in r3).
- The SQLite fallback cache (`UNLIGHT_MEMCACHE=sqlite`) treats any TTL as relative, including values over 30 days that memcached would read as absolute times. No shipped TTL reaches that, and Ruby has no such fallback, so this was not reported.
- The size of the `watch_duel_command` value against Dalli's 1 MB limit (Marshal size in Ruby, JSON size in Rust) was not measured. It would take thousands of commands in one duel, which the turn limits make implausible.
- Env-gated fixture hooks (UNLIGHT_DUEL_SEED, UNLIGHT_HALLS_MUTATION_PLAYER, UNLIGHT_WEAPON_*) are outside the caching theme and were not reviewed. The weapon hook adds a `players` lookup only when its environment variable is set.
- Association-cache staleness inside a connection (Avatar decks, quests, achievements, profound inventories) was not re-traced call by call. Earlier rounds did that, and r2 04 #16/#19 and 18 F7 remain open as reported there.

## Coverage stats

- memcached call lines: 308 Ruby (133 `CACHE.*` plus `cache_store.*` and constants) mapped to Rust. 100% of reachable keys traced; dead ones noted.
- Model cache: 46 of 46 models. Write-then-read invalidation checked for all 18 server-written cached models.
- Process-lifetime class variables and constants: 24 of 24 sites classified (4 with a timing DIFF, 6 dead, the rest same or runtime state).
- Instance memoisation: 6 sites; 1 unreachable DIFF (stale `@unused_item_inventories`), the others the same or covered earlier.
- New findings: 0 high, 0 medium, 2 low (N2 client-visible only after a live master-data edit; N1 cache-only).
