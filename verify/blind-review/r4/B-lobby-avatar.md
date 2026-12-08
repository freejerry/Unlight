# Round 4 / Area B: Lobby, avatar, items, decks/combine, friends (rb fec02d6 vs Ruby)

Scope: open findings from r2/03-lobby-avatar1.md, r2/04-avatar2.md, r2/05-items-misc.md, r2/06-decks-combine.md and r3/friends-combine.md. Changed hunks reviewed (`git diff 38c8a2a rb`): services/lobby.rs, db/avatar.rs, db/live_avatar.rs, db/live_avatar_items.rs, db/regist.rs, db/social.rs, db/combine.rs, db/achievement.rs (new `get_new_list`, `unsaved_avatar_achievement_check`, progress_inheriting, cleared_achievement_progress_update, item_calc_check, chara_card_deck_check, confirmed_friend_num, get_own_vanguard_card_id, get_own_card, gems save, get_apology_items), db/profound.rs (set_comment), and, because my area calls them, db/mod.rs `avatar_validate`, db/player.rs `validate` (only as called from lobby `login_bonus_set`), and db/duel_load.rs (CPU deck cache, for r2/06 #11/N2).

Blindness rules followed. I ignored parity claims in comments. Ruby paths are relative to app/server/src, Rust paths to server-rs/crates/unlight-server/src.

## (A) Status of earlier findings

### r2/03 (lobby, avatar 1-1800)
| # | Status | Notes |
|---|---|---|
| F13 log lines | PARTLY FIXED | The `do_login` log now has `ap:` plus `get_next_recovery_time(false)` (see N2). N8 is still open. |
| F14 test hooks in product code | STILL OPEN | `bonus_index` (UNLIGHT_LOGIN_BONUS_INDEX), `combine_fixture_random`, `UNLIGHT_COMBINE_SRAND` (combine.rs:1377), and `halls_fixture_random` are all still there. |
| F16 `decks_num` refresh | STILL OPEN | live_avatar.rs:413-417 still calls `refresh()`. Ruby avatar.rb:613 uses the cached `chara_card_decks.size`. |
| N1 nil last field allow-list | FIXED | `CsUpdateSlotCardInventoryInfo`, `CsAvatarUseItem`, `CsRealMoneyItemResultCheck`, `CsFriendConfirm`, `CsChangeResultImage` and `CsLobbyCharaSelectPanel` were added. Each path matches Ruby (see C). The `cs_draw_lot(nil)` log line is still missing (log only). Adding `CsAchievementClearCheck` changes nothing: a Boolean never sets the nil bit (`wire.rs:161`), and Ruby reads nil as `true`, as Rust does. New residuals: B1 and B4. |
| N2 missing `get_next_recovery_time(false)` | FIXED | lobby.rs:396-405. The energy is read before the call, as Ruby's interpolation does. The repair save goes through `save`, which validates. |
| N3 `deck_clean_up_all` dup check | FIXED | avatar.rs:422-436. A nil `cic` raises (`same_person?`), and a nil `c` raises (`charactor_id`), in Ruby's `&&` order. |
| N4 `invite_succeed`, avatarless inviter with counter >= INVITE_MAX | FIXED (one tiny residual, B6) | regist.rs:155-162 increments the counter, marks the log invited (`updated_at` too), then runs `unsaved_avatar_achievement_check`. That function inserts the first `achi_new_list0` record with a NULL avatar_id, inherits progress from `avatar_id IS NULL`, and raises "Record not found", as `refresh` of `Avatar.new` does. An EVENT_DUEL_05 record raises on `nil.level` first. An empty list does not raise. All of this matches Ruby. |
| N5 name check bytes | FIXED | lobby.rs:416-420 uses `CAST(? AS TEXT)` with `raw(name)`. |
| N6 / R3 F1 friend capacity snapshot | FIXED, with an over-correction (B2) | See below. |
| N7 Player Rb booleans | STILL OPEN (unreachable) | Unchanged. |
| N8 log-only (no-avatar entry logs, `[cs_draw_card] TYPE:`) | STILL OPEN | lobby.rs no-avatar branch (~700-746) is unchanged. |
| N9 `get_prf_owner_player` caches the id | STILL OPEN | player.rs function unchanged. |

### r2/04 (avatar 1800-end)
| # | Status | Notes |
|---|---|---|
| #8 halls fixture RNG | STILL OPEN | live_avatar_items.rs:922-933. |
| #11 constant mutation | STILL OPEN (unreachable effect) | |
| #13 lobby chara scenario stable sort | STILL OPEN | scenario.rs is not in the diff. |
| #15 `get_own_vanguard_card_id` NULL position | FIXED | achievement.rs:1943-1953 raises with 2 or more inventories and any nil position. This matches the `positon=` typo, which only runs inside the sort block. The unstable sort with equal positions is unchanged; it is uncertain and low. |
| #16 stale association caches (send_prf_info deck, resend_quest_inventory) | STILL OPEN | Not touched. |
| #19 `decks_num` refresh | STILL OPEN | Same as 03/F16. |
| N1 NULL `prerequisite` | FIXED | achievement.rs:618: `== Some(0) \|\| == Some(a_id)`. |
| N2 reborn card NULL `charactor_id` | FIXED | achievement.rs:1990. |
| N3 `send_profound_friends` cache key | STILL OPEN (no visible effect) | |
| N4 NULL `payment_logs.num` | FIXED | live_avatar.rs:423-434. All rows are fetched and a nil raises. The order (decks_num, p_logs query, raise before the deck-item count) differs only in reads. |
| N5 quest clear log with a deleted Quest / nil floor_count | FIXED | avatar.rs:598-604. A nil quest_id or a missing Quest raises. qp = floor_count (NULL kept) for the tower, otherwise 0. |
| N6 event quest NULL `quest_clear_num` | FIXED | live_avatar_quest.rs:657-680 (read in the diff only, because the file belongs to the quest area): it raises on nil and skips the write when `i == 0`, as `save_changes` does. |

### r2/05 (items, shop, lots, friends)
| # | Status | Notes |
|---|---|---|
| F8 halls fixture | STILL OPEN | |
| F14 `FriendLink#status` refresh race | STILL OPEN | Race only. |
| N1 friend capacity | FIXED (B2 residual) | |
| N2 apology entries with missing fields | MOSTLY FIXED | achievement.rs:2368-2385 raises for nil num on CHARA_CARD/SLOT_CARD/AVATAR_ITEM, for a non-dupe PART, and for TG_GEM with a nil id (after `refresh`, as `set_gems` does). Residual: TG_OWN_CARD (B3), and a nil id is still passed as 0 (B3). |
| N3 lot rows with NULL columns | MOSTLY FIXED | A nil `article_kind` now matches no branch (live_avatar_items.rs:967). Nil values in b/c (or a) now raise at the `sc_draw_rare_card_success` pack, after LotLog (lobby.rs:1050-1055), as in Ruby. Still open (unreachable): a nil `article_id` is used as 0 (`get_item(0)` vs `get_item(nil)`; it only differs if an id-0 row exists, plus the log text). |
| N4 `Some(..)` in the draw_lot log | FIXED | lobby.rs:1043-1047. |
| N5 empty lot fallback skips `rand(0)` | FIXED | live_avatar_items.rs:891-899 draws `kernel_float` (2 MT words, as `rand(0)` → `genrand_res53`). |
| N6 NULL `power` in part attach/detach | STILL OPEN (unreachable) | Not touched. |

### r2/06 (decks, combine)
| # | Status | Notes |
|---|---|---|
| #3 test env hooks | STILL OPEN | |
| #5 `@@combine_param` memo | STILL OPEN (operator only) | |
| #11 `@@CPU_DECK` ignored / N2 needless `get_cpu_player` | FIXED | duel_load.rs:423-426 and 627-644. A process-wide map is keyed by CpuCardData id and filled at `initialize_cpu_decks` only when the kept or created deck has card inventories. That matches `@@CPU_DECK[ccd_id] && ...card_inventories.length > 0`: the association is loaded by `check_CPU_deck` at init, or lazily on first use for a new deck with an unchanged DB. A warm entry skips `get_cpu_player`. Only the four duel processes initialise it in Ruby, and all Rust callers (game, quest, watch, raid profound) run in those processes. |
| #13 single nil slot position | STILL OPEN (unreachable) | |
| #14 CombineCase parsing edges | STILL OPEN (data only) | |
| N1 binder slot cache populated on fewer paths | STILL OPEN | |
| N3 empty `:add` proc on a cache miss | STILL OPEN (unreachable) | |
| N4 `card_id` set and set back | FIXED | combine.rs:214, 496-499, 662-668: a `card_id_changed` flag is set by `set_card_id` on a real change and cleared only by `save`, like Sequel's `changed_columns`. |
| N5 unstable sort with equal card_position | STILL OPEN (uncertain) | |

### r3 friends-combine
| # | Status | Notes |
|---|---|---|
| F1 friend capacity | FIXED for Cases A-D | lobby.rs:70-72, 352, 375, 545-547, 569, 602-603, 841. Live mode (read `conn.avatar.row.friend_max`, nil gives 10) after `create_avatar`, and during `do_login` until just before `login_bonus_set` (Case C; `refresh` happens before `update_login_at` can raise, so live off first is right). The cache is cleared at Negotiation (Case D). Case E is only partly right (B2). |
| F2 combine base id string forms | FIXED | combine.rs:1333-1340 binds the raw text to `WHERE id = ?`. SQLite applies the same INTEGER affinity to a bound TEXT value as to Sequel's quoted literal. There is no caching plugin on CharaCardSlotInventory, so `Model[str]` is a plain query. |
| F3 double setter `modified!` | STILL OPEN (unreachable) | combine.rs combine_update and change_restriction_act are unchanged. |
| F4 `param1_value` parsing edges | STILL OPEN (unreachable) | |

## (B) New findings

### B1 (low, CONFIRMED, crafted client) A slot-card failure with a stored NULL card_position: Ruby raises at the pack, Rust sends 0
- Rust now stores NULL when `cs_update_slot_card_inventory_info` arrives with a nil last field (live_avatar.rs:1046-1049; Ruby does the same, avatar.rb:1386). That makes the following pre-existing path reachable.
- Ruby lobby_controller.rb:64: `sc_update_slot_card_inventory_failed(kind, ret[0], ret[1].id, ..., ret[1].deck_position, ret[1].card_position)`. A nil `card_position` makes `pack('c')` raise TypeError. So `CACHE.delete("update_slot_card_inventory_info_#{pid}")` and `sc_update_slot_card_inventory_info_finish` never run, and the flag stays set for up to 1 h.
- Rust live_avatar.rs:1080: `SlotFail { ..., card_position: n(a.3) }`, then lobby.rs:685-695 sends the failure with 0, clears the flag and sends finish.
- Scenario: (1) send the command with a body that ends before card_position, which places a slot with NULL card_position; (2) move that slot card to a deck where `slot_check` fails. Ruby: an exception, no finish packet, and the flag left set (`cs_inventory_update_check` reports "updating"). Rust: a normal failure reply.

### B2 (low, LIKELY, crafted client) Live friend capacity over-corrects after a second `cs_create_avatar`
- Ruby player.rb:350-362: `@current_avatar` is a plain instance variable. Once set by the first `cs_friend_apply`, neither `refresh` nor `@avatar` reassignment changes it.
- Rust lobby.rs:841 sets `friend_capacity_live = true` on every successful `create_avatar`, whatever came before. Live mode then reads the current `conn.avatar`.
- Scenarios (a second `Avatar.regist` for a player who already has one; only the name is validated):
  - The avatar existed at login. Apply (Ruby memoises B with friend_max 10), use a friend-max item (DB 15), create a second avatar, apply again with 10 links. Ruby: stale B, so `ERROR_FRIEND_OWN_MAX`. Rust: reads the reloaded `@avatar` (15) and accepts.
  - Live session: apply, then a second create, then a friend-max item. Ruby keeps the old `@avatar` object X, which no longer receives updates. Rust reads the new object.

### B3 (low, CONFIRMED, operator data) Apology TG_OWN_CARD with a missing count, and missing ids
- Ruby avatar.rb:4665 → `get_treasures(6, lv, type, nil)` → `get_own_card(lv, nil)` (avatar.rb:2299-2312). When the vanguard card resolves and an own card exists, `nil.times` raises. `get_apology_items` stops before `all_clear_body`, so earlier entries are granted again at every login.
- Rust achievement.rs:2373-2386: the nil-count guard covers only CHARA_CARD/SLOT_CARD/AVATAR_ITEM/PART. TG_OWN_CARD calls `get_treasures(..., g(2).unwrap_or(0))`, so nothing is granted, no raise happens, and the notice is written and the body cleared.
- Related (unchanged): a missing id (`"3"` with no `/id`) is passed as 0, not nil. It only differs if a row with id 0 exists, plus the `[avatar.get_item] item_id:` log text ("0" vs "").

### B4 (low, log only) Newly accepted nil-field commands log "0" where Ruby logs ""
In Ruby, `#{nil}` is empty. The Rust entry logs print the decoded placeholder 0:
- `[cs_update_slot_cardinventory_info] ... cardPsition:0` (lobby.rs:538-540; Ruby :58)
- `[cs_friend_confirm] 0` (lobby.rs:631)
- `[cs_change_result_image] set id:N, image_no0` (lobby.rs:951)
- `[cs_lobby_chara_select_panel] set i:0` (lobby.rs:1163)

(Before this round these commands were rejected, so no line was written at all.)

### B5 (low, log only) Quest `buy_item(shop, nil)` skips the `get_item(nil)` log
- Ruby avatar.rb:2480-2482 → `get_item(nil)` logs `[avatar.get_item] item_id:` once per amount (1), even though `AvatarItem[nil]` grants nothing.
- Rust live_avatar_items.rs:272-285 `buy_item_nil` does not call `get_item`, so no line is written. Everything else matches: the price is paid only for a NULL-article_id row; it uses the last matching row and checks gems/coins in `&&` order; and the gems save and the event run.

### B6 (very low, CONFIRMED in principle) `unsaved_avatar_achievement_check` always rewrites the inherited progress
- Ruby achievement_inventory.rb:115-121: `self.progress = prev_ai.progress; save_changes` writes only if the value changed. The new row's progress is the DB default after `save`'s refresh.
- Rust achievement.rs:657-664 always runs `UPDATE ... progress = ?, updated_at = ?`.
- The only effect is `updated_at` on an orphan (avatar_id NULL) achievement_inventories row, written just before the raise. The in-avatar path (achievement.rs:936-945) correctly compares first.

### Notes (not differences)
- Lobby timer (lobby.rs:86-100) now sleeps 60 s, then runs. That matches EM 1.x `PeriodicTimer#fire` (`call`, then `schedule` add_timer(interval)). The EventMachine gem is not in the container; the semantics are from memory of EM 1.0/1.2.
- `login_bonus_set` now validates the Player (uniqueness of name, salt ≥ 8 chars, nil fails) before `UPDATE players`. This matches `save_changes` on the refreshed `@player` and is unreachable with sane data. The name compare in `Player::validate` binds the decoded String, not `raw()`. That only matters for duplicate non-UTF-8 names (player area).
- `avatar_validate` (db/mod.rs:231-248) matches `validation_class_methods` `uniqueness_of`: count 0 passes, more than 1 fails, and exactly 1 passes only if it is the object itself (`ds.first === o`). A nil name is skipped. It runs only when columns changed, as `save_changes` does.
- `profound::set_comment` NUL checks happen before the INSERT, as with Sequel's literal INSERT (no earlier string query in Ruby).

## (C) Changed hunks reviewed (all "same" unless listed in B)
- lobby.rs: timer; `friend_capacity_live` (struct, do_login on/off, negotiation reset, login reset, apply read, create_avatar); `login_bonus_set` validate; do_login recovery log (N2); `name_check` raw; `set_result_image` nil (the reset UPDATE runs, then `nil > 0` raises; matches avatar.rb:4916-4922); `negotiation_nil`; the allow-list; friend confirm nil (`IS NULL` links, cache keys of the link's own ids with "friend_link_get:" for nil, raise at pack only when ok); slot update nil card_position; use_item nil (`refresh`, `ItemInventory[nil]` nil, so ERROR_ITEM_NOT_EXIST > 0 and no log); real-money result check (id unused); lobby chara select panel nil (script runs, `c[1]` nil raises first, then `[nil]` TypeError); draw_lot log and nil-pack check.
- avatar.rs: deck_clean_up dup check; quest_clear_log; `avatar_validate` in three saves; `quest_id_list_str` (nil find_at raises `Time > nil`; nil quest_id joins as "").
- live_avatar.rs: save validate; payment-log nil; slot update `Option` card_position and change-tracking; `slot_check` positon typo only with 2 or more rows.
- live_avatar_items.rs: `buy_article` `Option` id; `buy_item_nil`; empty-lot `rand(0)`; nil `article_kind`.
- regist.rs: invite_succeed avatarless branch for counter ≥ max.
- social.rs: `confirm_friend_link` `Option` other.
- combine.rs: `card_id_changed`; base id lookup.
- achievement.rs: `get_new_list`; `unsaved_avatar_achievement_check`; progress_inheriting nil copy; `event_point_check` `nil + 0` raise before the cache write; `item_calc_check` without the avatar refresh (Ruby reloads `@item_inventories` once and counts NOT_USE rows, which equals a fresh count); chara_card_deck_check (`cards_id` typo raise, missing chara cards dropped); `confirmed_friend_num` (nil player raises; `server_type IS ?`); vanguard typo; reborn nil; gems validate; apology guards.
- profound.rs set_comment; mod.rs avatar_validate; duel_load.rs CPU deck cache and `deck_cards_id` typo with 2 or more rows.

## Coverage stats
- Earlier findings in scope: 51 (r2/03: 13 open items, r2/04: 13, r2/05: 10, r2/06: 11, r3: 4). FIXED 25. MOSTLY or PARTLY FIXED 4 (03-F13, 05-N2, 05-N3, plus 03-N1/R3-F1 counted as fixed with residuals). STILL OPEN 22 (most are unreachable, test hooks or log only).
- Changed hunks in scope: about 57, all reviewed (100%).
- New findings: 6, all low (B1 CONFIRMED crafted client; B2 LIKELY crafted client; B3 CONFIRMED operator data; B4 and B5 log only; B6 updated_at only). No high or medium.
