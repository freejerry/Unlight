# R27-A: Lobby shop and lottery flow, end to end (Ruby app/server vs Rust rb 77d3a90)

I traced each path from the client command, through every model method, to the DB writes, random draws, cache use and packets. Ruby and Rust were read side by side. Known findings from earlier rounds are not repeated unless their status changed (see section C).

## (A) Sites traced

| Ruby (file:def) | Rust | Status |
|---|---|---|
| lobby_controller.rb `cs_request_shop_info` :183 | lobby.rs:711 (no-avatar branch, so it runs without an avatar, as in Ruby) | same |
| `Shop::get_sale_list` shop.rb:66 (memcached `shop_type:#{shop}`, no TTL; `[]` is cached and is truthy) | live_avatar_items.rs:62-99 (`rs_cache`/memcached, ttl 0; `WHERE shop_type IS ?`, `ORDER BY id` = SQLite rowid order for a full scan) | same |
| `list.join(",")` (nested, nil → "") | `sale_list_str` :102 | same |
| `Shop::check_gems_coins_num` :78 / `buy_article` :87 (`&&` order, `<=`, last matching row wins, no break, `nil*amount` raises only on a matching row) | `buy_article` :112-143 | same |
| `Shop::refresh_cache`, `get_sale_list_str` | – | dead (no caller) |
| `cs_avatar_buy_item` :192 / `buy_slot_card` :197 / `buy_chara_card` :202 (`sc_error_no(ERROR_GEM_DEFICIT) unless ...`; 0 gems left is truthy) | lobby.rs:983-1031, `buy` :235 (`Option` result, so `Some(0)` counts as bought) | same |
| avatar.rb `buy_item` :2475 (refresh → `self.gems` → `self.coins` (refresh) → buy_article → `amount.times get_item` → `use_coin` → `gems=`/`save_changes` → `update_gems_event`) | `buy` :243-284, `pay` :224 | same (gems read before the second refresh; write only on change; event value = new gems) |
| `buy_slot_card` :2492 (`ntype = sct_type-1`; unknown ntype returns false before `coins`; stale `self.gems` because no refresh before buy_article; refresh only on success) | `buy` :246-270 | same |
| `buy_chara_card` :2515 (same shape, refresh after success) | `buy` | same |
| `buy_part` :2533 (`parts_dupe_check` → 22; buy_article amount 1; refresh; `get_part(id)` (check false); `use_coin`; gems; 0 or 20) | `buy_part` :303 | same; nil last field: R27A-2 |
| `cs_avatar_buy_part` :207 (`sc_error_no(ret)` unless 0) | lobby.rs:1032 | same |
| `coins` :343 (refresh; `COIN_CARD_ID <= nil` raises) | `coins` :174 | same |
| `use_coin` :2453 (assignment `elsif`; `nums[cid].last.id` then `pop.delete_from_deck`; `coin_use_event(ret)`, sent even when empty) | `use_coin` :192 | same |
| card_inventory.rb `delete_from_deck` | SQL :210, :1120 | same |
| `get_item` :1763 (insert, `item_get_event`, CHARA_VOTE_EVENT false, `EVENT_ITEM_FULL_CHECK_IDS`) | achievement.rs:2459 | same apart from the missing log (known; see C) |
| `get_part` :1730 (dupe check only with check=true; insert; event; EVENT_GET_PART_01..03) | achievement.rs:2431 | same |
| `get_slot_card` :1793 (kind = ntype, before_create only updated_at, weapon record check) | achievement.rs:2492 | same |
| `get_chara_card` :1830 (insert → achievement_check(card ids) → level record check → event) | achievement.rs:2528/2840 | same order |
| `cs_draw_lot` :291 (log → `draw_lot` → `[]` gives ERROR_DRAW_LOT (70); else log reading `ret[1].id`/`ret[2].id` → `LotLog.create_log` → `sc_draw_rare_card_success` (c/N/c x3)) | lobby.rs:1063-1085 | same apart from the known missing entry log (N8) |
| avatar.rb `draw_lot` :2373 (`LOT_TIKECT_NUM[kind]` with signed char kind, negative from the end; `use_ticket`; draw a, b, c; re-roll a while it is an owned part; `num ||= 1`; `case article_kind`) | `draw_lot` :968 (`ruby_index`, kind (not the index) passed to the lot query) | same |
| `use_ticket` :2424 (`t.size >= num`; num ≤ 0 uses one ticket, or none and still returns true if there are none) | `use_ticket` :337 (`num.max(1)`) | same |
| `tickets` / `copy_tickets` / `item_inventories` (NOT_USE filter, natural order) | `unused_items` :323 | same |
| item_inventory.rb `use` → avatar_item.rb `use`/`ticket_use` (state → USED/USING, use_at, then effect 0) | `inventory_use` :390 (effect skipped) | same with shipped data (avatar_items 9/10 → item_no 8/9 → ticket_use, a known caveat) |
| rare_card_lot.rb `get_realty` (Kernel `rand(1000000)`, OLD_LOT=false table, `>`) | `lot_realty` :876, `LOT_REALITY` :858 | same |
| `get_card_in_reality` + `draw_lot` (`until s>0 … r-=1; break if r==0`; `q[rand(q.count)]`; empty `q` gives `rand(0)` Float draw → nil → `RareCardLot[1]`) | `draw_one_lot` :894 (`kernel_below`, `kernel_float`, `WHERE id = 1`) | same; MT `limited_rand` consumption checked (rng.rs:114) |
| `RareCardLot::refresh_cache`, `percent`, `get_percent`, `get_lot_list`, `validate`, `check_article`, `check_order` | – | dead. `initialize_percent` runs at class load and only writes memcached `percent_cash_*`, which nothing reads |
| lot_log.rb `create_log` (re-reads `rare_card_lot` association; `"[kind:id]"+description`; dataset insert with t) | `create_lot_log` :929 (uses the in-memory lot row) | same except in a race (row edited between draw and log) |
| `LotLog::get_page` | – | dead (empty) |
| `cs_copy_card` :306 / avatar.rb `copy_card` :2413 (`CharaCard[id]` first; `cards_list.index(id)` over all decks; `c && c.rarity < 6` (nil rarity raises only when owned); `use_copy_tickets`) | lobby.rs:1055, `copy_card` :360 | same; nil field / log: R27A-1, R27A-2 |
| `cs_request_exchangeable_info` :139 (misspelt `exchageable` raises only when `CharaCard[id]` exists) | lobby.rs:1087 | same |
| `exchangeable?` :439 | – | dead (the controller calls the misspelt name) |
| `cs_request_exchange` :146 / avatar.rb `exchange` :449 / chara_card_requirement.rb `exchange` :82 (coin branches, EX_TIPS, requirement rows, Hash insertion order with overwrite, default-block Hash) | lobby.rs:1093, `exchange` :1105, `exchange_requirements` :1036 | same; missing result log R27A-1; nil c_id R27A-2 |
| `cs_request_real_money_item_info` :217 / `RealMoneyItem::get_sale_list` (memcached key, `.all` order, Float#to_s, `size` packed as `c`) | lobby.rs:719, live_avatar_money.rs:69-108 | same |
| `cs_real_money_item_result_check` :225 / `get_real_money_item` :2567 (transaction, `lock!`/`refresh`, `return` on END → nil → `each` raises, `item_got` before `num.times`) | lobby.rs:1123, live_avatar_money.rs:451-512 | same |
| `real_money_item_to_item` / `real_money_deck_set_all_cards` / `PaymentLog#item_got` | live_avatar_money.rs:373-448 | same |
| `cs_deck_max_check` / `get_all_deck_num_include_payment_log` | lobby.rs:1114, live_avatar.rs:449 | same |
| `cs_request_sale_limit_info` :371 / `get_sale_limit_rest_time` / `set_sale_limit` / `is_sale_time` | lobby.rs:954, live_avatar.rs:624-661 | same |
| `cs_clamps_appear_check` / `clamps_appear?` (`get_num_of_retries`, `rand(EVENT_201412_RATE)` per period) / `cs_clamps_click` (CLAMPS_CLICK_PRESENT, get_treasures) | lobby.rs:1150-1162, live_avatar_money.rs:515-553 | same (ms-truncated period count equals `((now-lct)/1740).to_i`) |
| `cs_avatar_use_item` :172 / `use_item` :1852 | lobby.rs:1038-1054, `use_item_with` :432 | same |
| random-reward items: `find_group_profound`/`find_map_profound` → `Profound::get_new_profound_for_*` (`get_realty(pow)`, `search_profound` with the r=10 second pass, `q[rand]` / `rand(0)`, `make_profound_hash` `rand(1024)`, `map_id`, `pos_idx`, `set_boss_buff`) | live_avatar_profound.rs:342, profound.rs:434-526 | same RNG order; negative `pow` is R27A-3 (unreachable) |
| Lobby event handlers `update_gems`, `item_get`, `item_use`, `part_get`, `coin_use`, `slot_card_get`, `chara_card_get`, `start_sale` | lobby.rs `flush` :235-300 | packets same; handler logs missing (R27A-1) |
| Constants SHOP_*, SCT_*, COIN_*/EX_* rates, CC_KIND_*, ERROR_GEM_DEFICIT 20 / PARTS_DUPE 22 / DRAW_LOT 70 / ITEM_NOT_EXIST 72 / COPY_CARD 73, LOT_TIKECT_NUM [1,3,5], RARE_CARD_TICKET 9, COPY_TICKET 10 | live_avatar_items.rs:17-40, :856-859, lobby.rs:41-42 | same |

## (B) Findings

None of these is high or medium. Every behaviour difference that affects game state needs operator data that does not occur with shipped data.

### R27A-1 (low, log only; normal play). Purchase, draw, copy and exchange log lines missing in Rust. CONFIRMED
- Ruby lobby_controller.rb:730-812 writes one `SERVER_LOG.info` per avatar event before sending its packet:
  ```ruby
  def item_get_event_handler(target, ret)
    SERVER_LOG.info("<UID:#{@uid}>LobbyServer: [sc_get_item] invID:#{ret[0]} itemID:#{ret[1]}")
  ```
  The same goes for `[sc_update_gems]`, `[sc_use_item]`, `[sc_part_item]`, `[sc_use_coin]`, `[sc_get_slot_card]`, `[sc_get_chara_card]` and `[sc_update_sale_rest_time] ret:`. The controller also writes `[sc_exchage_result] ... deckID:#{@avatar.binder.id}` (:151) after a sent exchange result, and `[sc_copy_card_success] id::#{id}` (:315) after a copy.
- Rust lobby.rs:235-300 (`flush`) only sends the packets. A grep for `sc_get_item]`, `sc_update_gems`, `sc_use_coin]`, `invID:`, `sc_exchage_result` and `sc_copy_card_success]` finds nothing in server-rs/crates.
- Trigger: any successful purchase, lot draw, copy or exchange. For example, a `buy_item` of 2 items writes 4 lines in Ruby (2x `[sc_get_item]`, `[sc_use_coin]`, `[sc_update_gems]`) and none in Rust. Related open items from earlier rounds: `[cs_draw_card] TYPE:` (N8) and `[avatar.get_item] item_id:`.

### R27A-2 (low; data-dependent, plus a log difference with a crafted packet). A nil last field is read as 0 in `cs_avatar_buy_part`, `cs_copy_card` and `cs_request_exchange`. CONFIRMED
- Ruby: a body that ends exactly at the last field gives `data[pos,4] == ""`, so `unpack('N')[0]` is nil. The model then gets nil:
  - `buy_part(shop, nil)`: `parts_dupe_check(nil)` matches part inventories with a NULL `avatar_part_id`. `buy_article(..., nil, ...)` matches shop rows with a NULL `article_id`, and `get_part(nil)` adds nothing but charges.
  - `copy_card(nil)`: the log reads `[cs_copy_card] id:`. `CharaCard[nil]` is nil, so the result is ERROR_COPY_CARD.
  - `exchange(id, nil)`: `CharaCard[nil]` is nil. For a coin target (10001-10004), `down_req[nil] = rate` checks `nums[nil]`, which holds the binder cards with a NULL `chara_card_id`.
- Rust lobby.rs:1032-1036, :1055-1061, :1093-1098 are in the nil whitelist, but they pass the decoded `0` (wire.rs:153 sets the value to 0 and a nils bit). So `parts_dupe_check(0)` / `buy_article(Some(0))` / `get_part(0)`, the log `id:0`, and `exchange_requirements(..., c_id = 0)` keyed `0`, while NULL cards are keyed `NIL_CARD`.
- Trigger: a modified client sends `cs_copy_card` with an empty body. The log text differs; the outcome is ERROR_COPY_CARD in both. The game-state differences need operator data: a `shops` row with NULL or 0 `article_id` for SHOP_PART, a part inventory with NULL/0 `avatar_part_id`, or a binder card with NULL `chara_card_id` plus a coin exchange with an empty `c_id`. Example: in Ruby the binder has one NULL-id card and the client sends `cs_request_exchange(10001)` with `c_id` truncated. Ruby succeeds: it takes the NULL card and creates a 10001 coin. Rust fails.
- Fix shape: pass `(!last_nil).then_some(v)` as `buy_item_nil` already does for Quest, and key a nil `c_id` as `NIL_CARD`.

### R27A-3 (low, UNREACHABLE). `Profound::get_realty(pow)` with a negative pow
- Ruby profound.rb:142 `if MAP_REALITY[pow]` indexes from the end for a negative pow. Rust live_avatar_quest.rs:417 uses `usize::try_from(time).ok()`, so a negative pow gives rarity 1.
- Unreachable: the only Lobby caller is ITEM_EFFECTS `find_*_profound`, and every shipped argument has pow 0 (item_effects.json).

### Checked and found the same (selected detail)
- RNG stream per draw: one `limited_rand(999999)` for the rarity, then `limited_rand(q.len()-1)`. A single-row `q` consumes nothing (`limit == 0`), the same as Ruby `random_ulong_limited`. An empty `q` consumes one `genrand_res53` (2 words). A parts re-roll draws a whole new lot after b and c. A nil `RareCardLot[1]` raises in the same places (a at `article_kind` after b/c are drawn; b/c at the log's `.id`, after a is granted and before the LotLog).
- Packet order inside one command: `sc_use_item` per ticket → grants (`sc_get_*`, achievement packets) → `sc_draw_rare_card_success`. For buys: `sc_get_*` x amount → `sc_use_coin` → `sc_update_gems`. On a raise, the events queued so far are flushed (lobby.rs:762), as Ruby's synchronous handlers would have sent them.
- Boundaries: `price*amount <= gems` and `coin*amount <= count` (inclusive). `amount` is unsigned (`'N'`), so a negative-amount gem exploit cannot be sent. amount 0 "buys" nothing, still sends `sc_use_coin("")` and `sc_update_gems`, and no error. A huge amount loops in both versions. There is no inventory-max check on any buy or draw in either version.
- DB write order: inventory inserts → coin `delete_from_deck` updates → `avatars.gems` (only when it changed). The gem overwrite after an achievement reward (the stale `ret[0]`) is reproduced, because `pay` compares against the synced row.
- Exchange: `COIN_IRON..=COIN_SILVER`, gold x3, platinum `charactor_id IS ?` LIMIT 3, EX_TIPS `kind == 0 && rarity > 5` (nil rarity raises), a repeated requirement key keeps its first position, a nil `require_num` raises before any deletion, and a negative `require_num` deletes nothing.

## (C) Residual gaps and status of earlier findings in this flow
- Still open (unchanged, not re-reported): 05-F8 `UNLIGHT_HALLS_MUTATION_PLAYER` fixed-seed lot RNG (live_avatar_items.rs:953-966, 970-999). N8 `[cs_draw_card] TYPE:` entry log. The `[avatar.get_item] item_id:` log (achievement.rs:2459 never logs). 05-F14 (`FriendLink#status`, outside this flow).
- Verified fixed and still fixed: 05-F1/F2/F5/F9/F11/F12, r2-N3 (nil `article_kind` matches no branch, `unwrap_or(i64::MIN)`), r2-N4 (log prints plain values), r2-N5 (`rand(0)` float draw), r9-F3 (NULL requirement keyed `NIL_CARD`).
- Assumptions, not checked here: `locale_constants.rb` = `locale_constants.rb_sb` (OLD_LOT=false; GET_WEAPON_ACHIEVEMENT_IDS; CHARA_VOTE_EVENT=false). SQLite natural order equals `ORDER BY id` for the unordered Ruby `.all` queries (shops, rare_card_lots, card_inventories, item_inventories). Dalli's 1 MB guard is applied to the JSON length in Rust and to the Marshal length in Ruby; a shop or real-money list never approaches 1 MB.
- Not traced in this round (other flows): the internals of `cs_event_serial_code` and `cs_infection_collabo_serial_code` (they grant rewards, but are not buys or draws), `give_item_lobby_chara`, the login-bonus draw (do_login), the achievement engine behind `achievement_check`, and the profound internals after `get_profound`.

## Coverage stats
- Ruby defs on this flow: 78, counting controller commands, handlers, the avatar/shop/lot/log/real-money/payment/requirement/inventory/item/profound methods, and the event methods.
- Reviewed: 78 (100%). Ported: 66. Dead / not ported and unreachable: 12 (Shop refresh_cache/get_sale_list_str, RareCardLot refresh_cache/percent/initialize_percent/get_percent/get_lot_list/validate/check_article/check_order, LotLog get_page, `exchangeable?`).
- Reachable code not ported: 0.
- New findings: high 0, medium 0, low 3 (R27A-1 log-only in normal play; R27A-2 data-dependent, plus a crafted-packet log difference; R27A-3 unreachable).
