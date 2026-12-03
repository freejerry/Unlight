# 05 – Items / shop / lots / serials / notices / friends (blind review)

Ruby scope: `app/server/src/model/{avatar_item, item_inventory, shop, real_money_item, part_inventory, avatar_part, rare_card_lot, lot_log, payment_log, card_inventory, event_serial, infection_collabo_serial, clear_code, reissue_request, avatar_notice, avatar_apology, comeback_log, invite_log, friend_link}.rb`, plus `server-rs/tools/dump_item_effects.rb` → `server-rs/protocol/item_effects.json`.

Rust ports found in `server-rs/crates/unlight-server/src/`: `db/live_avatar_items.rs`, `db/live_avatar_money.rs`, `db/live_avatar_parts.rs`, `db/live_avatar_quest.rs` (quest item effects), `db/live_avatar_profound.rs` (`find_profound_item`), `db/live_avatar.rs` (notices), `db/achievement.rs` (`write_notice`, `clear_code`, `get_apology_items`), `db/social.rs`, `db/regist.rs`, `db/avatar.rs` (Data-server part expiry), `db/duel_load.rs` (CPU card inventories), `services/{lobby,game,quest,raid,raid_data,data}.rs`.

## ITEM_EFFECTS dump check

I re-ran `ruby server-rs/tools/dump_item_effects.rb` (Ruby 2.7.8) and diffed the output against `protocol/item_effects.json`. The two are **byte-identical**. That covers 450 entries, item_no 0–607, with the gaps 147–149 and others. The dumper loads the constant files in the same order as `unlight.rb` (common, reward, cpu_data, constants, locale). It keeps the difference between `nil` args (JSON `null`) and `0`. All QM_* constants resolve the same way. Rust (`live_avatar_items.rs:41`) loads this JSON, so the effect table matches.

The JSON matching is not enough on its own. A table lookup that misses (item_no 500–505 in the shipped `ja/AvatarItems.csv`) behaves differently. See F1.

## Coverage table

Status: same / DIFF (see finding) / dead (unused in the 13 servers and the scripts; not ported) / n.p. (not ported but reachable).

### avatar_item.rb
| Ruby def | Rust | Status |
|---|---|---|
| `AvatarItem::data_version`, `refresh_data_version`, `version` | – | dead (Data server sends 0 for the item version) |
| `ITEM_EFFECTS` | `protocol/item_effects.json`, `live_avatar_items.rs:41` | same (regenerated, identical) |
| `use(avatar, quest_map_no)` | `live_avatar_items.rs:355 use_item_with` (dispatch :379-408) | DIFF F1, F5 |
| `heal_ap` | `live_avatar_items.rs:441` → `live_avatar.rs:388 recovery_energy` | same |
| `heal_ap_force` | `live_avatar_items.rs:448` | same |
| `ap_max_up` | `:456` | same |
| `reward_dice_reroll` / `reward_dice_amend` | `:383-398` + `WorldReward` `:1003` | same |
| `ticket_use` | `:524` | same |
| `not_use` / `quest_max_up` | `:526` (default -1) | same |
| `quest_time_go` | `live_avatar_quest.rs:1371` | same |
| `quest_chara_all_heal` / `quest_chara_heal` | `live_avatar_quest.rs:1396` | same |
| `friend_max_up` / `part_max_up` | `live_avatar_items.rs:463/470` | same |
| `quest_restart` | `live_avatar_quest.rs:1420` | same |
| `quest_skip` | `:1439` | same |
| `quest_map_skip` | `:1453` | same |
| `event_quest_map_skip` | `:1473` | same |
| `quest_get_boss` / `event_quest_get_boss` | `:1485-1501` | same (double `quest_inventory_capacity?` kept) |
| `get_ex_shadow_land`, `get_ex_moon_land`, `get_ex_anemonea`, `get_ev_xmas_land`, `get_ev_valentine_land`, `get_ev_white_land`, `get_ev_codex_land`, `get_ev_ark_land`, `get_ev_acolyte_land`, `get_ev_land` | `live_avatar_quest.rs:1354-1369` (map ids 101/102/103/201/202/203/205/206/207 checked against constants) | same |
| `reset_result` | `live_avatar_items.rs:478` | same |
| `reset_bp` | `:496` | same |
| `get_gems` | `:512` | same |
| `find_map_profound` | `live_avatar_profound.rs:332` | same (no item uses it) |
| `find_group_profound` | `live_avatar_profound.rs:332` | same |
| `get_new_deck` | `live_avatar_items.rs:520` → `create_deck :532` | same |

### item_inventory.rb
| `use(avt, quest_map_no)` | `live_avatar_items.rs:318 inventory_use` + `:409` revert | DIFF F5 (missing avatar_item row); otherwise same |

### shop.rb
| `Shop::get_sale_list` | `live_avatar_items.rs:58 sale_list` | DIFF F2 (memcached copy not reproduced) |
| `Shop::check_gems_coins_num` | `:103` | same apart from nil→0 (F12) |
| `Shop::buy_article` | `:92` | same apart from nil→0 (F12) |
| `Shop::refresh_cache` | – | dead (never called) |
| `Shop::get_sale_list_str` | – | dead |

### real_money_item.rb / payment_log.rb
| `RealMoneyItem::get_sale_list` | `live_avatar_money.rs:69` | DIFF F2 (cache); float formatting `ruby_float` same |
| `PaymentLog#item_got` | `live_avatar_money.rs:337-343 get_real_money_item` | same apart from F9 (transaction, lock, re-check) |

### part_inventory.rb
| `equiped?` / `activated?` | `live_avatar_parts.rs:63/67`, `avatar.rs PartInv::equiped` | same |
| `equip` (+`activate`) | `live_avatar_parts.rs:140` | same |
| `unequip` | `:125` | same |
| `activate` | inlined `:143` | same |
| `work_end?` | `live_avatar_parts.rs:164`; Data server `avatar.rs:470 expire_parts` | Lobby same; Data server DIFF F3, F4 |
| `vanish_part` | `live_avatar_parts.rs:157`; `avatar.rs:482` | see F3 |
| `get_end_at` | `live_avatar_parts.rs:76` | same |

### avatar_part.rb
| `data_version`, `refresh_data_version`, `version`, `get_data_csv_str`, `image_extract`, `trans_caption` | – | dead |
| `attach` / `detach` | `live_avatar_parts.rs:210 part_effect` | same (negative `power_type` index: F13) |
| `self::all_params_check` | `avatar.rs:497 all_equiped_parts_check` | same |
| `shorten_recovery_time`, `increase_quest_inventory_max`, `multiply_exp_pow`, `multiply_gem_pow`, `shorten_quest_find_time` | `live_avatar_parts.rs:214-235` | same |

### rare_card_lot.rb / lot_log.rb
| `validate`, `check_article`, `check_order`, `get_lot_list` | – | dead (admin save path only) |
| `RareCardLot::get_realty` | `live_avatar_items.rs:755 lot_realty` | same (OLD_LOT=false table) / F8 |
| `RareCardLot::get_card_in_reality` | inlined `:775` | same |
| `RareCardLot::draw_lot` | `:771 draw_one_lot` | same / F8, F11 |
| `refresh_cache`, `percent`, `initialize_percent`, `get_percent` | – | dead (`initialize_percent` only writes a memcached key that nothing reads) |
| `LotLog::create_log` | `live_avatar_items.rs:803` | same (nil edge F12) |
| `LotLog::get_page` | – | dead (empty) |

### card_inventory.rb
| `delete_from_deck` | SQL in `live_avatar_items.rs:164`, `:960` | same (Rust always touches `updated_at`, even on a no-op) |
| `CardInventory.create_cpu_card` | `duel_load.rs:472` | same |
| `CardInventory.update_cpu_card` | – | dead |

### event_serial.rb / infection_collabo_serial.rb
| `EventSerial#done?`, `create_infection_serial`, `check_infection_serial` | – | dead |
| `EventSerial#name` | `live_avatar_money.rs:192 display_name` | same |
| `EventSerial::check` | `live_avatar_money.rs:173` | same |
| `InfectionCollaboSerial#done?`, `create_infection_serial` | – | dead |
| `InfectionCollaboSerial::present_names` | `live_avatar_money.rs:158` | same |
| `InfectionCollaboSerial::check` | `live_avatar_money.rs:278` | same |
| `InfectionCollaboSerial::check_infection_serial` | `live_avatar_money.rs:261` (`ruby_hex :222`) | same apart from F10 |

### clear_code.rb / reissue_request.rb
| `ClearCode#done?` | – | dead |
| `ClearCode::get_code` | `achievement.rs:768` | same (nil `clear_code_type/max` → Ruby `kind IS NULL` / ArgumentError, Rust 0; columns default 0) |
| `ReissueRequest::create_request`, `get_uniq_str`, `set_player_id`, `update_status`, `is_time_over?` | – | dead (no caller in servers or scripts) |

### avatar_notice.rb / avatar_apology.rb
| `AvatarNotice#clear_body` | `live_avatar.rs:592` | same |
| `AvatarNotice::write_notice` | `achievement.rs:1576` | same |
| `AvatarNotice::get_massage_notice` | – | dead |
| `get_type_message` / `get_other_type_message` | `live_avatar.rs:577 type_message` | same |
| `AvatarApology#clear_body` | – | dead |
| `AvatarApology#all_clear_body` | `achievement.rs:2038` | same |
| `AvatarApology#get_body` | `achievement.rs:2009-2023` | DIFF F7 (malformed entries) |

### comeback_log.rb / invite_log.rb
| `ComebackLog::comeback` | `social.rs:180` | same |
| `check_already_exist?` (Comeback) | inlined `social.rs:182` | same |
| `check_comebacked?`, `check_already_comebacked?` | – | dead |
| `InviteLog::invite` | `social.rs:157` (check=true), `regist.rs:84` (check=false) | same |
| `InviteLog::check_invited?` | `regist.rs:97` | same |
| `InviteLog::check_already_exist?` | inlined `social.rs:158-166` | same |
| `invite_after_update`, `check_already_invited?` | – | dead |

### friend_link.rb
| `validate`, `get_all_link`, `get_request_list`, `cache_update`, `==` | – | dead |
| `cache_delete` | – | no observable effect (in-process array) |
| `get_link` | `social.rs:341 link_num`, `profound.rs:730 friend_links` | same (the Ruby `unless` with no condition means the cache never takes effect, and Rust reproduces that) |
| `get_black_list` / `is_blocked` | `live_avatar_profound.rs:244`, `global_chat.rs:337` | same |
| `get_link_offset`, `get_black_list_offset`, `get_request_list_offset` | `social.rs:103-117` | DIFF F6 (limit/offset validation) |
| `get_link_num`, `get_black_link_num`, `get_request_list_num` | `social.rs:84-100` | same |
| `create_link` | `social.rs:375` | same |
| `create_block_link` | `social.rs:415` | same |
| `change_link_type` / `change_type` | `social.rs:384` | same |
| `delete_link` | `social.rs:401` | same |
| `check_already_exist?` | `social.rs:330 existing_links` | same |
| `status` | `social.rs:42` | same apart from the refresh/rescue (F14) |
| `other_id` | `social.rs:33` | same |

## Findings

### F1 (medium): item_no missing from ITEM_EFFECTS: Rust skips `@reward.update` in the Game and Quest servers. CONFIRMED
- Ruby `avatar_item.rb:558-574`: `ret = false`, and nothing is called when `ITEM_EFFECTS[item_no]` is nil. `item_inventory.rb:69-73` sets the state back to NOT_USE and returns `false`. The caller `duel_controller.rb:121-126` then runs:
  ```ruby
  e = @avatar.use_item(inv_id)
  @reward.update if @reward&&(@reward.finished == false)
  if e >0      # NoMethodError on false, raised after the reward update
  ```
  `quest_controller.rb:44-50` has the same order.
- Rust `live_avatar_items.rs:417-419`:
  ```rust
  let Some(ret) = ret else { anyhow::bail!("use_item: item_no {item_no:?} has no effect") };
  ```
  `game.rs:1165` (`use_item_with(...).await?`) and `quest.rs:779` (`let e = e?;`) return before `reward_update` runs.
- Trigger: this happens in normal play. The shipped `data/csv/ja/AvatarItems.csv` has avatar_items ids 501–506 with item_no 500–505 (the "…の肖像" portraits), and none of those numbers are in ITEM_EFFECTS. A player holding one uses it during an unfinished reward game (Game server), or with a held reward (Quest server). Ruby calls `Reward#update` and then raises. Rust raises without updating the reward. In both versions the item stays unused and the error is logged. The Lobby and the Raid servers behave the same in both versions (there is no reward step there).

### F2 (medium): Shop and real-money sale lists, and pk-cached models, are read live in Rust. CONFIRMED
- Ruby `shop.rb:66-76` keeps `cache_store.get/set("shop_type:#{shop}")` in memcached with no TTL, and `refresh_cache` is never called. `real_money_item.rb:78-119` does the same with `"real_mone_item_sale_list:"`. The cache is cleared only by `CACHE.flush_all`, which runs whenever any Ruby process loads. `RealMoneyItem`, `AvatarItem` and `EventSerial` also use `plugin :caching`, so pk lookups such as `RealMoneyItem[extra_id]` and `p_log.real_money_item` are memcached (Sequel default TTL 3600 s).
- Rust `live_avatar_items.rs:58` runs `SELECT ... FROM shops WHERE shop_type = ? ORDER BY id` on every call, and `live_avatar_money.rs:69/108` does the same for real-money items.
- Trigger: an operator edits the `shops` or `real_money_items` rows (price, coins, new article) while the servers run. Ruby keeps advertising and charging the old list (`cs_request_shop_info`, `buy_*`, `cs_request_real_money_item_info`) until some process restarts. Rust uses the new rows at once, so the purchase result and the gems charged differ.

### F3 (low/medium): Data-server login double-vanishes expired parts in Ruby, which clears `before_avatar_id`; Rust does not. LIKELY (just outside the listed files: `avatar.rb#get_avatar_info_set` / `db/avatar.rs`)
- Ruby `avatar.rb:3866-3869`: `check_time_over_part(false)` runs `pi.work_end?` → `vanish_part`, which sets `before_avatar_id = avatar_id` and `avatar_id = 0`. Then `all_equiped_parts_check` → `get_equiped_parts_list` (`avatar.rb:913-920`) iterates the **same cached** `part_inventories` association and calls `p.work_end?` again. `end_at` is still in the past, so `vanish_part` runs again: `before_avatar_id = avatar_id` (now 0) and `save_changes` writes `before_avatar_id = 0`. The association cache is cleared in between only when a `shorten_recovery_time` part was detached (`energy_recovery_check(true)` → `refresh`).
- Rust `avatar.rs:470-492 expire_parts` writes `before_avatar_id = <avatar id>` once. `all_equiped_parts_check` (`:497`) does not expire the parts again.
- Trigger: the avatar logs in to the Data server with an expired part (any power_type other than 1, or not equipped). Ruby's DB ends with `before_avatar_id = 0`, Rust's with the avatar id.

### F4 (low/medium): Data-server part expiry skips the `detach` side effects. LIKELY (same location as F3)
- Ruby `part_inventory.rb:98-108` `work_end?` → `unequip(false)` → `avatar_part.detach(avatar)`. For power_type 1 (`avatar_part.rb:177-187`) that runs `@avatar.save_changes` and `@avatar.energy_recovery_check(true)`. The recovery check can credit AP and rewrite `last_recovery_at` using the intermediate `recovery_interval`.
- Rust `avatar.rs:470-492`: only flips `used` / `avatar_id`, with no `part_effect` and no `energy_recovery_check`.
- Trigger: an equipped AP-recovery-time part has expired when the player logs in. Energy and `last_recovery_at` can differ from Ruby. The final pow/interval values match, because `all_equiped_parts_check` recomputes them absolutely.

### F5 (low): inventory with a missing avatar_items row or a NULL item_no. CONFIRMED (needs inconsistent data)
- Ruby `item_inventory.rb:61`: `self.avatar_item.duration > 0` raises NoMethodError before the state changes when the row is missing. With `item_no` nil, `ITEM_EFFECTS[nil]` gives `false` (see F1).
- Rust `live_avatar_items.rs:377`: `ITEM_EFFECTS.get(&n(item_no))`, where `n(None) = 0`, which is `heal_ap 3`. The item is marked USED, up to 3 AP is healed, and 0 is returned (the item is consumed).
- Trigger: an operator deletes an `avatar_items` row, or sets its item_no to NULL, while players still hold it.

### F6 (medium): friend list `count <= 0` or `offset < 0`. LIKELY (based on Sequel 4 `Dataset#limit` semantics)
- Ruby `friend_link.rb:84/93/102`: `.limit(count, offset)`. Sequel 4 raises `Sequel::Error` ("Limits must be greater than or equal to 1" / "Offsets must be greater than or equal to 0"), so `cs_request_friend_list` (`data_controller.rb:47-53`) sends nothing. The protocol fields are signed `:int,4`.
- Rust `social.rs:103-117`: `LIMIT ? OFFSET ?`. SQLite reads LIMIT 0 as empty, a negative LIMIT as unlimited, and a negative OFFSET as 0, and an `sc_friend_list` is always sent.
- Trigger: a client sends `cs_request_friend_list(1, 0, 0)` or a negative count/offset.

### F7 (low): malformed apology bodies. CONFIRMED (needs operator data)
- Ruby `avatar_apology.rb:72-91`: in `date_str,item_str = str.split("_")`, an entry without `_` (or with a trailing `_`) leaves `item_str` nil, and `nil.split` raises. `Time.new(y,m,d)` raises when the month is out of range, the month is empty, or the date is empty. Invalid days roll over (2015-02-30 becomes Mar 2) and change the sort order. Any raise aborts `get_apology_items` before `all_clear_body`, so the apologies stay and are retried at the next login.
- Rust `achievement.rs:2010-2023` accepts all of these (`ruby_to_i`, repeat(1) padding), hands out what it can, writes the notices and clears the body.

### F8 (low): env-gated test hook inside the lot RNG. CONFIRMED
- Rust `live_avatar_items.rs:817-845`: with `UNLIGHT_HALLS_MUTATION_PLAYER` set, that player's first successful draw of each kind uses a fixed-seed `RubyRandom` (seeds 7/3/0). No such behaviour exists in Ruby. Nothing changes when the variable is unset.

### F9 (low): `get_real_money_item` drops the transaction, lock and STATE_END re-check. UNREACHABLE in practice
- Ruby `avatar.rb:2567-2590`: inside `PaymentLog.db.transaction` it runs `p_log.lock!; p_log.refresh; return if p_log.result == STATE_END`. That returns `nil`, and `lobby_controller.rb:227` `ret.each` then raises.
- Rust `live_avatar_money.rs:325-350` has no transaction and no re-check. The difference only shows when two processes grant the same payment at the same moment.

### F10 (low): `ruby_hex` skips Unicode whitespace. LIKELY
- Ruby `String#hex` (via `rb_str_to_inum`) skips only ASCII whitespace. Rust `live_avatar_money.rs:225` uses `char::is_whitespace`, so U+3000 and other Unicode spaces are skipped too. A crafted 13-character infection serial containing U+3000 can get a different `s.hex != 0` result or checksum, and so be accepted or rejected differently.

### F11 (low): lot fallback `RareCardLot[1]` is nil. UNREACHABLE with sane data
- Ruby `rare_card_lot.rb:168-183` returns nil for b/c. `draw_lot` still grants `a_lot`'s article. The controller then raises on `ret[1].id` in its log line, so no LotLog and no success packet.
- Rust `live_avatar_items.rs:795-798` bails inside `draw_one_lot`. The tickets are already used, but **a's article is not granted**.

### F12 (low): nil-column defaults
- `shop.rb:80`: a NULL `price` or `coin_*` makes Ruby raise (`nil*amount`). Rust `live_avatar_items.rs:102` treats it as 0, so the article sells for free.
- `lot_log.rb:57`: a nil article_kind or article_id prints `""` in Ruby and `"0"` in Rust (`live_avatar_items.rs:804`). A nil description raises TypeError in Ruby; Rust uses "".
- Also: AvatarNotice `body` nil (Ruby raises, Rust treats it as ""); `EventSerial#name` chara `level` nil ("LV" vs "LV0").
- All of these columns have schema defaults, so none of this occurs in normal play.

### F13 (low): `AvatarPart#attach` with a negative or nil `power_type`. UNREACHABLE with sane data
- Ruby `avatar_part.rb:122-135`: `PART_EFFECTS[-1]` is `:shorten_quest_find_time`, `[-2]` is `multiply_gem_pow`, and so on. A nil `power_type` raises TypeError. Rust `live_avatar_parts.rs:213` matches 1..=5 only.

### F14 (low): `FriendLink#status` refresh/rescue
- Ruby `friend_link.rb:230-236` refreshes each link and returns status 0 (plus a fatal log) if the link was deleted concurrently. Rust `social.rs:42` uses the row it already read. Only reachable as a race.

### F15 (low, log only): Lobby `cs_avatar_use_item` log
- Ruby `lobby_controller.rb:177` logs `use_item_id:#{it.avatar_item_id}`. Rust `lobby.rs:839` logs `inv_id:{inv_id}`.

### Checked and found the same (selected)
- `ItemInventory#use`: state transitions, the revert (only `state` + `updated_at`, `use_at` kept), and `item_use_event` + `EVENT_USE_ITEM_RECORD_ID` achievement order.
- `use_ticket(num)`: the 0 or negative num still uses one ticket (Rust `num.max(1)`). Tickets bypass the effect, but avatar_items 9/10 map to item_no 8/9 (`ticket_use`), so this is equivalent with the shipped data.
- `buy_article`: the last matching row wins; negative `amount` still adds gems; coin spending order.
- `draw_lot`: rarity table, downward fallback loop, `num ||= 1`, parts-dupe re-roll, negative `kind` index.
- Infection serial: dash removal, shuffle (reverse order), checksum slices, the uniqueness query, and the NameError on the undefined `s` after success.
- Serial error throttle values (`> 20`, 2 min / 30 min). Storage differs (memcached vs per-process memory, so it is not shared across Lobby processes and is reset differently); low.
- Notices: `split("|")` drops trailing empties, `"".split(":").first.to_i == 0`, `get_type_message` moves the matched entries to the end, `clear_body` pops.
- Friend apply/confirm/delete/block: check order, a self-block is allowed, a confirm returns true even when nothing changed.
- `create_deck` level loop and `deck_get_event` fields.

## Coverage stats
- Ruby defs in scope: **142**, plus the `ITEM_EFFECTS` table.
- Reviewed: **142** (100%).
- Ported and reachable: 92. Dead / not ported and unreachable: 50 (data_version×6, Shop refresh/str, RareCardLot validate/lot list/percent×7, LotLog get_page, update_cpu_card, EventSerial done?/create/check, Infection done?/create, ClearCode done?, ReissueRequest×5, get_massage_notice, AvatarApology clear_body, Comeback check×2, Invite after_update/already_invited, FriendLink validate/get_all_link/get_request_list/cache_delete/cache_update/==, and similar).
- Reachable code not ported: 0.
- Findings: high 0, medium 3 (F1, F2, F6), low/medium 2 (F3, F4), low 10.
