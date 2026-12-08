# 05 – Items / shop / lots / serials / notices / friends: Round 2 (rb 38c8a2a vs Ruby)

Scope: the same as Round 1 (`avatar_item, item_inventory, shop, real_money_item, payment_log, part_inventory, avatar_part, rare_card_lot, lot_log, card_inventory, event_serial, infection_collabo_serial, clear_code, reissue_request, avatar_notice, avatar_apology, comeback_log, invite_log, friend_link`). Rust: `db/live_avatar_items.rs`, `live_avatar_money.rs`, `live_avatar_parts.rs`, `social.rs`, the Data-server part-expiry section of `db/avatar.rs`, the notice and apology code in `live_avatar.rs` / `achievement.rs`, the new `db/model_cache.rs` and `db/cache.rs`, and the controller call sites in `services/{lobby,game,quest,raid,raid_data,data}.rs`.

## (A) Round-1 finding status

| R1 | Topic | Status | Notes |
|---|---|---|---|
| F1 | item_no missing from ITEM_EFFECTS: reward update skipped | **FIXED** | `use_item_with` reverts the state and returns `USE_ITEM_FALSE` (`live_avatar_items.rs:463`). Every caller runs its reward update first and then `check_use_item_false` raises: game.rs:1207-1216, quest.rs:776-795, lobby.rs:971, raid.rs:1019, raid_data.rs:151. This matches `e > 0` on `false` in all five controllers. |
| F2 | shop / real-money sale lists and pk-cached models read live | **FIXED** | `sale_list` uses the memcached key `shop_type:#{shop}` with no expiry (`:61-69`). `real_money_sale_list` uses `real_mone_item_sale_list:` (`live_avatar_money.rs:69-78`). `RealMoneyItem[id]`, `CharaCard[id]`, `AvatarItem`, `AvatarPart` and `EventSerial` go through `model_cache` (Sequel caching plugin, TTL 3600). `flush_all` runs at process start (`main.rs:83`). |
| F3 | Data server: double `vanish_part` sets `before_avatar_id = 0` | **FIXED** | `avatar.rs:715-747` keeps the cached part list. The second pass (`all_equiped_parts_check`) runs `part_work_end` again, so `before = Some(0)` is written. After a power_type-1 detach (refresh) the list is reloaded, as in Ruby. |
| F4 | Data server: expiry skips `detach` side effects | **FIXED** | `part_work_end` → `detach_effect` (`avatar.rs:631-707`) applies the effect with the same clamps. For type 1 it runs `energy_recovery_check(true)`, then reloads the row and drops the parts cache. (A nil `power` remains: see N6.) |
| F5 | missing avatar_items row / NULL item_no / NULL duration | **FIXED** | `inventory_use` raises before the state change on a missing row or a nil duration (`:372-377`). A nil item_no gives no effect, so the use is reverted and `false` is returned. |
| F6 | friend list `count <= 0` / `offset < 0` | **FIXED** | `social.rs:101-110` raises for `count < 1` (Sequel `limit`). A nil count gives no limit (`LIMIT -1`). (Correction to R1: the fields are unpacked with `'N'`, so they are unsigned and a negative value cannot occur. Only count 0, or a huge value, can be sent.) |
| F7 | malformed apology bodies | **MOSTLY FIXED** | `achievement.rs:2254-2310` now raises for an entry without `_`, a nil date, a bad month or day, and a nil body. Roll-over of invalid days matches Ruby 2.7 `time_arg`. One part is still open: nil `num` / `id` inside an item entry. See N2. |
| F8 | `UNLIGHT_HALLS_MUTATION_PLAYER` test hook in the lot RNG | **STILL OPEN** | `live_avatar_items.rs:897-911, 919-939` is unchanged. Nothing changes unless the variable is set. |
| F9 | `get_real_money_item` with no transaction, lock or re-check | **FIXED** | `live_avatar_money.rs:420-475`: BEGIN; per log, re-read, `return` on STATE_END (commit, then raise `each` on nil); `nil.times` raises with a rollback. `real_money_item` is loaded once per log. |
| F10 | `ruby_hex` skips Unicode whitespace | **FIXED** | Now ASCII ISSPACE only (`live_avatar_money.rs:258-262`). |
| F11 | `RareCardLot[1]` nil fallback | **FIXED** | `draw_one_lot` returns `Option`. A nil `a` raises at `article_kind` after b and c are drawn. Nil b or c: `a` is granted, then lobby.rs:994 raises at `ret[1].id` before the LotLog and the packet. Same as Ruby. |
| F12 | nil-column defaults (shop price/coins, LotLog, notice body, EventSerial level) | **FIXED** | `buy_article` raises on nil `price*amount` in the `&&` order. A nil amount raises only when an article matches (`:243-249`). The LotLog uses `""` for nil kind/id and raises on a nil description. Notice body nil raises (`live_avatar.rs` `notice_reload`, `achievement.rs:1799`). EventSerial: `LV#{nil}` → "LV", nil rarity raises (`gt`). Remaining nil cases in lots: N3. |
| F13 | `AvatarPart#attach` with negative/nil power_type | **FIXED** | `ruby_index(6, pt)` (negative counts from the end). Nil raises TypeError (`live_avatar_parts.rs:255-257`, `avatar.rs:650-652`, regist `attach_registered_part`). Nil `power` remains: N6. |
| F14 | `FriendLink#status` refresh/rescue | **STILL OPEN** | `social.rs` `status` is unchanged and uses the row as loaded. Only a race can trigger it. |
| F15 | Lobby `cs_avatar_use_item` log text | **FIXED** | lobby.rs:978 logs `use_item_id:` with nil as "". |

The R1 "same" item "serial error throttle in per-process memory" is now **FIXED**: memcached keys `serial_error:` / `collabo_serial_error:` with 120 s / 1800 s TTLs (lobby.rs:140-152).

## (B) New findings

### N1 (medium): friend apply: the own friend capacity is cached once per login, so it goes stale after `friend_max_up`. CONFIRMED
- Ruby `player.rb:461`: `f_num = self.current_avatar.friend_max if self.current_avatar.friend_max`. `current_avatar` memoises `self.avatars[0]`. In the Lobby, `do_login` (`lobby_controller.rb:879-880`) and `cs_create_avatar` (`:90-91`, after `@player.refresh`) set `@avatar = @player.avatars[0]` from the **same cached association**, so `@current_avatar` is the very same object as `@avatar`. `AvatarItem#friend_max_up` → `@owner.inc_friend_max(v)` (`avatar.rb:3512-3518`) changes that object, so the next `cs_friend_apply` sees the new value.
- Rust `lobby.rs:565-573`:
  ```rust
  let capacity = match conn.friend_apply_capacity {
      Some(capacity) => capacity,
      None => { let capacity = social::friend_capacity(pool, p.id).await?; conn.friend_apply_capacity = Some(capacity); capacity }
  };
  ```
  The value is reset only at login (`:532`). The comment calls it a "memoized Player#current_avatar, separate from Lobby's mutable avatar", but in Ruby it is not separate.
- Trigger: in one Lobby session the player applies for a friend (this caches, e.g., 10), uses a friend-max item (item_no 24–28, +1/+5/+10), then applies again with ≥10 links. Ruby accepts (`f_num` = 11/15/20). Rust returns `ERROR_FRIEND_OWN_MAX`. Rust should read `av.row.friend_max.unwrap_or(10)` each time.

### N2 (low): apology item entries with missing fields. CONFIRMED (needs operator data)
- Ruby `avatar.rb:4665`: `get_treasures(i[0],i[1],i[3],i[2])` passes `nil` explicitly, so `num = nil`. For `TG_CHARA_CARD/SLOT_CARD/AVATAR_ITEM` and a non-dupe `TG_AVATAR_PART`, `nil.times` raises NoMethodError. For `TG_GEM` with id 0, `id = num = nil` and `set_gems(nil)` fails. A raise aborts `get_apology_items` before `all_clear_body`, so the earlier (sorted) dates have already been granted and noticed, and they are granted again at every login.
- Rust `achievement.rs:2287`: `self.get_treasures(g(0).unwrap_or(0), g(1).unwrap_or(0), g(3), g(2).unwrap_or(0), true)`. A missing count means 0 grants. The notice is written and the body is cleared.
- Trigger: an apology body such as `2015-01-01_3/10` (count omitted), or `..._1/5/1++3/2/1`. In the second case the middle `""` gives `[]`, which is `TG_NONE` in both versions and is fine. A missing id (`"3"`) also differs: Ruby `get_item(nil)`, Rust `get_item(0)`.

### N3 (low): rare-card lot rows with NULL columns. UNREACHABLE with sane data (schema defaults: article_kind 0, num 1)
- Ruby `avatar.rb:2386`: `case a_lot.article_kind` with nil matches nothing, so nothing is granted. Rust `live_avatar_items.rs:944` uses `match n(a.article_kind)`, where nil becomes 0 (`SHOP_ITEM`), and calls `get_item(article_id)` `num` times.
- A nil `article_id` gives Ruby `get_item(nil)` and Rust `get_item(0)`.
- A nil `num` on b or c: Ruby `sc_draw_rare_card_success(... nil ...)` raises in `pack('c')`. Rust sends 0 (lobby.rs:999 `n(l.num)`).

### N4 (low, log; normal play): `draw_lot_result` log prints `Some(..)`. CONFIRMED (also present at c2403c8, missed in R1)
- Ruby `lobby_controller.rb:298`: `got_item_kind:#{ret[0].article_kind} got_item_id:#{ret[0].article_id}` gives `got_item_kind:0 got_item_id:5`.
- Rust `lobby.rs:996-997`: `got_item_kind:{:?} got_item_id:{:?}` on `Option<i64>` gives `got_item_kind:Some(0) got_item_id:Some(5)`. This happens on every successful lot draw.

### N5 (low): an empty lot fallback skips the Kernel `rand(0)` draw. CONFIRMED (needs a lot_kind with no lots at the drawn or a lower rarity)
- Ruby `rare_card_lot.rb:179`: `ret = q[rand(q.count)] if q`. `q` is `[]` (truthy), so `rand(0)` draws a float from the process generator, and then `q[0.x]` is nil, so `RareCardLot[1]` is used.
- Rust `live_avatar_items.rs:869-878` draws only `if !q.is_empty()`. Rust now reproduces the process-wide Ruby MT stream (`rule::rng::kernel_below`), so each such draw puts the stream 2 words behind Ruby's. This only matters for seeded/replayed runs.

### N6 (low): `AvatarPart` with NULL `power` (or NULL avatar stats) in attach/detach. UNREACHABLE with sane data (`power` default 0)
- Ruby `avatar_part.rb:191-237`: `-1*nil` / `+= nil` raise in every effect. `all_params_check` raises on `part.power*60` / `+= nil`.
- Rust `live_avatar_parts.rs:253` uses `n(p.power)`, `avatar.rs:653` uses `pw.unwrap_or(0)`, and `avatar.rs:771` uses `pw.unwrap_or(0)`, so the effect is applied with 0. Likewise, nil `recovery_interval`/`exp_pow`/... in the avatar row is read as 0 instead of raising.

### Checked in the changed code and found the same
- `ItemInventory#use` order (state check, the `avatar_item` association through the AvatarItem cache, USING/USED, revert on `ret != 0`, `item_use_event` and the achievement only on 0). A nil quest_map_no raises only in the 4 map effects, after the item was marked used and before the revert (`live_avatar_quest.rs:1541-1547`). This matches the Ruby `v >= ...` raising inside `AvatarItem#use`, which leaves the state USED.
- `buy` with nil amount: an unknown slot type returns false before any `buy_article` (Ruby `ntype` case). Quest `cs_avatar_buy_item` passes amount 1.
- `copy_card`: `CharaCard[id]` via the cache; a nil rarity raises only when the card is owned.
- `create_deck`: `exp >= nil` raises past the table; the new deck is appended to the cached `chara_card_decks`; INSERT columns match `set_deck_exp`/`check_deck_level_up` on a new instance.
- `update_total_ranking_rows` (reset_bp): `r.save` writes all loaded columns and deletes the cached row first. The full-table swap uses the same `ORDER BY point DESC LIMIT 100 ... .last`. `server_type IS ?` for nil.
- `get_real_money_item`: commit on `return` (Sequel 4 non-local exit), rollback on `nil.times`. `transaction_begin` is only active on the 1-connection server pool, which is what the servers use.
- EventSerial / InfectionCollaboSerial: the NUL check on the first SQL with the serial, the cached-row delete on `save_changes`, `server_type IS ?`, the `present_names` nil-name rules (`nil += ` raises; a bare nil joins as "").
- Friend links: `CACHE.get("friend_link_get:#{p}")` is read and never set (`unless` with no condition). Deletes are in Ruby's order for create/confirm (per link)/delete (only if links)/block. A nil other id filters `IS NULL`. The `pl.current_avatar` of a player with no avatar sends 0. The cs_friend_apply nil path raises after `ret == 0` (`pack nil`).
- invite/comeback: `CAST(? AS TEXT)` with raw bytes compares like Sequel's string literal (numeric affinity applies in both cases).
- Notices: `notice_reload` raises on a nil body; `clear_body(nil)` only refreshes and splits; a huge unsigned `n` stalls the reactor as Ruby's loop does; `write_notice` deletes the cached row before update.
- Part equip/unequip: the association is loaded lazily, in the same order as the Ruby `&&` chains (`p.equiped? && p.avatar_part && ...`); `split(/\+/)` keeps leading empties, which then raise; nil duration raises at `nil*60`; registration `attach` runs on a freshly loaded avatar before the inventory insert.

## (C) Changed code covered
- `git diff c2403c8 rb` read in full: `db/live_avatar_items.rs`, `db/live_avatar_money.rs`, `db/live_avatar_parts.rs`, `db/social.rs`.
- Read in the new tree: `db/model_cache.rs` (all), the `db/cache.rs` header and flush, `db/mod.rs` (transaction_begin/end, raw, sql_literal_check), `db/avatar.rs` (parts load, `part_work_end`, `detach_effect`, `parts_work_end_each`, `all_equiped_parts_check`), `db/achievement.rs` (`apology_time`, `get_apology_items`, `write_notice`), the notice section of `db/live_avatar.rs`, `live_avatar_quest.rs quest_item_effect`, `regist.rs insert_equipped_part`.
- Call sites: lobby.rs (dispatch/nil rules, shop info, RMI, serials, friend apply/block/confirm/delete, use_item, buy_*, draw_lot, real-money result), game.rs/quest.rs/raid.rs/raid_data.rs `cs_avatar_use_item`, data.rs `cs_request_friend_list`.
- Not re-read (other areas): profound changes in `live_avatar_profound.rs` (area 11), `exchange_requirements` (area 06), the ranking cache internals in `db/ranking.rs` (beyond `update_total_ranking_rows`).

## Counts
- R1 findings (15): FIXED 12 (F1, F2, F3, F4, F5, F6, F9, F10, F11, F12, F13, F15), mostly fixed 1 (F7, residual is N2), still open 2 (F8, F14).
- New: medium 1 (N1), low 5 (N2–N6; N4 is log-only but occurs in normal play).
