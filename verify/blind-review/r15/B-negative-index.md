# R15-B: sweep of negative and out-of-range indexes (Ruby `Array#[]` vs Rust indexing)

Rust under review: `rb` = rust-backend 94fb1df (`git rev-parse --short HEAD` = 94fb1df). Ruby under review: app/server/src.
Blind rules followed. I did not read tests, fixtures, tools/compare or tools/legacy, any README or *.md, git log, or memory. Earlier rounds (r9–r14) were read only for context.

## Scope and method

1. **Sources of negative values.**
   - I re-derived all 59 client `:char` receive fields from the `RECEIVE_COMMANDS` tables in protocol/command/*.rb. `type_rec_res`: `:char` is `unpack('c')` (signed); `:int` is `unpack('N')` (unsigned).
   - The Rust decoder agrees: `unlight-protocol/src/wire.rs:147` returns `i8`, and `:int` returns `u32`.
   - I followed each signed field into its handler and storage.
   - I also checked these other sources:
     - `current_chara_card_no` (`CurNo` raw/idx) and `chara_change_index`.
     - Values stored in feat variables (cv).
     - DB integer columns used as array subscripts.
     - Computed arithmetic such as `x-1` or `4-hp`.
     - `rand(len)` over a possibly empty array (Ruby `[][rand(0)]` gives nil).
2. **Rust index sites.** I grepped every index site in `server-rs/crates/*/src` (`as usize`, `.get(`, `usize::try_from`, `ruby_index`, `ruby_range`, `.is(` / `.idx()` / `.raw()` on `CurNo`) and excluded `src/bin/*` and `rule/trace.rs`.
   - 171 `as usize` sites in total; each was classified.
   - Every Ruby `[!=]= current_chara_card_no` comparison: 33 sites, mapped to Rust `CurNo::is` (raw) or `get_hps(…, true)`.
   - Every Ruby `CONST[expr]` subscript whose expression is not a literal: 70 constants, about 230 sites.

## Findings

### F1 (medium, CONFIRMED, client-reachable): a negative room stage stops PvP duels from starting; Ruby plays the duel on `STAGE_DECK[stage]` counted from the end

**Ruby:**
- `controller/match_controller.rb:436` `cs_create_room(name, stage, rule, option, level)`. `stage` is a `:char`, so it ranges over -128..127. No check is made on it.
- `model/match.rb:21` `@stage = stage`.
- `match_controller.rb:604/689/746` `MatchLog::create_room(..., @match.stage, ...)`.
- `game_controller.rb:48/60` `MultiDuel.new(..., @match_log.match_stage)`.
- `rule/deck.rb:24` → `model/action_card.rb:311`:
  ```ruby
  d = STAGE_DECK[stage]
  d.each do |c| ...
  ```
- `STAGE_DECK` has 16 entries, so any stage from -1 to -16 selects a real stage deck and the duel runs normally.

**Rust:**
- `services/matching.rs:1549` passes `stage` through, and `db/match_log.rs:108` stores it.
- `services/game.rs:881/900` (also 964):
  ```rust
  let stage = n(ml.match_stage);
  ...
  stage: if stage_nil { usize::MAX } else { stage as usize },
  ```
- `rule/deck.rs:225`:
  ```rust
  let ids = self.m.stage_deck[stage].clone();
  ```
- -1 becomes `usize::MAX`, so the code takes exactly the "nil stage raises" path: an index panic in `World::new_multi_duel`.
  - `rescued` around `handle` (net.rs:662) catches it. The tokio mutex is not poisoned.
  - The duel is never created.

**Scenario:**
1. A modified client sends `cs_create_room(name, -1, RULE_3VS3, ...)`.
2. An ordinary player joins, and both sides reach the game server's `cs_match_start`.
3. Ruby plays the 3vs3 duel with `STAGE_DECK[15]`.
4. Rust logs a panic, and neither player gets a duel.
   - The joining player is an innocent victim, and the room looks normal in the room list.

**Watch server (secondary, LIKELY, low):** `services/watch.rs:1553` passes `stage: stage.max(0) as usize`.
- For -16..-1, Rust rebuilds the watched duel on stage 0 while Ruby uses `STAGE_DECK[stage]`. The deck size and card ids differ, so the viewer's replay diverges.
- For stage < -16, Ruby raises at `STAGE_DECK[stage].each` (`watch_real_duel.rb:65` only covers `deck_max`). Rust proceeds with deck 0.
- In an all-Rust deployment this matters only if a watch can be started for a match whose game never began.
- `RealDuel::new` (watch.rs:435) already uses `ruby_index` correctly.

**Fix:** resolve with `ruby_index(stage_deck.len(), stage)` and keep the panic only when that returns None. Do this in game.rs and in quest.rs:431 / raid.rs:785 (F3a); in watch.rs:1553 replace `.max(0)` with the same resolution.

### F2 (medium, CONFIRMED, still open from r13): Skill Drain with a negative chara index

- `rule/feats3.rs:2904` stores `current_chara_card_no.raw()`.
- `feats3.rs:2915`:
  ```rust
  let t = t as usize;
  ```
- `rule/override_feats.rs:105`:
  ```rust
  self.charas[foe][t as usize]
  ```
- These lines are unchanged at 94fb1df. With -1 they panic, where Ruby `foe.chara_cards[-1]` (`chara_card.rb:21777`, `21823`) works.
- Status: **still open**, as r14 reported.

### F3 (low, UNREACHABLE from clients, needs a negative or out-of-range DB value): Rust treats an index as missing (or panics) where Ruby counts from the end

| # | Ruby | Rust | Difference |
|---|---|---|---|
| a | Quest and raid duels use `STAGE_DECK[stage]` with `stage` from `quest_lands.stage` or the profound boss data | quest.rs:431, raid.rs:785: `stage as usize` → deck.rs:225 panic | Negative stage: Ruby uses a stage deck counted from the end; Rust panics on duel creation (in quest that runs inside its own catch_unwind) |
| b | avatar.rb:3068 `SEND_QUEST_BONUS[inv.quest.rarity]` | live_avatar_quest.rs:1223 `usize::try_from(rarity).ok()` | Negative rarity: Ruby pays the bonus at that index from the end (e.g. -1 → 500 gems); Rust pays nothing |
| c | monster_treasure_inventory.rb:59 `SLOTS2REWARD[t.slot_type]` (`[WEAPON_CARD, 0, EVENT_CARD]`) | duel_load.rs:726 and rule/live.rs:285: `match slot.unwrap_or(0) { 0 => WEAPON, 2 => EVENT, _ => 0 }` | See the list below the table |
| d | chara_card.rb:285/297/309/21913/21923 `CHARA_FEAT_EVENT_NO[fno]`, `CHARA_PASSIVE_SKILL_EVENT_NO[pno]` | chara.rs:178/188/189/202/203, override_feats.rs:55/63: `get(x as usize)` | Negative `feat_no` / `passive_skill_no`: Ruby registers the hooks of the last list entries; Rust registers none. `delete_feat_hook`/`regist_feat_hook` behave the same way |
| e | raid_controller.rb:503/508 `cc.set_state_raid(cc.status[b_id], ...)` | raid.rs:270/276 `b.id as usize` → chara.rs:271 `status.get_mut(id)` | Negative boss-buff id: Ruby sets `status[-k]`; Rust does nothing. The ids come from on_buff state ids (≥ 0), so this is effectively unreachable |

Details for F3c (two copies):
- slot_type -1 or -3: Ruby gives `EVENT_CARD` or `WEAPON_CARD`; Rust gives no reward.
- slot_type ≥ 3: Ruby builds `[nil, value, num]`; Rust gives no reward.
- NULL slot_type: Ruby raises TypeError; Rust gives `WEAPON_CARD`.

## Checked and equivalent (no difference)

**Client `:char` fields: 59 fields, all traced.**

| Field(s) | Ruby use | Rust | Status |
|---|---|---|---|
| `cs_chara_change.index` (game/quest/raid) | entrant.rb:624 `@chara_cards[i] && @hit_points[i]`, stored raw | entrant.rs:972 `ruby_index`, `CurNo::new(raw)` | same |
| ↳ every later use of the raw current index | 33 `[!=]= current_chara_card_no` sites in chara_card.rb / entrant.rb / duel_controller.rb / watch_controller.rb | `CurNo::is` (26 sites), `get_hps(e,true)` (feats1.rs:121), `chara.rs:345` `current`, duel_ctrl.rs:1443 raw compare. No comparison uses `.idx()` | same |
| ↳ arrays indexed by the raw index | entrant.rb:197–278 (`@hit_points`, `@weapon_cards`, `@sword_ap`…, `@default_weapon_bonus` Hash) | entrant.rs:163–351 `rget/rref/rset/ruby_index`; `default_weapon_bonus_mut` uses `try_from` (Hash semantics) | same |
| ↳ packets | on/off/update_buff_event, chara_change_action, update_feat_condition, update_cat_state, dead_count | all send `.raw()` | same |
| ↳ on_buff / update_buff | chara_card.rb:4107/4121 | chara.rs:383–386 `ruby_index`; chara.rs:358 `idx<0 → raw current` | fixed in r14; confirmed |
| ↳ damage_to_index | chara_card.rb:833/838 | feats.rs:563–574 raw compare, usize only in the non-current branch | same |
| ↳ override_my_feats `owner_index` | used only as an index | `idx()` | same |
| `cs_set_direction.dir` | compare only | entrant.rs:772 | same |
| `move/attack/deffence_card_add/remove.index`, `cs_card_rotate.table/index` | echoed into events | echoed | same |
| `cs_move_done.move` | `i.abs`, `i<=>0` | entrant.rs:916 | same |
| `cs_create_room.rule`, `cs_add_quickmatch_list.rule` | `DUEL_AP[rule]`, `DUEL_CARDS_NUM[rule]` | matching.rs:397/968/998 `ruby_index(2, rule)` | same (duel created only for 0/1 in both) |
| `cs_create_room.stage` | STAGE_DECK | **F1** | DIFF |
| `cs_create_room.option/level` | compare / store | same | same |
| `cs_quest_*.deck_index` | `chara_card_decks[deck_index]` | quest.rs:407, live_avatar_quest.rs:733/1141 `ruby_index`-style | same |
| `cs_quest_next_land.next_no` | `land_set[pos]`, `COLLUMN_PATH[dest%3]` | live_avatar_quest.rs:292/299 (len 15), 360 `rem_euclid`/`div_euclid` | same |
| `cs_update_slot_card_inventory_info.index/deck_position/card_position/kind` | `chara_card_decks[index]`, `index != 0` (raw), `cards[pos]`, `w_cards[pos]` | live_avatar.rs:1027/1051/1052 (raw `index != 0`), 1117/1120, avatar.rs:490/495 | same |
| `cs_draw_lot.kind` | `LOT_TIKECT_NUM[kind]` | live_avatar_items.rs:961 `ruby_index`; 953/978 guarded by `(0..3)` (test-hook path) | same |
| `cs_lobby_chara_select_panel.index` | `c[1][i]` | lobby.rs:1190 | same |
| `cs_request_rank_info.kind` | `case` | same | same |
| `cs_request_ranking_list.kind/offset/count` (data, raid data, raid rank) | `ret[st..en]`, `arrow_set[i+st]` | ranking.rs:446 `ruby_range` + 235 `ruby_index`; profound.rs:125 `ruby_range` + 1543 `st==0&&en==0` + 1651 `ruby_index` | same |
| `cs_update_tuto_play.type` | stored | player.rs:420 | same |
| `cs_debug_code.code` | admin `case` | — | same |

**DB values and arithmetic used as indexes.**

| Site | Status |
|---|---|
| live_avatar_duel.rs:46/52/138 (`LEVEL_EXP_TABLE`, `LEVEL_ENG_BOUNUS`, `DECK_LEVEL_EXP_TABLE`) `ruby_index` | same (deck level fixed in r14; confirmed) |
| live_avatar_items.rs:613 (level from 1) | same |
| live_avatar.rs:377, game.rs:273, matching.rs:334, watch.rs:1388, match_log.rs:39, achievement.rs:2001 (`current_deck`) | same |
| live_avatar.rs:388/398/418 (`0 < index` guard, client `:int`) | same |
| live_avatar.rs:885, duel_load.rs:282 (`deck_position` via `ruby_index(3)`) | same |
| avatar.rs:589/655, live_avatar_parts.rs:258/419 (`power_type`, `ruby_index(6)`) | same |
| combine.rs:363/374/394 (`.max(0)` times), 385/568/700 (`COMB_PASSIVE_SET`, `ruby_index`) | same |
| dialogue.rs:126–156 (`ret[level-1]`, grows and from end) | same |
| profound.rs:1859 (`dmg[chara_no]`, `ruby_index(3)`) | same |
| live_avatar_quest.rs:801 (`QFT_SET[timer]`) | same |
| live_avatar_quest.rs:417 (`MAP_REALITY[time]`): `try_from`; time comes from client `:int` or item constants, never negative | unreachable |
| live_avatar_quest.rs:1306 (`VALUE[num]`, num ≥ 0) | same |
| live_avatar_items.rs:183 (coins, range-guarded) | same |
| reward.rs:190/200 (`duel_result` internal), 211/214 (`LEVEL_CAP_*`, `ruby_index`), 400/416/458 (`win_num` ≥ 0) | same |
| passives.rs:787 `WIT_PASSIVE_RATES[4-hp]`: hp 0 or negative gives index ≥ 4; Ruby `nil[0]` raises, Rust panics | same (both raise) |
| feats2.rs:1707–1720 (`ret[bp-1]`, grow and from end) | same |
| deck.rs:446–454 (`insert(-1-i)`) | same |
| deck.rs:545 (`curse` `0..v as usize`): v comes from the constant `ACTION_EVENT_NO` (1..5) | unreachable |
| scripts.rs:274 (`REWARD_TYPE_STR[t]`, from end) | same |
| global_chat.rs:318 (clamped) | same |
| chat.rs:182/325 (`:int`, unsigned, `<` guard / `.get`) | same |
| watch.rs:280 (`ruby_index`), 435 (`ruby_index`), 508/646/655/663/686 (`.max(0)` = `n.times`) | same |
| scenario.rs:598, entrant.rs:1034/1043/1110/1278, feats3.rs:2726/2740, rule/mod.rs:82–357, duel_ctrl.rs:821/923/1002/1420, passives.rs:61–87: internal enumerated indexes | same |
| `take(n as usize)` / `0..n.max(0)` (feats1:30/1000, feats2:116/1632, feats3:1701/2443/3470/3829, passives:230/557, traps:141, reward:453): each ports a Ruby `n.times` / `aca[n] if aca[n]` | same |

**`rand(len)` over a possibly empty array.** In Rust `World::rand(0)` returns 0 and `below(0)` underflows; Ruby gives a Float and `[][0.x]` is nil.
- These sites are all guarded by an `is_empty`/`get` check or have a non-empty source:
  - matching.rs:1406/1416, profound.rs:516, live_avatar_quest.rs:466/1587, live_avatar_items.rs:902.
  - feats.rs:526 (`idxs.is_empty()` return, as Ruby :781).
  - feats1.rs:382/1484/1568/1641/1807; feats2.rs:1482; feats3.rs:481/1253/1325/1742/2370/2432/2527/2927/2931/3344; passives.rs:1279/1287; traps.rs:225.
  - reward.rs:661/679; duel.rs:142/151 (constant filler list).
- feats3.rs:1726 (`mv` is empty only for distance ∉ 1..3, which cannot happen) and combine.rs:1023 (`l` has 3 entries): unreachable.

**Other Ruby subscript constants checked (Hash or not index-driven):**
- `WEAPON_EFFECTS`, `ITEM_EFFECTS`, `QUEST_AREA_MAP_LIST`, `DUEL_RULE_ACHIEVEMENTS`, `EVENT_ITEM_POINTS`, `TOTAL_EVENT_RANKING_ITEM_POINT`, `CMB_PASSIVE_MATERIAL_PASS_SET`, `COMB_NORMAL_TYPE_PARAM_ID_RULE`, `EX_FEATS` are Hashes.
- `CPU_POP_TABLE` is all false. `COIN_SET` (`up_tree`) and `CPU_CHARA_CARDS` (`enemy_chara_card_no`) are reached only from dead code (`get_data_csv_str`, a non-receive `cs_request_growth_tree_info`).
- `MOD_LIST` is guarded by `> 0`.
- `EVENT_REWARD_ITEM[@duel_result]` takes an internal value.

## Coverage stats

- Client `:char` fields: 59/59 traced.
- Rust `as usize` sites in scope: 171/171 classified. Of these, 4 are DIFF (F1 game.rs:900/964 and watch.rs:1553; F2 feats3.rs:2915 + override_feats.rs:105; F3a quest.rs:431 + raid.rs:785; F3e raid.rs:270/276). F3b, F3c and F3d come from `try_from`, a `match` and `.get` sites, not from `as usize`.
- Ruby `current_chara_card_no` comparisons: 33/33 mapped, all raw.
- Ruby constant-subscript sites: 70 constants reviewed. Hash, dead or guarded ones are noted above.

## Summary

- **Medium:** 2.
  - F1 is new and client-reachable: a negative room stage stops PvP duels from starting.
  - F2 (Skill Drain) is still open from r13.
- **Low, data-only:** 1 group of 5 items (F3a–e).
- Re-confirmed fixed: r12/r13 `on_buff` and deck level.
