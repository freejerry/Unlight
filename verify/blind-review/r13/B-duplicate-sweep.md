# Round 13 B: duplicate-port sweep ("fixed in one place, missed in another")

Tree: local branch `rb` (rust-backend 78b3098). Read-only review. Skipped: tests, the probe, quest-sim and duel-trace bins, rule/trace.rs, fixtures, tools/compare and tools/legacy, and all *.md files. Comments that claim Ruby parity were ignored.

## Method

1. I listed the fix patterns from `git diff c0c9197 rb -- server-rs/crates` and from the r9–r12 reports, then confirmed each in the code.
2. For each pattern I grepped `crates/*/src` for every occurrence and judged each one against its Ruby counterpart.
3. I located helpers that exist in more than one copy and compared the copies.

Client reachability:
- A negative value can come only from a `:char` field. `:int` fields are unpacked with `unpack('N')`, so they are unsigned.
- A nil can come from a truncated packet, where the last field `unpack`s past the end.

I listed every client `:char` field (command.rb:97/99 plus all `cs_*` definitions) and traced each one.

## Pattern x site table

| Pattern | Sites checked (Rust) | Result |
|---|---|---|
| Negative index -> `ruby_index` | services: chat.rs:325 (`:int`, so unsigned, OK); matching.rs `ap_of` (ruby_index, OK); quest.rs:407 (OK); lobby.rs:1190 (OK). db: live_avatar.rs:388/399/419 (`0 < index` guard, OK); live_avatar_quest.rs:293/299/733 (OK); duel_load.rs:533 (OK); live_avatar_money.rs:586 (OK); profound.rs:127 and ranking.rs:446 `ruby_range` (the copies agree); scenario.rs:598 (internal i); **live_avatar_duel.rs:137 (r12, still open)**; live_avatar_items.rs:613 (level starts at 1, OK). rule: entrant.rs `chara_change`/`CurNo` (OK); feats.rs:573 (OK); entrant.rs:1034/1043/1110 (callers pass enumerated indexes, OK); **chara.rs:383 `on_buff` (r12, still open)**; **feats3.rs:2915 + override_feats.rs:105 skill drain (NEW, F1)**; feats3.rs:2726/2740 (enumerated, OK); `take(n as usize)` sites feats2:116, feats3:1701/3470/3829, passives:557 (all guarded) | 1 new, 2 still open |
| `cards` sort with a nil `position` (`positon=` typo raises) | duel_load.rs:507 `deck_cards_id` (guard); live_avatar.rs:1112 `slot_check` (guard); matching.rs:344 (guard); achievement.rs:1600, 2012 (guard); **duel_load.rs:236 `deck_cards` (COALESCE, no raise: F3)**; **avatar.rs:398 `deck_cards` (no guard, masked by F2)**; **live_avatar.rs:1001 `position_list_card` (no raise: F4)** | 2 diffs |
| NULL column read as 0 where Ruby raises or keeps nil | **avatar.rs:104 `CardInv.position: i64` (F2)**; **live_avatar_quest.rs:606 `quest_progress` event branch (F6)**, :1731 (F6); **match_log.rs:38 (F5)**; **live_avatar_quest.rs:982 and :1095 current_deck (F5)**; live_avatar_profound.rs:457 (duel_deck raises first, OK); avatar.rs:1127 (`current_deck\|\|0` in Ruby, OK); avatar.rs:1048–1050 (`\|\|0` in Ruby, OK); **live_avatar_money.rs:592 (F8)**; quest.rs:629 story_no (F9) | 6 diffs, all low except F2 |
| current_deck / duel_deck resolution | game.rs:272, matching.rs:326, quest.rs:304, watch.rs:1387, achievement.rs:1990, live_avatar.rs:375 (fixed); match_log.rs:38, live_avatar_quest.rs:982/1095 (stale: F5) | 3 stale |
| Cost-condition parse `([\d~]+):(\d+)` + `check_condition` | live_avatar_quest.rs:1103 treasure (fixed); matching.rs:1386 cpu room (fixed); **duel_load.rs:432 `cpu_deck_id` (stale: F7)** | 1 stale |
| `String#hex` | live_avatar_money.rs:273 (ASCII ISSPACE, fixed); **unlight-srp lib.rs:31 `trim_start` (r12 L1, still open)** | still open |
| `String#to_i` / `to_f` whitespace and parse | achievement.rs:165 (fixed; global_chat and regist::split_ints delegate to it); rule/feat.rs:287 (only regex digit captures reach it: OK); combine.rs:135 `param1_value` (`trim_start`); avatar.rs:127 `param1()` (`trim().parse::<i128>()`); profound.rs:106 `ruby_to_f` (`trim_start`, no `.5`/`1e3`) — all operator data (F10) | low |
| `String#split` trailing empties | 4 `ruby_split` copies (duel_load, live_avatar, achievement, feat) agree for the non-space separators they get | OK |
| char vs byte length | data.rs:375/381, raid_rank.rs:99 (UTF-8 names, `size` counts chars, OK); player.rs:215 salt (OK); watch.rs:124 (OK) | OK |
| nil bound as `= ?` vs `IS NULL` | 45 `IS ?` sites; the `= ?` sites in ranking_update.rs bind a non-nil i64 server_type; dialogue.rs:70 and live_avatar_quest.rs:1582 bind non-nil values | OK |
| `cpu_player` cache read first | duel_load.rs:381 `cpu_player_id`, scripts.rs:126 (now reads the cache; the len==1 path goes through `cpu_player_id`) | OK |
| Event raised inside vs before the chain (`push_vals`/`push_raising`) | Every `push(AchEvent::..(n(..)))` / `qpush(..n(..))` site checked. live_avatar_parts:271–291 (values just set), live_avatar_duel:36/148/151/213 (non-nil after save, or no Game listener), live_avatar_quest:920/947/1687 StateUpdate `n(inv.quest_id)` (NULL quest_id only, data) | low, folded into F6 |
| `rand(n)`, n<=0 | `World::rand` (fixed); every `kernel_below` site; raid.rs:844 fallback `k.max(1)` only receives `PRF_SCORE_RAND_BASIS*2` | OK |
| Float `to_i` of ±Inf/NaN | feats1.rs:1052 hell (fixed with `float_to_i`); `Num::to_i` (num.rs:62, `f as i64` saturates) at feats2.rs:636 darkness_song (`tmp_power / feat pow`), feats3.rs:1343 schneepart (F11) | low, data only |
| Sort on mixed nil / stability | ranking_update.rs:138/320 (nil filtered like Ruby); rule/ sorts (reviewed in r12) | OK |

## Findings

### F1 (medium, CONFIRMED). Skill Drain: a negative current chara index panics the engine; it is the same pattern as the r12 `on_buff` finding.

**Ruby** `chara_card.rb:21764` and `:21777–21791`:
```ruby
@skill_drain_target_chara_index = duel.tmp_damage > 0 ? foe.current_chara_card_no : nil
...
return if foe.chara_cards[@skill_drain_target_chara_index].get_feat_ids.size == 0
```

**Rust** `rule/feats3.rs:2904`, `:2915–2917`, and `rule/override_feats.rs:105`:
```rust
let v = if self.duel.tmp_damage > 0 { V::I(self.ents[foe].current_chara_card_no.raw()) } else { V::Nil };
...
let t = t as usize;                          // -1 -> usize::MAX
if self.get_feat_ids(foe, t).is_empty() {   // self.charas[foe][t] panics
V::I(t) if self.charas[foe][t as usize].row.charactor_id != GREGOR => Some(t as usize),
```

**Trigger:**
1. The foe sends `cs_chara_change(-1)`. The index is a `:char` field, and the r12 fix keeps the raw -1, so `current_chara_card_no.raw() == -1`.
2. The owner's FEAT_SKILL_DRAIN hits.

**Effect:** Ruby uses `chara_cards[-1]`, the last card, and the duel continues. Rust indexes with `usize::MAX`, panics, and the duel freezes. In PvP the honest player's duel is the one that freezes.

**Fix:** use `CurNo::idx()` or `ruby_index`. `chara.rs:383` `on_buff` (r12) is still unfixed too.

### F2 (medium, CONFIRMED). A NULL `card_inventories.position` is decoded as non-nullable `i64` in `AvatarState::load_decks`. The Data login and every deck-cost lookup then fail, where Ruby tolerates it.

**Rust** `db/avatar.rs:100–105` and `load_decks` (`:328`):
```rust
pub struct CardInv { pub id: i64, pub chara_card_deck_id: Option<i64>, pub chara_card_id: Option<i64>, pub position: i64 }
"SELECT id, chara_card_deck_id, chara_card_id, position FROM card_inventories WHERE chara_card_deck_id = ? ..."
```
Every other card row type keeps `position: Option<i64>` (`CardRow`, `deck_card_rows`).

**How the NULL gets in, from a client:** send `cs_update_card_inventory_info(inv_id, 0, <position missing>)` as a truncated packet. `lobby.rs:669` passes `None`, and `live_avatar.rs:983` writes `position = NULL` (Ruby `a.position = nil`, the same write). The card is now in the binder with a NULL position.

**Ruby afterwards:**
- `deck_clean_up_all` skips the binder (`avatar.rb:1408 unless deck == self.binder`).
- `deck_position_list_str` joins the nil as "".
- `current_cost` / `current_chara_cost` never read `position` to compute a cost.
- So the Data login, the avatar info, the quest start and cost matching all work.

**Rust afterwards:** `load_decks` returns sqlx `UnexpectedNull`, so these all fail:
- the DataServer login (`data.rs:106`),
- `deck_current_cost` / `deck_current_chara_cost` (`avatar.rs:347/356`, which load every deck of the avatar), and through them:
  - every quest battle start with an enemy (`quest.rs:306`, computed eagerly even for non-cost CPU data),
  - the cost-type CPU room (`matching.rs:1384`),
  - the cost treasure (`live_avatar_quest.rs:1100`),
  - the chara-vote achievement (`:1281`).

**Effect:** the player's own account is unusable on Rust but works on Ruby. This is the "NULL column read" pattern; here it is client-reachable.

### F3 (low/medium, CONFIRMED). `duel_load::deck_cards` orders by `COALESCE(position, 2)`, so a nil position never raises. The other five ports of `CharaCardDeck#cards` raise.

**Ruby** `chara_card_deck.rb:70–83`: with two or more inventories and a nil position, `a.positon = 2` raises NoMethodError.

**Rust** `db/duel_load.rs:236–240`:
```rust
"... WHERE ci.chara_card_deck_id = ? ORDER BY COALESCE(ci.position, 2), ci.id"
```
This emulates the typo'd assignment as if it worked. It is used by `deck_card_ids` (game.rs:294/983/1033, raid.rs:777, quest.rs:422/636, watch.rs, match_log.rs:42) and by `load_deck` (MultiDuel's `deck.cards`).

**Client-reachable path:**
1. Put two or more cards in deck 1, one of them with a NULL position (the truncated packet from F2 with index 1).
2. Note that F2 then breaks the Data login in Rust, but an already-open session continues.
3. Go to Raid and start a profound duel.
   - Ruby: `MultiDuel.new` -> `deck.cards` raises, and the battle is not created.
   - Rust: the duel starts, with the NULL card ordered as position 2.

Quest and Match pre-checks go through the guarded copies (`deck_has_chara` -> `deck_cards_id`; `deck_cards_size`), so they raise in both versions before the duel.

**Copy in avatar.rs:** the same `cards` copy in `avatar.rs:398–401` (`deck_clean_up_all`, `quest_clear_log`) has no guard either. It cannot be reached today, because F2's decode error fires first.

### F4 (low, CONFIRMED). `removed_deck_remain_card_update` sorts a nil position silently; Ruby's `position_list_card` raises.

**Ruby** `chara_card_deck.rb:302`:
```ruby
self.card_inventories.sort{|a,b|(a.position <=> b.position)if a&&b&&a.position&&b.position}
```
A nil from the block raises ArgumentError ("comparison ... failed") whenever there are two or more items and one position is nil.

**Rust** `db/live_avatar.rs:1000–1001`:
```rust
let mut list = deck_card_rows(&self.pool, old).await?;
list.sort_by_key(|c| c.position);   // None sorts first
```
Rust then renumbers every card, writing position 0 over the NULL.

**Trigger:**
1. Deck 1 holds A (NULL position, via the truncated packet) plus B and C.
2. Move B to another deck.
3. Ruby raises after B's save, and A stays NULL.
4. Rust rewrites A=0 and C=1 and returns success (the client gets no error).

### F5 (low, CONFIRMED). The `duel_deck` / `chara_card_decks[current_deck]` fix was not applied to three copies: a NULL `current_deck` becomes the binder.

The fixed versions are game.rs:272, matching.rs:326, quest.rs:304, achievement.rs:1990 and live_avatar.rs:375, which all raise "no implicit conversion from nil to integer".

Stale copies:
- `db/match_log.rs:38` `start_match` (Ruby `match_log.rb:160 a_avatar.duel_deck.cards_id`):
  ```rust
  let cur = cur.flatten().unwrap_or(0);
  ```
- `db/live_avatar_quest.rs:982` `duel_deck_cards`: `self.deck_at(n(self.row.current_deck))`. Ruby `quest_controller.rb:112 @avatar.duel_deck.cards_id(true)` raises after `quest_start` has been committed.
  - Separately, when `current_deck` points past the decks, Rust logs `[]` where Ruby raises NoMethodError on nil.
- `db/live_avatar_quest.rs:1095` `allocated_treasure`: `self.deck_at(n(row.current_deck))`. Ruby `treasure_data.rb:97 avatar.chara_card_decks[avatar.current_deck].current_cost` raises TypeError. Rust computes the binder's cost and may hand out a different treasure.

All three need an operator-made NULL in `avatars.current_deck`.

### F6 (low, CONFIRMED). The NULL `quest_flag` fix (event_flag_opt) was applied only in achievement.rs. `quest_progress` still turns a NULL event flag or clear count into 0.

**Rust** `db/live_avatar_quest.rs:606–607`:
```rust
let (f, c) = AvatarState::event_flag(&self.pool, self.id(), ev).await?;   // unwrap_or(0) inside
Ok((Some(f), Some(c)))
```
The non-event branch keeps `None`, and callers then raise (`nm(flag, "+")`, and "comparison of Integer with nil" for clear_num).

**Ruby** `avatar.rb:2763–2792` / `:3650–3662` read `eqf_inv.quest_flag` raw.

**Effect:** with a NULL `event_quest_flag_inventories.quest_flag` or `quest_clear_num`:
- Ruby raises in `quest_clear_capaciry?`, `quest_flag_capacity`, the boss search and similar paths.
- Rust treats the value as 0.

The same stale pattern appears at `:1731` (`event_quest_map_skip`: Ruby `avatar.rb:3585 eqf_inv.quest_flag + i` raises on nil). StateUpdate `n(inv.quest_id)` at `:920/:947/:1687` is the event-pack variant of this pattern; DeckStateUpdate and Treasure were fixed with `qpush_raising`.

### F7 (low, CONFIRMED). `cpu_deck_id` cost allocation is a third copy of the `([\d~]+):(\d+)` and `check_condition` logic; the other two were fixed and this one was not.

**Ruby** `cpu_card_data.rb:99–104`, the same code as `treasure_data.rb:98–103`:
```ruby
cost_conditions = self.chara_card_id.split(",").map{ |s| s.scan(/([\d~]+):(\d+)/)[0] }
range = cond[0].split("~", 2).map{ |n| n.to_i }      # nil cond raises
if range[1] == 0 ... else range[0] <= value && value <= range[1]   # nil range[1] raises when range[0] <= value
```

**Rust, fixed copies:** `live_avatar_quest.rs:1103–1116` and `matching.rs:1386–1398`. Both use the regex, bail on no match, and bail on a nil upper bound.

**Rust, stale copy** `db/duel_load.rs:432–438`:
```rust
let Some((range, id)) = cond.split_once(':') else { continue };          // Ruby raises
let range: String = range.chars().rev().take_while(|c| c.is_ascii_digit() || *c == '~')...
let (lo, hi) = (r.next().unwrap_or(0), r.next().unwrap_or(0));           // "5:12" -> hi 0 -> lo < cost
```
It also matches on the first `:` rather than at the regex's first match (`"x:1~2:3"`).

The input is operator data in `cpu_card_datas.chara_card_id`. Related: quest.rs:303–308 computes the cost eagerly, so a NULL `current_deck` raises even for non-cost CPU data, where Ruby does not.

### F8 (low, LIKELY). The selectable-item reward passes missing elements as 0. The nil-to-`get_treasures` fix was applied only to the quest treasure.

**Rust** `db/live_avatar_money.rs:592`:
```rust
self.ach_live().get_treasures(g(0).unwrap_or(0), g(1).unwrap_or(0), g(3), g(2).unwrap_or(0), false)
```
**Ruby** `avatar.rb:4729 get_treasures(item[0], item[1], item[3], item[2], false)` with nil elements. The quest path uses `get_treasures_lit` (live_avatar_quest.rs:1077) to keep nil.

**Trigger:** an achievement `items` entry like `S1/2` (fewer than 4 fields). Ruby passes a nil num (`nil.times` raises, or a nil type matches no `when`); Rust gives 0 items. Operator data only.

### F9 (low, CONFIRMED). Quest clear dialogue when `story_no` is NULL.

**Rust** `services/quest.rs:629–631`: `story_no` goes through `n()`, so `story != 0` is false and the block is skipped.

**Ruby** `quest_controller.rb:659`: `nil != 0` is true, so it runs the dialogue block. That block raises on an empty deck (`cards.first.charactor_id`) before `reset_current_param`, or queries `level IS NULL`.

Related: the Rust parent id `n(first.parent())` turns a nil parent into `chara_id = 0`, where Ruby queries `chara_id IS NULL`. Operator data.

### F10 (low, operator data). The `String#to_i` / `to_f` copies differ from the fixed `achievement::ruby_to_i`.

- `combine.rs:135 param1_value` uses `trim_start()`, which strips Unicode whitespace, and accepts `_` anywhere (leading, doubled).
- `avatar.rs:127 SlotInv::param1` uses `s.trim().parse::<i128>()`: `"12abc"` gives 0 (Ruby 12), and `"1_0"` gives 0 (Ruby 10).
- So the two Rust ports of `combine_param1_str.to_i` disagree with each other. `combine_param1_upper/lower` in the slot info string can differ from the combine engine's value for the same row.
- `profound.rs:106 ruby_to_f` (ttl): `trim_start` is Unicode, and `".5"` gives 0.0 (Ruby 0.5), `"1e2"` gives 1.0 (Ruby 100.0).

The server writes clean digits, so this needs operator-edited rows.

### F11 (low, data only). Float `to_i` of Infinity/NaN: the `float_to_i` fix was applied only to `finish_hell_feat`.

**Rust** `rule/num.rs:62 Num::to_i` uses `Num::F(f) => f as i64`, which saturates. Ruby raises FloatDomainError.

**Reachable** only when a Float numerator is divided by a feat pow of 0:
- `feats2.rs:636` `(tmp_power / p).to_i()` (darkness_song),
- `feats3.rs:1343` `(tmp_damage / Feat.pow).to_i()` (schneepart).

A zero pow in the `feats` table is required.

### Still open from r12 (re-verified, not counted as new)
- `rule/chara.rs:383` `on_buff` `a(1).i() as usize` (negative chara index).
- `unlight-srp/src/lib.rs:31` `ruby_hex` `trim_start()` (Unicode whitespace).
- `db/live_avatar_duel.rs:137` `DECK_LEVEL_EXP_TABLE.get(level as usize)` (negative deck level).

## Duplicated helpers compared
| Helper | Copies | Agree? |
|---|---|---|
| `ruby_split` | duel_load.rs:474, live_avatar.rs:153, achievement.rs:202, rule/feat.rs:365 | yes (non-space separators only) |
| `ruby_range` | profound.rs:125, ranking.rs:446 | yes |
| `ruby_to_i` | achievement.rs:165 (global_chat delegates); rule/feat.rs:287 | differ on whitespace, `_` and overflow; feat's copy only gets regex digit captures, so no effect |
| `ruby_hex` | live_avatar_money.rs:273, unlight-srp lib.rs:30 | differ (Unicode `trim_start`, r12) |
| `combine_param1_str.to_i` | combine.rs:135, avatar.rs:127 | differ (F10) |
| `CharaCardDeck#cards` | 7 ports | 2 differ (F3) |
| `duel_deck` / current_deck | 9 ports | 3 differ (F5) |
| cost condition parse | 3 ports | 1 differs (F7) |
| event quest flag read | `event_flag` vs `event_flag_opt` | quest_progress uses the 0-defaulting one (F6) |
| `n()` | profound.rs:97, live_avatar.rs:128 | identical |

## Coverage
- 14 fix patterns were swept, about 190 sites judged against Ruby, and 10 helper families compared.
- The 59 client `:char` fields were all traced to their handlers or the engine.

## Summary
- **New findings (11):**
  - Medium (2): F1, the Skill Drain negative index; F2, the non-nullable `CardInv.position`, which is client-reachable and breaks the Data login and quest start.
  - Low/medium (1): F3, `deck_cards` COALESCE.
  - Low (8): F4–F11.
- **Still open from r12 (3):** `on_buff`, SRP `ruby_hex`, deck level table.
