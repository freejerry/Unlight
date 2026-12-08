# Round 2 - 08 reward/constants + 10 duel_controller/watch

Base c2403c8 -> rb 38c8a2a. Area: R1 reports 08-reward-constants.md and 10-duelctrl-watch.md.

Changed files in this area (git diff --stat c2403c8 rb):
- rule/reward.rs (+186/-?): nil-aware candidates (`Cand = [Option<i64>;3]`), live master reads.
- NEW rule/live.rs: `RewardData[step]`, `Charactor[id]`, `CharaCard.filter(...)`, `CpuCardData[id].treasure_items` read
  at use time through db/model_cache (Sequel caching plugin port) or SQL. The Master snapshot is used only when there is no pool.
- duel_ctrl.rs: debug-code nil handling, reward finish join of nil elements, nil direction panic, `current_chara_card_no` newtype.
- services/game.rs: trailing `@reward.update` bail, `cs_debug_code` with no side, `check_use_item_false`.
- services/watch.rs: CPU player via the `cpu_player` cache, NULL match_log columns, timer `MissedTickBehavior::Delay`,
  shared Kernel RNG for the local duel, PushOut ack, unbind no longer deletes the online entry without a player.
- db/live_avatar_duel.rs `apply_reward_effects`: nil item/slot/card ids.
- db/duel_load.rs: `cpu_player_id`, NULL-preserving charactors/cc_search.
- db/watch_duel.rs: comment only. The cache backend (db/cache.rs) is now real memcached by default.
- Unchanged: constants.rs, protocol/*.json, tools/dump_*.rb, gen_feat_table.py, build.rs. The R1 constants
  result (0 value mismatches) still holds.

## (A) Round-1 finding status

### 08-reward-constants.md

| R1 | Topic | Status | Notes |
|---|---|---|---|
| F1a | wild items, tie order of equal `step` | STILL OPEN | `live.rs::wild_items` still `ORDER BY step, id`. Ruby's `sort{|a,b| a.step<=>b.step}` is unstable. Unreachable with shipped data. |
| F1b | slot_type outside 0..2 / nil | STILL OPEN | `match slot.unwrap_or(0) { 0=>WEAPON,2=>EVENT,_=>0 }`. No negative wrap, no `[nil,v,n]` item, and no TypeError for nil. Unreachable with shipped data. |
| F1c | NULL num/value/step | STILL OPEN | `unwrap_or(0)` remains in live.rs. Ruby keeps nil (accepted candidate, then a crash in `cancel`/`sort`). |
| F1d | wild items read at duel start, not at `Reward.new` | FIXED | `reward_new` calls `live::wild_items` (CpuCardData lookup through the cache, then the inventories from the DB) at reward creation. Lookup order, the lookup even when `WILD_ITEM_GET` is false, and the empty result for a missing ccd all match Ruby. |
| F2 | negative / nil reward_level | PARTLY FIXED | Negative values now use `ruby_index` (Ruby's negative indexing) for both LEVEL_CAP_WIN and LEVEL_CAP_LOSE: fixed. A NULL treasure `value` still becomes 0 in `position_bonus_level` (live_avatar_quest.rs:327, quest area), so Ruby's TypeError path is still not reproduced. Unreachable with shipped data. |
| F3 | NULL master columns read as 0/"" | MOSTLY FIXED | RewardRow is now `Option`. `ret[2] == Some(0)` takes a nil count, the client string gets an empty field (`opt_v` -> `to_s` -> ""), and `cancel` panics with Ruby's messages on nil `-`/`times`/`*`/coerce. `cc_search` is now SQL, with `rarity IS NULL` for a nil rare, so NULL never matches `=`. `Charactor[9].name` nil now takes the unnamed branch. Still open: `@pl_cc.name/level/rarity` NULL (CcRow fields are non-Option), unreachable. |
| F4 | reward master is a once-per-process snapshot | FIXED | RewardData, Charactor and CpuCardData/TreasureData go through model_cache with the plugin TTL (3600 s). `CharaCard.filter` runs a fresh query each time. `self.charactor` is memoised per deck card (`pl_charactor_parent`), like the association cache on the card object. |
| N6 | PRF_PLAYING_HASH_CACHE_TTL | not rechecked | Raid/profound area. |
| N7 | locale flags hard-coded | unchanged | Still hard-coded false (reward.rs). It matches the shipped locale. |

### 10-duelctrl-watch.md

| R1 | Topic | Status | Notes |
|---|---|---|---|
| F1 | CPU-match spectating uses lowest-id CPU player | FIXED | `duel_load::cpu_player_id`: reads cache `cpu_player`. On a miss it loads all role=CPU players and picks `kernel_below(n)` (Kernel rand, one draw), then sets the cache with no TTL. With no CPU player it inserts one and raises, as Ruby's `Avatar.regist("CPU",id,[],[])` does at `CharaCard[nil].charactor_id`. A new edge case follows from this (B1). |
| F2 | `cs_debug_code` with `@duel` but no `@no` | FIXED | game.rs:1246 bails with TypeError for codes 0/1/3/4 when `no` is None and a duel exists. Code 2 and unknown/nil codes still run or do nothing, as in Ruby. A nil code is now kept distinct (`DEBUG_CODE_NIL`) and logged as "". |
| F3 | trailing `@reward.update` after finish | FIXED | game.rs:1353-1356 bails with NoMethodError when `side.reward` was cleared by MSG_REWARD_DONE. When the finish log crashes (`r[1]` nil), the reward is kept and the trailing update runs, as in Ruby. Quest has the same fix (quest.rs:843-846). |
| F4 | reward_finish_handler `final_result` nil -> `.expect` | STILL OPEN (unreachable) | Unchanged. The panic is rescued per command (net.rs), so the effect is only the message text. |
| F5 | candidate list `ret[0][0]` nil | STILL OPEN (unreachable) | Unchanged. |
| F6 | missing log lines (feat use, on/off passive) | STILL OPEN | duel_ctrl.rs:1454-1458 etc. still log nothing. Cosmetic. |
| F7 | NULL match_log columns in cs_watch_start | FIXED | A nil rule now maps to `i64::MIN` (WatchRealDuel uses the full deck; no MultiDuel, no session packets). A nil stage raises TypeError before `RealDuel::new`. A nil cpu_card_data_id takes the CPU branch: `AI.player`, `current_avatar`, then TypeError at `@@CPU_DECK[nil]` (verified: `get_cpu_deck(nil)` -> `CpuCardData[nil]` nil -> `@@CPU_DECK` is an Array). The order of side effects matches. |
| F8 | watch timer burst catch-up | FIXED | `set_missed_tick_behavior(Delay)` on both the 1 s and 60 s intervals. Ticks also take the reactor lock. |
| F9 | Float formatting in replay strings | STILL OPEN (unreachable) | `float_s` unchanged. |
| F10 | integer strictness in WatchRealDuel | STILL OPEN (unreachable) | `int()` unchanged. |
| Note | cache >1 MB | CHANGED | db/cache.rs now talks to real memcached by default. See B2. |

## (B) New findings

### B1 - low - Watch CPU branch: CPU player without an avatar errors in Rust; Ruby continues with `Avatar.new`
- Ruby `model/player.rb:350-361`:
  ```ruby
  if avatars.size > 0 ... else
    @current_avatar = Avatar.new(:name =>self.name, :player_id=>self.id)
  ```
  `watch_controller.rb:115-117`: `player_b = AI.player; b_avatar = player_b.current_avatar; b_deck = AI.chara_card_deck(...)`.
  In the 3vs3 CPU branch Ruby only uses `b_avatar.name` (="CPU") and passes `b_avatar` to MultiDuel, so it proceeds
  and sends `sc_determine_session` etc. (1vs1 would call `duel_deck` -> `refresh` on a new object, which probably raises.)
- Rust `services/watch.rs:1516-1519`:
  ```rust
  let cpu_pid = duel_load::cpu_player_id(pool).await?;
  let Some((c_av, c_name, c_cur)) = current_avatar(pool, cpu_pid).await? else {
      bail!("undefined method `current_avatar' for nil:NilClass")
  };
  ```
- Trigger: the cached CPU player has no avatar row. That is the state left behind when Ruby auto-creates the CPU player
  and `Avatar.regist` crashes, or when several role=CPU players exist and the random pick is one without an avatar.
  Spectating a 3vs3 CPU match then works in Ruby and fails silently in Rust (no packets).
- Confidence: LIKELY (Ruby's MultiDuel construction with an unsaved avatar was not traced in full). Unreachable on a
  normal DB with one CPU player that has an avatar.

### B2 - low - Recorded watch command list over memcached's item limit
- Ruby: `WatchDuel#set_cache_act_command` -> `CACHE.set(key, array_of_ruby_objects, ttl)` with dalli ~> 2.0.2. Dalli 2.0.x
  checks `value_max_bytes` (1 MB) on the client and, as I recall it, logs a warning and returns false, so the duel
  goes on and the spectator list just stops growing.
- Rust `db/cache.rs:217-225`:
  ```rust
  let r = mc::call(addr, 0x01, &extras, &ns_key(key), value.to_string().as_bytes()).await?;
  if r.status != 0 { anyhow::bail!("memcached set {key}: status {}", r.status); }
  ```
  `db/watch_duel.rs:69` propagates the error with `?` into the Game server's pump for the command being handled.
- Also, the threshold itself differs: JSON size vs Marshal size.
- Trigger: a watched duel whose recorded command list is over about 1 MB. That is far beyond a normal 18-turn duel, so
  this is practically unreachable.
- Confidence: LIKELY for the code path (Dalli 2.0.2 source is not in the repo to confirm raise vs false).

### Checked in the changed code, no difference found
- reward.rs `get_candidate`: the number and order of `RewardData[step_num]` lookups per genre match the Ruby array
  literals (item/event/weapon: two lookups; own_card: lv, `get_own_card_id`, then num with `*` raising on nil; random_card:
  rarity, the search, then num; rare_card: the search, then lv). A nil `own_card_lv` raises after `update_chara_card`'s rand,
  as `@pl_cc.level + nil` does.
- `get_own_card_id`: level, then `cid` (base_charactor_id, which may raise for a missing Charactor), then the rental check.
  Same order as Ruby. `rarity <= 5 || dec != 0` is equivalent to Ruby's elsif chain.
- `live::cc_search`: `all` then `count` then `rand(count)`. No ORDER BY, like Sequel. `rarity = n` written as
  `>= n AND <= n`; `rarity IS NULL` for `filter(:rarity=>nil)`; an empty result gives `rand(0)` -> nil -> 1.
- `charactor_parent`: `parent_id.blank? || == 0` -> charactor_id. NULLIF('') in the loader and text trim in live
  match `blank?`. A nil Charactor raises.
- `apply_reward_effects` with nil ids: `AvatarItem[nil]` / `EventCard[nil]` / `WeaponCard[nil]` are nil in Sequel
  (`Model[nil]` returns nil), so nothing is added in either. Rust skips the call entirely, so the
  `[avatar.get_item] item_id:` log line is missing, but the Rust `get_item` never writes that line anyway (avatar-items area).
  `CharaCards(None)` cannot happen (card ids always come from the search functions).
- duel_ctrl `RewardFinish`: `card.join(",")` with nil elements gives "", as Ruby `Array#join` does. Candidate and
  high-low strings go through `to_s` (Nil -> "").
- `CsAvatarUseItem`: `check_use_item_false` runs after the reward update, matching `e > 0` raising on false after
  `@reward.update`.
- watch.rs: the local duel now uses `duel_rng(None)` (the shared process Kernel generator), like Ruby's global `rand`.
  `unbind` without a player does nothing, as watchserver.rb `unbind` does. The PushOut ack makes the new login wait until
  the old connection is logged out, closer to Ruby's synchronous `online_list[id].logout` (online-list plumbing belongs to
  the ULServer reviewer). Name and match-uid decoding changes (RawText, `player::text`) are byte-handling only.
- duel_ctrl FinishTurn nil direction: panics before sending, like Ruby's `pack` TypeError inside `sc_entrant_set_direction_action`
  (nothing sent, nothing recorded). The `current_chara_card_no` newtype belongs to the duel-core area.

## (C) Changed code covered
- rule/reward.rs: full diff, plus all of `reward_new`, `reward_func`, `challenge`, `reward_cancel`, `get_candidate`,
  `cc_parent_id`, `search_cid`, `get_own_card_id`, `get_own_rare_card_id`, `get_random_card_id`, `get_search_card_id` re-read against
  reward.rb.
- rule/live.rs: `reward`, `cc_search`, `charactor_parent`, `charactor_name`, `wild_items`, `run`/`lookup` (pool and multi-thread
  runtime present in servers: main.rs `#[tokio::main]` + `set_pool`). Read against model_cache.rs and
  cpu_card_data.rb/monster_treasure_inventory.rb/chara_card.rb/charactor caching.
- duel_ctrl.rs: full diff. services/game.rs: reward_command, CsAvatarUseItem, CsDebugCode, MSG_REWARD_DONE handling.
  services/quest.rs: reward_command trailing-update only.
- services/watch.rs: full diff, plus all of `cs_watch_start` re-read against watch_controller.rb, AI.chara_card_deck,
  CharaCardDeck.get_cpu_deck, Player.get_cpu_player / current_avatar.
- db/live_avatar_duel.rs (`apply_reward_effects` diff), db/duel_load.rs (cpu_player_id, charactors/cc_search loader),
  db/watch_duel.rs, the db/cache.rs `set` path.
- Not re-read (unchanged since R1): constants.rs, protocol/*.json, dumpers, watch replay tables.

## Counts
- R1 findings rechecked: 14 (08: F1a-d, F2, F3, F4; 10: F1-F10) + 1 note.
  FIXED 8 (08-F1d, 08-F4, 10-F1, 10-F2, 10-F3, 10-F7, 10-F8, plus 08-F3 mostly), PARTLY 1 (08-F2),
  STILL OPEN 8 (08-F1a/b/c, 10-F4/F5/F6/F9/F10; all low, all unreachable or cosmetic), CHANGED 1 (cache note -> B2).
- New: 0 high, 0 medium, 2 low (B1, B2; both edge cases).
