# Round 44 B: cross-server interleaved writes (rust-backend 958e7bd)

Read only. I followed the blindness rules and ignored parity claims in Rust comments. Both sides were read from `git show 958e7bd` (extracted to `r44/src`, with tests/ and *.md removed).

I checked Sequel 4.49 behaviour with real Ruby 2.7.8 and sqlite3 1.3.13 (`r44/rb/seq.rb`). It confirms four things:
- (a) `x += d` followed by a clamp back to the old value keeps the column in `changed_columns`, so `save_changes` writes it.
- (b) `save_changes` writes only the changed columns, so a column another connection changed meanwhile survives. The run's final row keeps the other writer's `exp_pow = 150`.
- (c) `save` on an existing row writes every loaded column, `created_at` included.
- (d) `refresh` clears `changed_columns`.

There is no `Avatar#update` override and no `Model#update` call anywhere in Ruby. The only dataset updates are the two `ItemInventory.filter(...).update(:state=>…)` calls in `set_result_image`. Rust ports them as plain dataset UPDATEs without `updated_at` (lobby.rs:438/447), which is the same.

## (A) Sites traced

### A1. Ruby full-row `save` on an existing row (the only true "overwrite every column" pattern)

I classified all 65 `save` calls in model/, controller/ and rule/. Every one except the rows below is on a `.new` object (an INSERT).

| Ruby | Row, and who else writes it | Rust | Status |
|---|---|---|---|
| total_ranking.rb:121/126 `r.save` (Game set_result, Lobby reset_bp, Quest point) | total_*_rankings, fresh-loaded in the same method | live_avatar_items.rs:769 `TotalRow::save`: every column, created_at included | same |
| weekly_*_ranking `w.save`, estimation_ranking, total_chara_vote_ranking | script/batch only | ranking_update.rs (r17) | same |
| avatar.rb:4816 `ai.save` (send_quest, Xmas 2014 swap) | avatar_quest_inventories; the only writer at that moment is the same Quest connection | live_avatar_quest.rs:1498: writes `quest_id` only | column set differs, unreachable cross-server (F2) |
| chara_card_deck.rb:272 `ret.save` after `create` (CPU deck) | the CPU deck just created | duel_load.rs:787: `updated_at` only | values are identical to the row just read back; no observable difference |

### A2. Avatar columns: writer per server, Ruby method → Rust, and the column set

All of these are `save_changes` in Ruby (only the changed columns) and per-column "write only if changed" in Rust (`LiveAvatar::save(cols)`, live_avatar.rs:367). Refresh points are as mapped in r31/r34. In this table, "same" means the column set and the base value (cached or refreshed) match.

| Column(s) | Servers | Ruby | Rust | Status |
|---|---|---|---|---|
| exp (+level, energy_max, energy on level up) | Game, Quest, Raid (`r=false` at raid :590), Lobby items | avatar.rb:1497-1510 | live_avatar_duel.rs:32-90 | same (energy_max only if the bonus ≠ 0; energy only if `<`) |
| gems | Game, Quest, Raid, Lobby shop/items, any achievement `TG_GEM` (Lobby, Quest, Raid, Data, Game) | :1534, :2477-2546 (shop reads `self.gems` before `coins` refreshes) | live_avatar_duel.rs:99, live_avatar_items.rs:262/312 (same stale read), achievement.rs:2449 | same; the shop lost-update bug is reproduced |
| energy, last_recovery_at | Lobby (quest get, items), Quest (send_quest, next_land), Game (duel_energy_use), Raid | :1612-1707 | live_avatar.rs:557-645, live_avatar_quest.rs:563 | same (`energy` skipped when x = 0, as Sequel does) |
| free_duel_count | Game (decrement after refresh), Lobby (`reset_free_duel_count`, no refresh) | :3793, :3801 | live_avatar.rs:683, live_avatar_duel.rs:236 | same; both compare with the in-memory value |
| win/lose/draw/point | Game set_result (refresh), Lobby items reset_result/reset_bp (no refresh) | :1559-1572, :3533-3546 | live_avatar_duel.rs:166, live_avatar_items.rs:572-605 | same. The `point` clamp to 0 is marked by Ruby and skipped by Rust, but it is written in the same UPDATE as `lose` with the value just refreshed, so nothing is observable. |
| quest_flag, quest_clear_num, floor_count, quest_point | Quest (quest_delete, dirty then `save_changes`), Lobby/Quest items | :3557-3576, :3712, :3042-3086, :4933 | live_avatar_quest.rs:1225-1253 (`orig` diff after `sync`), :1745-1777, :1566, :1389 | same |
| current_deck | Lobby, Raid (`update_current_deck_index`, no refresh) | :1266 | live_avatar.rs:450 | same (see C4) |
| energy_max, friend_max, part_inventory_max | Lobby items | :3501-3528 | live_avatar_items.rs:544-570 | same |
| sale_type, sale_limit_at | Lobby only (`clear_notice`; Data's `set_one_day_sale_start_check` is off: ONE_DAY_SALE_FLAG false) | :4875 | live_avatar.rs:721: always both columns | sale_type is written even when unchanged; single writer, so unobservable (M16 class) |
| favorite_chara_id | Lobby | :4908 | live_avatar.rs:735-750 | same |
| recovery_interval, quest_inventory_max, exp_pow, gem_pow, quest_find_pow: part attach/detach | Lobby (equip/unequip/drop), Data and Lobby create (expiry at login) | avatar_part.rb:177-227 on `pi.avatar` (= `@avatar` through the one_to_many reciprocal) | Lobby: live_avatar_parts.rs:253 `set_stat` (keeps the raw-vs-clamp marking). Data: db/avatar.rs:680 `detach_effect` | Lobby same; Data **F3** |
| the same five: `all_equiped_parts_check` + `save_changes` | Data `do_login`, Lobby `cs_create_avatar` | avatar.rb:3865-3870 | db/avatar.rs:773-830 | **F1** |

### A3. Other shared rows

| Row | Writers | Ruby | Rust | Status |
|---|---|---|---|---|
| achievement_inventories progress/state/code/avatar_id | every server's achievement engine on its own cached list, with `ai.refresh` before `cond_check` | achievement_inventory.rb:58-120, achievement.rb counters | achievement.rs:1083-1290: per-column diff on the shared `Arc<Mutex>` row, `reload_inv` = `ai.refresh` | same |
| avatar_notices.body | Lobby, Quest, Raid, Data, Game (append), Lobby/Raid (clear/type_message) | `write_notice` refreshes the avatar, then reloads the association; `clear_body`/`get_*_type_message` call `refresh` | live_avatar.rs:772-794, achievement.rs:2203 (fresh SELECT, then append) | same |
| item_inventories state/use_at | Lobby, Quest, Raid `use_item` (fresh `ItemInventory[id]`) | item_inventory.rb:56-73 | live_avatar_items.rs:402-498 | same (both columns always change) |
| chara_card_decks status | Quest (start/clear), Raid/RaidData (`send_prf_info`), Data (`quest_all_out`) | `save_changes` | live_avatar_quest.rs:756 `set_deck_status` (diff), db/avatar.rs:585 | same |
| chara_card_decks exp/level/max_cost | Game, Quest, Raid `set_duel_deck_exp` (duel_deck refresh) | chara_card_deck.rb:516-533 | live_avatar_duel.rs:114 (fresh SELECT, then diff) | same |
| card_inventories / chara_card_slot_inventories deck moves | Lobby only (edit, exchange, combine, coins); other servers only INSERT | `save_changes` | live_avatar.rs:1079 (both columns if either changed), :1170 (diff), combine.rs:482 (diff, 06 #6 now fixed) | single writer, unobservable |
| part_inventories | Lobby (equip/drop), Data/Lobby login expiry | part_inventory.rb:65-115 | live_avatar_parts.rs:130 (diff); db/avatar.rs:669 always writes `used` | **F4** |
| avatar_quest_inventories | Quest only (one connection per player) plus Data `quest_all_out` at login | avatar_quest_inventory.rb | live_avatar_quest.rs:166-196, :1523; db/avatar.rs:573 | **F2, F4** (column sets) |
| event_quest_flag_inventories | Quest, Lobby items | fresh `get_avatar_event`, then `save_changes` | live_avatar_quest.rs:660-731 (fresh read, then diff) | same (T6 has been replaced by a read-then-write) |
| profound_inventories / profounds | Raid, RaidData | `save_changes` | profound.rs (r17) | same |
| players | Auth (session/ip/state), Lobby (login_at), every server's logout | `save_changes` after `refresh` | player.rs:584-690, lobby.rs:323 | same |
| friend_links | Lobby (several processes) | T3 known | — | known |

## (B) Findings

None of these is reachable in normal single-connection play. All are column-set differences that only show when another process writes the same row inside a few-millisecond window. Ruby (save_changes) and Rust (fixed column list) then end with different final rows.

### F1 (low, CONFIRMED in code, race-only): Data/Lobby `get_avatar_info_set` writes all five part-stat columns when any one changed

- Ruby avatar.rb:3869-3870 with avatar_part.rb:139-164:
  ```ruby
  self.all_equiped_parts_check   # self.recovery_interval=, quest_inventory_max=, exp_pow=, gem_pow=, quest_find_pow=
  self.save_changes
  ```
  Each setter marks its column only if the value differs from `@avatar`'s in-memory value. Only those columns are written (verified: `[:changed_cols_stale, [:recovery_interval]]`).
- Rust db/avatar.rs:807-829:
  ```rust
  let changed = r.recovery_interval != Some(recovery) || ... ;
  if changed { "UPDATE avatars SET recovery_interval = ?, quest_inventory_max = ?, exp_pow = ?, gem_pow = ?, quest_find_pow = ?, ..." }
  ```
- Interleaving:
  - t0: Data `do_login` loads the avatar (exp_pow 100, gem_pow 100). Then deck_clean_up_all, quest_all_out and get_apology_items run.
  - t1: Data's `get_equiped_parts_list` reads the parts, including part P1 (exp +50) that the Lobby equipped just before.
  - t2: the Lobby equips P2 (gem +50) and writes gem_pow = 150.
  - t3: Data saves.
  - Ruby: only exp_pow differs from the in-memory value, so it writes `exp_pow = 150`. Final row: exp_pow 150, **gem_pow 150**, consistent with P2 being equipped.
  - Rust: writes all five. Final row: exp_pow 150, **gem_pow 100** while P2 is still equipped. Gem rewards lose the +50% until the next Data login recomputes the stats.
- Reachability: two Lobby equips inside one Data login handler. Data and Lobby are normally both connected at client start, but the window is only milliseconds. LIKELY reachable in theory, rare in practice.

### F2 (low, CONFIRMED in code, unreachable with one Quest connection): quest-present writes use a fixed column set

- `send_avatar`:
  - Ruby avatar_quest_inventory.rb:136-141 uses `save_changes`. For a quest that is being re-sent (status already QS_PRESENTED), `status` is not written.
  - Rust live_avatar_quest.rs:1520-1524 always writes `before_avatar_id, avatar_id, status`.
- Xmas swap:
  - Ruby avatar.rb:4816 uses a full-row `ai.save` (every column of the snapshot loaded at :4760).
  - Rust live_avatar_quest.rs:1498 writes `quest_id` only.
- Interleaving: a second writer of the same row between `AvatarQuestInventory[qi_id]` and the save. Example: Data's `quest_all_out` clearing it.
  - Ruby keeps the other writer's `status` (send_avatar), or restores the snapshot's progress, deck_index and hp (full save).
  - Rust sets PRESENTED, or keeps the other writer's values.
- Reachability: every quest-inventory command lives in quest_controller, and `quest_all_out` only touches INPROGRESS/SOLVED/FAILED rows, while send_quest requires `unsolved?`. So there is no cross-server writer for an unsolved row. UNREACHABLE unless one player holds two Quest-server sessions at once.

### F3 (low, CONFIRMED in code, practically unreachable): Data-side part expiry ignores Sequel's raw-before-clamp marking

- Ruby avatar_part.rb:180-183 (`recovery_interval += v*60`, then clamp to AVATAR_RECOVERY_SEC) and :223-224 (`quest_find_pow`, clamp to 100):
  - When the old value is already at the cap, the clamp restores it, but the column stays changed. `@avatar.save_changes` then writes the in-memory value (verified: `UPDATE avatars SET recovery_interval = 1800`).
  - With a second writer in between, Ruby overwrites the other writer's value with its stale one.
- Rust: the Lobby path keeps this behaviour (live_avatar_parts.rs:253 `set_stat(raw, v)`). The Data/Lobby-login path does not: db/avatar.rs:684/691/702 writes only when `*slot != Some(val)`.
- Trigger: a part with shorten_recovery_time (or shorten_quest_find_time) and power > 0 expires at Data login while the stat is already at its cap. Equipping always moves the stat off the cap, and all_equiped_parts_check recomputes it, so this needs operator-edited data. UNREACHABLE in normal play.

### F4 (very low, CONFIRMED in code, micro-race): login clean-ups write unchanged columns and take a value from the database instead of memory

- Expired parts:
  - Ruby part_inventory.rb:98-115 writes `used` only when the part was equipped (`unequip`), plus `before_avatar_id`/`avatar_id`.
  - Rust db/avatar.rs:669 always binds the in-memory `used`. If a Lobby equip landed in the window, Rust writes the stale `used` (USED bit cleared). The row has `avatar_id = 0` either way, so nothing in the game reads it.
- `quest_all_out`:
  - Rust db/avatar.rs:573: `SET status = ?, before_avatar_id = avatar_id, avatar_id = 0`. This takes `before_avatar_id` from the database's current `avatar_id`, not from the loaded object, and writes `status = FAILED` even when it is already FAILED.
  - Ruby avatar_quest_inventory.rb:57-67: in-memory `avatar_id`, `save_changes`.
- Only differs when another process changes the row between the SELECT and the UPDATE of the same handler.

## (C) Gaps and notes

- C1: I used refresh points from r31/r34 (112/135 matched, the rest dead or fixed). I did not re-derive every one. My "same" verdicts assume them.
- C2: Players logged in to two processes of the same server kind (two Lobby or two Quest processes) were not modelled. Pushout is per-process. Such a setup would make F2 and several of the single-writer rows above (sale_type, card moves, `clear_all` always writing three columns at live_avatar_quest.rs:194) observable.
- C3: Unmodelled DB states: the MySQL deployment (`provides_accurate_rows_matched?` false) and NULL avatar columns, where Ruby marks via `x = default unless x` and Rust uses `unwrap_or`.
- C4: Traced interleavings where both sides agree, kept for reference:
  - (i) Quest gives +50 gems, then the Lobby buys a slot or chara card without a refresh since. Both pay from the stale `gems` (read before `coins` refreshes) and erase the 50.
  - (ii) Raid sets current_deck = 2, then the Lobby selects deck 1 while its in-memory value is still 1. Neither writes, and the database stays at 2.
  - (iii) Game uses a free duel (DB 2), then the Lobby login bonus `reset_free_duel_count` with the in-memory value already 3. Neither writes, and the database stays at 2.
  - (iv) Raid level-up writes energy / energy_max from its refreshed copy, then the Lobby spends AP. Lobby `energy_use` refreshes first in both, so there is no lost update.
  - (v) Achievement counters (`progress += 1`): `ai.refresh` comes right before the condition in both, so the only race window is microseconds, the same on both sides.

## Counts

- Sites traced:
  - 65 Ruby `save` calls (4 on existing rows) and 55 Avatar `save_changes` sites in 22 column families;
  - 13 other shared-row families;
  - 58 Rust `UPDATE` statements and 37 `LiveAvatar::save` callers.
- Findings: 0 high, 0 medium, 3 low (F1 race-only but reachable; F2 unreachable; F3 unreachable), 1 very low (F4).
- No difference in the main families: gems, exp, energy, free_duel_count, quest flags, achievements, notices, decks.
