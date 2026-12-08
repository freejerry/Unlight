# Round 4, area C: duel services (quest / match / game / raid / watch) and duel lifecycle

Base 38c8a2a, compared with rb at fec02d6. Ruby root: `app/server/src`. Rust root: `server-rs/crates/unlight-server/src`.

Reports rechecked:
- r2/07-quest.md
- r2/08-reward-watch.md
- r2/09-match-game.md
- r2/11-raid-profound.md
- r3/duel-lifecycle.md

Changed files reviewed hunk by hunk:
- `services/{quest,matching,game,raid,watch}.rs`
- `db/{live_avatar_quest,match_log,duel_load}.rs`
- `duel_ctrl.rs`

For context I also read:
- the `negotiation_nil` hook and crash handling in `net.rs`;
- the `db/cache.rs` `set` hunk (for 08-B2);
- `rule/entrant.rs` `weapon_bonus_at`;
- `live_avatar_items.rs::buy_item_nil`.

Blindness rules followed. I ignored all parity comments.

## (A) Status of earlier findings

### r2/07-quest.md

| # | Topic | Status | Notes |
|---|---|---|---|
| F4 | Phantom `@duel` after an error in `MultiDuel.new` | STILL OPEN | `start_quest_duel` is unchanged. |
| F7a | `create_clear_log` chara_card_id_0..2 come from the unfiltered list | STILL OPEN | lAQ `deck_card_ids` still reads `ORDER BY position, id`. |
| F7b | A NULL `position` never raises (`positon` typo) | PARTLY FIXED | Fixed in `duel_load::deck_cards_id` (the CPU-deck check at init: raises only with 2 or more rows, as Ruby's `sort` does) and in `matching::deck_cards_size`. Still open in `duel_load::deck_cards` (`COALESCE(position,2)`, used by `load_deck`, `deck_card_ids` and the session strings) and in lAQ `deck_card_ids`. |
| F8 | CPU cost-allocation parsing in `cpu_deck_id` | STILL OPEN | Same split/`continue`/`hi=0` code. Unreachable with the shipped CSV. |
| F11 | `get_treasure` with an odd slot_type | STILL OPEN | Unchanged. |
| F13 | Env hooks (`UNLIGHT_QUEST_TICK_MS`, `UNLIGHT_DUEL_SEED`, ...) | STILL OPEN | Inert when unset. The timer-phase part is fixed (see N4). |
| F14 | Ties in the lobby-scenario sort | STILL OPEN | Not touched. |
| F15 | `check_road_exist?` error ordering | STILL OPEN | Unreachable. |
| N1 | CPU deck whose chara cards are all missing counts as no monster | FIXED | quest.rs:306-312 now counts the raw `card_inventories` rows. |
| N2 | `cs_get_quest` with nil time skips the log line and the `rand(MAP_REALITY_NUM)` draw | FIXED | lAQ:857-866: QuestMap check, `[get_quest_id] clear_num:..,time:,cleard:..` log, `kernel_below(MAP_REALITY_NUM)`, then the TypeError. `MAP_REALITY` is an Array (cpu_data_constants.rb:50), so the raise matches. |
| N3 | `get_cpu_deck` re-resolves the CPU player each time | FIXED, side issues | The new static `CPU_DECK` mirrors `@@CPU_DECK`. Two new differences come with it: C-1 (stale entry after another process recreates a deck) and C-2 (`AI.init` not ported). |
| N4 | Quest duel/AI timers start at the first duel | FIXED | `spawn_timers` now calls `start_duel_ticks()`. |
| N5 | Truncated-field commands outside the whitelist | FIXED, with small leftovers | Six commands were added, each with a nil branch. Leftovers: C-3 (empty `cs_avatar_buy_item` body) and C-4 (log line when there is no avatar). |

### r2/08-reward-watch.md

| # | Topic | Status | Notes |
|---|---|---|---|
| 08-F1a/b/c, F2 (NULL value in `position_bonus_level`), F3 (`@pl_cc` NULLs) | Reward master NULLs and ties | STILL OPEN | reward.rs and live.rs reward code are unchanged (live.rs only gained `boot_caption`). All unreachable with shipped data. |
| 10-F4, F5, F9, F10 | — | STILL OPEN | Unchanged, unreachable. |
| 10-F6 | Missing feat/passive log lines | STILL OPEN | Cosmetic. |
| B1 | Watch CPU branch with a CPU player that has no avatar | FIXED | watch.rs:1513-1523 builds an unsaved-avatar triple (player name, no deck), so 3vs3 proceeds as in Ruby. 1vs1 still raises in both, Rust in `duel_deck(.., None)` and Ruby in `refresh` ("Record not found"). Only the message differs. |
| B2 | Watch command list over memcached's item limit | CHANGED (mostly fixed) | cache.rs `set` now logs and returns without error above 1 MiB, like Dalli's `guard_max_value`. The threshold is still measured on the JSON text, not on the Marshal bytes, so the cut-off point differs. Low; practically unreachable. |
| duel_ctrl `wb_str` | — | (changed hunk) | Now `weapon_bonus_at(current_chara_card_no.raw())`, which is Ruby's `current_weapon_bonus` = `weapon_bonus(@current_chara_card_no)` with the raw (possibly negative) index. It matches Ruby. |

### r2/09-match-game.md

| # | Topic | Status | Notes |
|---|---|---|---|
| N1 | Placeholder avatar for a player with no avatars used column defaults | FIXED | matching.rs:612-620: all five fields are now `None`, which renders as empty fields. |
| N2 | Empty CPU room id list panics the timer | FIXED | matching.rs:1389-1393 draws `kernel_float()` (`rand(0)`) and goes to `pick(None)`, which raises "undefined method `level' for nil". The non-COST empty table case also draws the float now (1407), which closes the old note. |
| N3 | Logout of a connection that only negotiated, while the player is logged in elsewhere | FIXED | matching.rs:1790-1794: `exit_room` runs for the player. If it empties a room, the code raises at `@match.id`, as in Ruby (`MatchLog::delete_cache(@match.id)` with `@match` nil). `player_list` and the waiting list are left alone. If the player is in no room, both remove the player from those lists. Checked against match_controller.rb:794-797/917-928 and match.rb:87-125 (`delete_player` empties the whole room on any deletion). |
| N4 | `server_channel` looked up on every command | STILL OPEN | Not touched. |
| N5 | `leave` drops the conns entry even when do_logout raised | STILL OPEN | matching.rs:1806-1808 still removes it before `r?`. |
| #12, Note A | — | STILL OPEN | Unreachable. |
| Note (log) | `get_cpu_room` COST-branch `SERVER_LOG.info("ids ... #{room_ids}")` | STILL OPEN | Log only, not ported. |

### r2/11-raid-profound.md

| # | Topic | Status | Notes |
|---|---|---|---|
| F2 | A raid listener exception mid-phase | STILL OPEN | `step()` is unchanged. |
| F6 | Boss buff with no `:limit` | STILL OPEN | Unreachable. |
| F7 | `send_prf_info` packet fields `n()`→0 | STILL OPEN | live_avatar_profound.rs is unchanged. |
| R2-1 | After a do_logout that raised, Rust keeps sending avatar events | FIXED, one gap | raid.rs:1095-1099 sets `events_off` first. `flush` and `flush_av` drop the queued events, and `push_vals` no longer raises for nil values. Gap: the NULL-deck-status raise in `send_prf_info` ignores `events_off` (C-5). |
| R2-2 | Duel/AI timers start at the first boss duel | FIXED | `spawn_timers` → `start_duel_ticks()`. |

### r3/duel-lifecycle.md

| # | Topic | Status | Notes |
|---|---|---|---|
| N1 | Quest/Raid AI stays in `AI.@@current_list` when the finish handler skips `exit_game` | STILL OPEN | `after()` / `world.take()` logic is unchanged. |
| N2 | Non-duel periodic timers run at a fixed rate | FIXED | Game, Match, Quest, Raid and Watch now `sleep(period)` after each callback. That re-arms from the end of the callback, like `EM::PeriodicTimer#schedule`. |
| N3 | Game `cs_match_start` with NULL rule / stage / cpu_card_data_id | FIXED, side effect | A nil rule gives no duel. A nil cpu id raises at `@@CPU_DECK[nil]`. A nil stage raises after the decks are read. Leftover: Ruby consumes the filler-card RNG draws before it raises (C-6). |
| N4 | `set_finish` with a missing Avatar row | FIXED | match_log.rs:274-278 raises "undefined method `point' for nil" before anything is saved, as Ruby does at match_log.rb:196-201. Remaining unreachable sub-case: a WIN/LOSE result where both avatar ids are NULL skips the block in Rust (`win.is_some() \|\| lose.is_some()`), while Ruby would raise at `Avatar[nil].point` when `@before_bp_*` is set. |

## (B) New findings in the changed hunks

### C-1. A stale `CPU_DECK` entry when another server process recreates the deck — LOW-MEDIUM, LIKELY
- Ruby chara_card_deck.rb:243-251 and 254-277:
  ```ruby
  if @@CPU_DECK[ccd_id]&&@@CPU_DECK[ccd_id].card_inventories.length>0
    @@CPU_DECK[ccd_id]
  ```
  `@@CPU_DECK` holds the deck object. Its `card_inventories` association is cached. A check-passed deck loads it in `check_CPU_deck` → `cards_id` → `cards`. The `*_cards_id` slot methods do not refresh, so the cache stays. The association is only reloaded when something calls `deck.cards` (which refreshes) on that object.
- Rust duel_load.rs:423-426 and 629-637:
  ```rust
  if let Some(d) = CPU_DECK.lock().unwrap().get(&alloc).copied() { return Ok(Some(d)); }
  ```
  and quest.rs:306-312, which counts `card_inventories` live from the DB:
  ```rust
  let inv_n: i64 = sqlx::query_scalar("SELECT count(*) FROM card_inventories WHERE chara_card_deck_id = ?")
  ```
- Scenario:
  1. An operator edits a `cpu_card_datas` row and restarts one server process (say Quest) while Game, Raid or Watch keep running.
  2. The restarted process's `initialize_CPU_deck` runs `complete_destroy` on the old `Monster: N` deck and creates a new one.
  3. The running process still holds the old deck.
  4. Ruby: the cached association is non-empty, so the old (deleted) deck object is returned. `MultiDuel.new` → `deck.cards` → `refresh` then raises "Record not found", every time, because the failed refresh does not clear the cache. A Quest land with that monster raises. A CPU match fails to start.
  5. Rust: the old id is returned and the live count is 0. Quest takes the no-enemy branch, which means `land_clear`, `check_end_position` and possibly `quest_all_clear(WIN)` with `sc_quest_finish`. That is a different DB state and different packets. Game and Watch build a duel from an empty deck instead of raising.
- Before this round, Rust looked up by name each time and found the new deck. That differed from Ruby in another way.

### C-2. `AI.init` is not ported — LOW, CONFIRMED (RNG/cache-miss only)
- Ruby rule/ai.rb:24-41: the first `AI.chara_card_deck` call in a process runs `get_cpu_deck(0..3)` before its own lookup (and before `rand(4)` for monster 0). `get_cpu_deck(0)` always misses `@@CPU_DECK`, because no CpuCardData has id 0, so it calls `Player.get_cpu_player`.
- Rust: no counterpart (grep finds no `AI.init` port). quest.rs:316-318 draws `kernel_below(4)` first and then calls `cpu_deck_id`. game.rs, watch.rs and live_avatar_profound.rs call `cpu_deck_id` directly.
- Effect: none while the `cpu_player` cache key holds. On a miss (eviction) with two or more ROLE_CPU players, Ruby's first AI deck lookup draws `rand(ai.size)` before `rand(4)`, and Rust draws after, or not at all if the target id is in `CPU_DECK`. This changes the shared Kernel RNG stream and possibly which CPU player is cached.

### C-3. `cs_avatar_buy_item` with an empty body uses shop 0 instead of nil — LOW, CONFIRMED (data-dependent)
- Ruby quest_controller.rb:59-61 calls `@avatar.buy_item(nil, nil)` → `Shop.buy_article(nil, SHOP_ITEM, nil, ..)` → `get_sale_list(nil)`. That is cache key `"shop_type:"`, filter `shop_type IS NULL`.
- Rust quest.rs:224-226:
  ```rust
  Request::CsAvatarBuyItem { shop_id, .. } if last_nil => { av.buy_item_nil(shop_id as i64).await?; }
  ```
  `last_nil` is `nils != 0`. When both fields are nil, `decode_nils` gives `shop_id = 0` (wire.rs:136-140), so Rust reads shop type 0.
- Effect:
  - Rust fills or reads cache `shop_type:0`, and Ruby fills `shop_type:` with `[]`.
  - If shop type 0 has a SHOP_ITEM row with NULL `article_id`, Rust charges the avatar and Ruby does not.
  - Otherwise there is no packet or DB difference.
- The same "any nil bit, not just the last" pattern is harmless for the single-field commands added here and for `CsQuestConfirm`, where `[nil]` and `[0]` both find nothing.

### C-4. `cs_get_quest_log_page_info` without an avatar: no log line — LOW (log only), CONFIRMED
- Ruby quest_controller.rb:64-67 logs `[cs_get_quest_log_page_info] #{page}` before `if @avatar`.
- Rust handles the command inside `avatar_command`. The `other =>` arm returns early when `conn.avatar.is_none()` (quest.rs:1125-1127), so neither the new nil branch nor the old branch logs.
- Also noted: when `resend_quest_inventory` raises on a nil quest_id or status (new check at lAQ:750-753), Ruby has already written the `[sc_get_quest] invID:..` handler log before the pack raise. Rust raises before queuing, so that line is missing. Log only.

### C-5. Raid: the NULL-deck-status raise in `send_prf_info` ignores `events_off` — LOW, CONFIRMED (needs a NULL deck status plus a failed logout)
- Ruby: once `remove_all_event_listener` has run (raid_controller.rb:674-677), `@avatar.send_profound_info_event(...)` has no handler, so nothing is packed and nil never raises.
- Rust live_avatar_profound.rs:153-156:
  ```rust
  if deck_status == i64::MIN { anyhow::bail!("no implicit conversion of nil into Integer"); }
  ```
  This runs regardless of `self.events_off`. `push_vals` does check the flag (live_avatar.rs:325), but this check does not.
- Trigger: the R2-1 situation (do_logout raised, the socket stays open), then `cs_request_update_inventory`, `cs_give_up_profound` or another `send_prf_info` caller (raid.rs:945, 1058, 1073) for an inventory whose deck has a NULL `status`. Rust raises and skips the rest of the command. Ruby goes on silently.

### C-6. Game `cs_match_start` with a nil `match_stage`: Ruby draws the filler cards before it raises — LOW, CONFIRMED (RNG only, data needs a NULL stage)
- Ruby multi_duel.rb:43-85: before `Deck.new(context, stage)` → `STAGE_DECK[nil]` raises, `MultiDuel#initialize` fills the event decks with `EventCard::get_random_filler_card` (`rand(@@filler_cards.size)`, event_card.rb:117-119) and builds both Entrants.
- Rust game.rs:818-820 and 882-884 bail right after `load_deck`, before `World::new_multi_duel`, whose filler draws come from the same Kernel stream (`duel_rng(None)`).
- Effect: the process RNG stream is behind Ruby's by the filler draws. Nothing is sent or saved in either. Unreachable unless a match_logs row has a NULL stage.

### Checked and equal (new code)
- `update_quest_clear_num`:
  - A nil avatar `quest_clear_num` raises `+`.
  - Event branch: a nil `quest_clear_num` raises. `i == 0` writes nothing (Sequel's `[]=` does not mark an equal value as changed, so `save_changes` does no UPDATE). `before_save` sets `updated_at`, matching the Rust UPDATE.
- `resend_quest_inventory`: the nil `quest_id`/`status` raise applies only with the Quest listener (only quest_controller.rb:300 registers `quest_get_event`), after the earlier inventories were queued.
- Quest nil branches:
  - `cs_get_quest_log_page_info(nil)` raises at `page*QUEST_LOG_LIMIT` after the log.
  - `cs_get_quest_log_info(nil)`: `QuestLog[nil]` is nil, so packing `sc_quest_log_info(nil, "")` raises.
  - `cs_request_quest_map_info(nil)` uses cache key `"region:"` (`"region:#{nil}"`), `IS NULL`, and raises on the pack only for a non-empty list.
  - `cs_quest_check_find(nil)` / `cs_quest_delete(nil)` are no-ops.
  - `buy_item_nil` follows `buy_item(shop, nil)`; `get_item(nil)` adds nothing.
- `initialize_cpu_decks`: `CPU_DECK` holds a deck only when its inventory count is above 0, re-set per CpuCardData in id order. Created decks are included.
- `get_cpu_room` non-COST: `rs.all[rand(rs.count)]` with an empty table draws `rand(0)` (a float), then `CpuRoomData[1]`.
- Game: a nil rule creates no duel and skips `start_match`, but the watch record and the deck log still run, as in Ruby. A nil cpu_card_data_id with a valid rule raises before any duel state is set.
- Watch: the CPU player with no avatar uses an unsaved Avatar name; the order is `AI.player` → `current_avatar` → `AI.chara_card_deck`.
- Raid: `events_off` is set before `prf_inv` processing, as `remove_all_event_listener` comes first in raid_controller.rb:674-677. A fresh login loads a new LiveAvatar (flag false), as Ruby's `@avatar = @player.avatars[0]` does.
- Timers: 60 s / 1 s / 60/N s loops now re-arm after the callback. Quest and Raid duel ticks start with the server, in Ruby's creation order (0.3 s, 1 s, then 60 s).
- `negotiation_nil` (all services) clears `session.player`, as `@player = Player[nil]` does. That hook belongs to the net area.

## Coverage
- Earlier findings rechecked: 45 rows in total.
  - 07: 13 rows (F4, F7a, F7b, F8, F11, F13, F14, F15, N1-N5).
  - 08: 9 rows.
  - 09: 8 rows.
  - 11: 5 rows.
  - r3: 4 rows (N1-N4).
  - Plus the duel_ctrl hunk, 08's `wb_str`.
- Status counts:
  - FIXED: 13 (07-N1, N2, N4; 08-B1; 09-N1, N2, N3; 11-R2-2; r3-N2, N4; plus 07-N3, 07-N5, 11-R2-1 fixed with side issues).
  - PARTLY / CHANGED: 4 (07-F7b, 07-N3 → C-1/C-2, 08-B2, r3-N3 → C-6).
  - STILL OPEN: the rest. All are low or unreachable, none is newly worse.
- Changed hunks reviewed: all 25 hunks in the 9 listed files (quest.rs 9, live_avatar_quest.rs 3, duel_load.rs 3, match_log.rs 1, duel_ctrl.rs 1, matching.rs 5, game.rs 5, raid.rs 7, watch.rs 4). Each was checked against the Ruby source. 100%.
- New findings: 0 high, 0 medium, 6 low (C-1 low to medium).
