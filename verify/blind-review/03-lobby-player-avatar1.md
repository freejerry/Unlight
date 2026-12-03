# 03: Lobby controller / LobbyServer / Player / Avatar (lines 1-1800): blind review

Ruby: `app/server/src/controller/lobby_controller.rb`, `src/protocol/lobbyserver.rb`, `src/model/player.rb`, `src/model/avatar.rb:1-1800`.
Rust: `server-rs/crates/unlight-server/src/services/lobby.rs` (+ `lobby_login_bonus.in`), `db/player.rs`, `db/live_avatar*.rs`, `db/avatar.rs`, `db/regist.rs`, `db/social.rs`, `db/achievement.rs` (get_item/get_part/get_slot_card/get_chara_card), `db/combine.rs` (combine), `services/auth.rs` (Player callers).

I followed the blind rules. I ignored Rust comments that claim parity and judged only from code. Where the difference depends on code outside this scope (CharaCardDeck, FriendLink, InviteLog, PartInventory, AvatarPart, WeaponCard, CharaCardRequirement), I read that Ruby code too.

---

## Findings

### F1 (high, CONFIRMED). The login bonus table has an extra 149th entry
- Ruby `locale_constants.rb_sb:202-399`: `LOGIN_BONUS_ITEM` has **148** entries. I evaluated it with ruby: the trailing lines are all commented out, and `[TG_AVATAR_ITEM, 0, 2, 1]` is `EVENT_LOGIN_BONUS`, a separate constant at line 402.
- Rust `services/lobby.rs:33`: `pub const LOGIN_BONUS_ITEM: [[i64; 4]; 149] = include!("lobby_login_bonus.in");`. The `.in` file's last line is `[3, 0, 2, 1],`, which is not in the Ruby array.
- Ruby `Avatar#get_login_bonus` (avatar.rb:2340): `trs << LOGIN_BONUS_ITEM.sample`. Rust `lobby.rs:335`: `gen_range(0..LOGIN_BONUS_ITEM.len())`.
- Scenario: on every daily-bonus login Rust draws from 149 entries. 1/149 of logins give avatar item 2, which the Ruby table can never give, and every other reward's probability drops slightly. The first 148 entries match Ruby exactly (diffed).
- Related low item: `bonus_index` (`UNLIGHT_LOGIN_BONUS_INDEX` env var, lobby.rs:78) can pin the index, and the RNG is `thread_rng` instead of Ruby's Kernel MT stream.

### F2 (high, CONFIRMED). `deck_clean_up` skips the slot-card check
- Ruby avatar.rb:1443-1450 (inside `deck_clean_up`, called at every DataServer login, data_controller.rb:229):
  ```ruby
  if ret
    d.chara_card_slot_inventories.each do |si|
      unless 0 == d.slot_check(si.kind, si.card_id, si.deck_position, si, false)
        ret = false
  ```
  If this check fails, `d.deck_reset(self.binder)` moves every chara and slot card of the deck to the binder.
- Rust `db/avatar.rs:344` `deck_clean_up_all` has no slot check at all (its doc comment says "slots are treated as valid").
- Scenario: a deck has a weapon or event slot at `deck_position` 2, and the chara card at position 2 is moved out. `update_chara_card_deck` / `removed_deck_remain_card_update` re-pack the chara positions but leave the slot cards where they are. At the next Data login Ruby gets `slot_check` → `cards[2]` nil → `ERROR_NOT_EXIST_CHARA` and resets the whole deck to the binder. Rust leaves the deck as is. Other triggers: a weapon whose restriction no longer matches the chara, too many slots at one position, or any existing equip card (Ruby raises there; see `slot_check` SCT_EQUIP `e_cards[pos][pos].length`).

### F3 (medium, CONFIRMED). `Player#invite_succeed` skips an inviter who has no avatar, where Ruby crashes
- Ruby player.rb:525-547: `pl.current_avatar` is never nil. With no avatars it is `Avatar.new(:name=>..., :player_id=>...)` (player.rb:358). Ruby then runs `get_item(pre)` ×3, which inserts `item_inventories` rows with `avatar_id = NULL`, `server_type = NULL`. Next, `pl.current_avatar.write_notice(...)` → `refresh` on an unsaved model raises `Sequel::NoExistingObject` ("Record not found").
- Rust `db/regist.rs:120`: `let Some(avatar_id) = first_avatar(pool, inviter).await? else { continue };` silently skips that inviter. It does not increment `counter`, does not mark the log invited, and carries on.
- Scenario: player B sends `cs_create_avatar` with `invite_code` = the id of player A, who has a player row but has never created an avatar (`invite_friend(...,false)` always inserts the InviteLog). In Ruby, `Avatar.regist` aborts after the avatar, decks, card and part inventories and event flags are created. The invited presents and notices for B are never written, B's InviteLog stays `invited=false`, three orphan item rows exist, and `cs_create_avatar` raises: no `sc_create_avatar_success` is sent and `@avatar` stays nil. Rust finishes the whole flow and sends success, avatar info and the activity feed. Notably, Rust's own `Player::comeback_succeed` (player.rs:313-332) reproduces exactly this orphan-insert-then-raise pattern, so the omission here is an inconsistency.

### F4 (medium, CONFIRMED). The friend list is dropped when a listed player has no avatar
- Ruby player.rb:438-446 (`get_friend_list_offset_str`): `av = ava_cache[...] ? ... : pl.current_avatar` gives `Avatar.new` for a player without avatars. `av.id` is nil, so `av_set << 0` and the row is listed normally. No exception.
- Rust `db/social.rs:122-126`: `let Some((av_id,)) = av else { tracing::error!(...); return Ok(None); };`. data.rs:267 then sends **no** `sc_friend_list` at all.
- Scenario: a friend, request or block link points to an existing player who never made an avatar. That is easy to produce, since `cs_friend_apply(id)` accepts any player id (`create_friend_link` only defaults `o_num` to 10). Ruby lists that entry with avatar id `0`. Rust sends nothing for the whole page.

### F5 (medium, LIKELY). `combine` uses Ruby's cached binder slot list; Rust re-queries
- Ruby avatar.rb:488: `sci_set = binder.get_slot_card_inventory(set_id_list)`. It iterates the **cached** `chara_card_decks[0].chara_card_slot_inventories` association, and `combine` never refreshes. The material objects are those cached objects. `c.delete_from_deck` sets `chara_card_deck_id=0` on them, but they stay in the cached array.
- Rust `db/combine.rs:1168-1186` always reads `chara_card_slot_inventories WHERE chara_card_deck_id = binder` fresh.
- Scenario: two `cs_request_combine` calls naming the same material inventory, with no refreshing command between them (`cs_avatar_update_check`, a buy, and so on). Ruby finds the already-consumed material in the stale cache and combines again: the material is reused and the base gets exp and params a second time. Rust no longer finds it and returns `[false,0,0]`. The reverse also holds: a slot card that entered the binder after the cache was loaded (for example from another server) is not found by Ruby but is found by Rust.

### F6 (medium, LIKELY). `delete_deck` uses the deck's cached `card_inventories` in `before_destroy`
- Ruby avatar.rb:1317-1326 → `chara_card_decks[index].destroy`. The `before_destroy` hook (chara_card_deck.rb:55-61) iterates `self.card_inventories` of the **cached** deck object and sets each card to the binder.
- Rust `db/live_avatar.rs:649` `destroy_deck`: `UPDATE card_inventories SET chara_card_deck_id = binder WHERE chara_card_deck_id = deck` (fresh).
- Scenario: deck 2 holds only card X. `cs_update_card_inventory_info(X, 1, 0)` moves X to deck 1. Inside, `inventories_list` refreshes and loads every deck's `card_inventories` with X still in deck 2. The move is saved, and no recursion happens because deck 2 is now empty, so the cache stays stale. A following `cs_delete_deck(2)` with no refresh in between makes Ruby move X from deck 1 back to the binder. Rust leaves X in deck 1. Conversely, a card added to the deck after the cache was loaded keeps pointing at the deleted deck in Ruby (the card is lost), while Rust moves it to the binder.

### F7 (low, CONFIRMED). `combine` with a non-weapon base ignores the event/equip card's restriction
- Ruby avatar.rb:504, chara_card_slot_inventory.rb:409: `base_sci.card.restriction` and `restriction_add_param` read `EventCard#restriction` / `EquipCard#restriction` (real columns, often non-empty).
- Rust `db/combine.rs:200-206`: for SCT_EQUIP and SCT_EVENT, `SlotCard { card_cost, ..Default::default() }`, so `restriction == ""`.
- Scenario: a client sends an event card inventory as the base. Ruby filters cases with `combined_w_id == base.card_id` (when there are more than one), uses `COMB_ADD_PARAM_REST_SET` in the add limits and skips `change_restriction_act`. Rust does none of that. Only a malicious client can trigger it.

### F8 (low, CONFIRMED). `equip_part` image parsing differs for empty segments and nil image/duration
- Ruby avatar.rb:846/852: `i.avatar_part.image.split(/\+/).each { |e| str1 << e[e.rindex("_p")+2..-1] }`. An empty middle or leading segment (`"a_p1++b_p2"`, `"+a_p1"`) or a nil image raises NoMethodError.
- Rust `db/live_avatar_parts.rs:81-89`: `.filter(|e| !e.is_empty())` and `unwrap_or_default()`, so no error.
- Also `PartInventory#activate` (part_inventory.rb:90): `self.avatar_part.duration != 0` with a nil duration → `nil * 60` raises. Rust `n(self.cur.duration) != 0` treats nil as 0. The same applies to the regist path (`regist.rs:62`).
- Data-dependent: shipped AvatarParts all have images with `_p` and a numeric duration.

### F9 (low, CONFIRMED). `Player.get_cpu_player`: first CPU player instead of a random cached one, and no creation
- Ruby player.rb:121-136: picks `ai[rand(ai.size)]` and memcaches it. With no CPU player it does `Player.create` then `Avatar.regist("CPU", id, [], [])`, which raises (`CharaCard[nil].charactor_id`) after inserting the player row.
- Rust `db/duel_load.rs:274`: `ORDER BY p.id, a.id LIMIT 1` and returns `None` when there is none. With more than one CPU player Ruby picks a random one (and consumes one Kernel `rand`). Also, Ruby's `current_avatar` is `avatars[0]` (the first avatar); Rust takes the first avatar of the first CPU player, which is the same thing.

### F10 (low, CONFIRMED). `chara_card_check` / `same_person?` treat missing data differently
- Ruby chara_card_deck.rb:309-320 only dereferences `c` when another inventory exists (`(ci.id != cci.id) && cic.same_person?(c)`, short-circuit). `CharaCard#parent_id` raises if `charactor` is nil.
- Rust `db/live_avatar.rs:714-728` bails immediately when the moved card's chara card is missing, and also for the same inventory. `same_person` uses a LEFT JOIN, so a missing charactor never raises. Only reachable with missing master data.

### F11 (low, CONFIRMED). Player save paths write `updated_at` even when nothing changed
- Ruby uses `save_changes`, which is a no-op (no `updated_at` bump) when no column changed: `auth_on`/`auth_off` with the bit already set or cleared, `pass_failed` with the bit already set, `update_played_tutorial(t)` with the same t, and `Player.reregist` with identical email/salt/verifier.
- Rust `db/player.rs:103-114` `save_ints` and `reregist` (199) always issue the UPDATE with a new `updated_at`. (`same_ip_check` does guard.)
- The same pattern appears in `update_slot_card_deck` (Rust always rewrites deck/positions with a new updated_at on success; Ruby skips the save when nothing changed) and `Player::logout` (always rewrites `login_at`, same value).

### F12 (low, CONFIRMED). `Player#logout` / `count_total_time` with a nil `login_at` and nil `created_at`
- Ruby player.rb:270-272: `self.total_time += (self.logout_at - self.login_at)`, where `Time - nil` raises TypeError and nothing is saved.
- Rust `db/player.rs:444-448`: skips the total_time update and still saves `logout_at` and `state`. Edge data only.

### F13 (low, CONFIRMED). `cs_update_slot_card_inventory_info` has no entry log
- Ruby lobby_controller.rb:58 logs `[cs_update_slot_cardinventory_info] kind:... id:...` first. Rust lobby.rs:527 has no log.
- Other log-only differences:
  - `cs_avatar_use_item`: Ruby logs `use_item_id:#{it.avatar_item_id}`; Rust logs `inv_id`.
  - `cs_profound_notice_clear`: Ruby logs (with the "RaidDataServer" tag); Rust doesn't.
  - `cs_deck_max_check`: Ruby logs `*** deck max check`; Rust doesn't.
  - `do_login`'s final log lacks `ap:` / next-recovery.
  - Logging order differs in `cs_request_shop_info` (Ruby sends then logs).

### F14 (low, CONFIRMED). Test-fixture behaviour compiled into product code
- `db/combine.rs:1071-1151` `combine_fixture_random`: when `UNLIGHT_WEAPON_SYNTHESIS_PLAYER` / `UNLIGHT_WEAPON_DEDICATED_CRAFT_PLAYER` are set and the binder matches, the combine RNG is replaced by a seeded or fixed roll, using a process-global mutable state.
- `lobby.rs:78` `UNLIGHT_LOGIN_BONUS_INDEX` pins the login bonus.
- `draw_lot` has `halls_fixture_random` (live_avatar_items.rs:827).
- No effect unless the env vars are set, but Ruby has nothing like it.

### F15 (low, UNREACHABLE with shipped data). `Avatar.regist` doesn't apply the effects of the starting parts
- Ruby avatar.rb:226-238: `PartInventory.new { ...; i.equip }` → `equip` → `avatar_part.attach(self.avatar)`, which applies `PART_EFFECTS`, saves the avatar and runs `energy_recovery_check`.
- Rust `db/regist.rs:57-81` `insert_equipped_part` only inserts the row.
- Every part in REGIST_PARTS and DEFAULT_CLOTHES has `power_type 0` in `data/csv/ja/AvatarParts.csv`, so this is unreachable unless the data changes.

### F16 (low, UNREACHABLE/edge). `create_deck` level loop past the end of the table
- Ruby avatar.rb:1279 `while d.check_deck_level_up(false)`: `self.exp >= DECK_LEVEL_EXP_TABLE[level]` raises ArgumentError when the level runs off the table.
- Rust live_avatar_items.rs:536 stops via `unwrap_or(i64::MAX)`.
- Also: Ruby's `"Deck #{self.decks_num}"` uses the cached association size with no refresh, while Rust's `decks_num()` refreshes first (which also drops the notice and achievement caches). This only matters if decks were changed by another process.

### F17 (low, UNREACHABLE). `do_login` cut-off time zone
- Ruby lobby_controller.rb:887: `Time.local(2012,12,20,15,0)` uses the server's local zone. Rust compares against UTC `"2012-12-20 15:00:00"`. Only `login_at` values within that 2012 window are affected.

### F18 (low, LIKELY). Records 822-824 (`other_duel_cnt_check`, which uses `duel_foe_avatar_get_cache`) are not ported
- Ruby `Avatar#duel_foe_avatar_check_match_log` (avatar.rb:1591) is called by achievement.rb:2221, which saves `inv.progress = list.size`. The list is always empty because `RECORD_OTHER_AVATAR_DUEL_CHECK_START` is 2115, so the progress is saved as 0.
- Rust `db/achievement.rs:1451` falls into "condition not ported yet" → `false` with no progress write. The progress differs only if the stored progress was non-zero, for example an inherited prerequisite. (Belongs mostly to the achievement review.)

### Checked and found identical (selected)
- All 49 received lobby commands and their no-avatar behaviour, including the Ruby crashes Rust copies (block apply with `false[0]`, deck max check, clamps, dialogue start, the misspelt `exchageable`, the infection serial `s`).
- Also identical: the packet order (events before replies), the pushout and self-pushout handling, and `login_bonus_set` (`LOGIN_BONUS_OFFSET_TIME` = 0, ordinal vs yday, the `&&`/`||` precedence with a nil `login_at`).
- `update_check` event order, including the `duel_deck` refresh inside `get_deck_exp` / `deck_level_up`.
- `energy_recovery_check`: divmod, negative t, the nil `last_recovery_at` branch, and the remain-time values.
- `get_next_recovery_time`, `recovery_energy`, `energy_use`, `set_exp`, `check_level_up`, `set_gems`, `set_deck_exp`, `set_result`, `set_special_result`, and the constants EVENT_DUEL_01 / EVENT_CPU_DUEL_01.
- `equip_part` / `part_drop`, including the double detach through the stale `PartInventory[id]` and its separate avatar in `cs_part_drop`. Also `check_time_over_part`, the `get_end_at` truncation, `exchange` (default-proc Hash semantics, pop order, achievement check) and `update_chara_card_deck` (recursive repack and cached first checks).
- `update_slot_card_deck` / `slot_check`: negative indexes, the weapon count, the inv-id reset to 0, the equip crash, and the swapped card/deck position arguments in the failure packet. They give the same bytes.
- `create_friend_link`, `confirm_friend_link`, `delete_friend_link`, `create_block_link`, `friend?`, `Player.regist` validation, `Player#login` (flags off), `Player.logout_all`, `auth_off_all`, `update_invited_users` (it never inserts, because `check_already_exist?` finds the player itself), `name_check` (`$` before a newline), `Avatar.regist` (`a & b == a`, missing-card crash, deck, card and part order, event flags, invite presents), `rookie_present`, `set_result_image` (Dataset#update without updated_at, all states), `get_part`, `get_item`, `get_slot_card`, `get_chara_card`, and the Clamps retry counter and present flag.

---

## Coverage table

Status: same / DIFF (finding #) / not found / dead.

### controller/lobby_controller.rb (96)
| Ruby def | Rust | Status |
|---|---|---|
| cs_update_deck_info:15 | – (not a protocol command) | dead |
| cs_update_card_inventory_info:38 | lobby.rs:511 | same |
| cs_update_slot_card_inventory_info:57 | lobby.rs:527 | same (log F13) |
| cs_inventory_update_check:73 | lobby.rs:573 | same (in-process instead of memcached) |
| cs_create_avatar:86 | lobby.rs:645 | DIFF via regist F3 |
| cs_check_avatar_name:105 | lobby.rs:475/358 | same |
| cs_update_deck_name:111 | lobby.rs:730 / live_avatar.rs:276 | same |
| cs_create_deck:116 | lobby.rs:471 | same |
| cs_delete_deck:120 | lobby.rs:731 | DIFF F6 |
| cs_update_current_deck_index:126 | lobby.rs:737 | same |
| cs_request_growth_tree_info:134 | – (not a protocol command) | dead |
| cs_request_exchangeable_info:139 | lobby.rs:863 | same (raises) |
| cs_request_exchange:146 | lobby.rs:869 | same |
| cs_request_combine:157 | lobby.rs:876 / combine.rs:1153 | DIFF F5, F7, F14 |
| cs_avatar_update_check:167 | lobby.rs:729 | same |
| cs_avatar_use_item:172 | lobby.rs:836 | same (log F13) |
| cs_request_shop_info:183 | lobby.rs:554 | same |
| cs_avatar_buy_item:192 / buy_slot_card:197 / buy_chara_card:202 | lobby.rs:781-829 | same (controller level) |
| cs_avatar_buy_part:207 | lobby.rs:830 | same |
| cs_request_real_money_item_info:217 | lobby.rs:562 | same |
| cs_real_money_item_result_check:225 | lobby.rs:899 | same |
| cs_friend_apply:235 | lobby.rs:479 / social.rs:376 | same |
| cs_block_apply:249 | lobby.rs:487 / social.rs:426 | same |
| cs_friend_confirm:263 | lobby.rs:495 | same |
| cs_friend_delete:277 | lobby.rs:503 | same |
| cs_draw_lot:291 | lobby.rs:850 | same (controller; F14 fixture) |
| cs_copy_card:306 | lobby.rs:842 | same |
| cs_set_avatar_part:320 | lobby.rs:709 | same |
| cs_parts_vanish_check:335 | lobby.rs:883 | same |
| cs_part_drop:340 | lobby.rs:884 | same |
| cs_achievement_clear_check:352 | lobby.rs:742 | same |
| cs_achievement_special_clear_check:361 | lobby.rs:752 | same |
| cs_notice_clear:366 | lobby.rs:757 | same |
| cs_request_sale_limit_info:371 | lobby.rs:761 | same |
| cs_request_achievement_info:380 | lobby.rs:766 | same |
| cs_event_serial_code:389 | lobby.rs:135 | same |
| cs_new_profound_inventory_check:417 | lobby.rs:944 | same |
| cs_change_favorite_chara_id:426 | lobby.rs:772 | same |
| cs_change_result_image:432 | lobby.rs:776/369 | same |
| cs_lobby_chara_dialogue_start:438 / _update:449 / _select_panel:460 | lobby.rs:951-973 | same (error text differs) |
| finish_/flag_check_/flag_set_/jump_/give_item_lobby_chara:470-507 | lobby.rs:167 | same (error text differs) |
| cs_infection_collabo_serial_code:510 | lobby.rs:594/906 | same |
| cs_clamps_appear_check:541, clamps_appear?:546 | lobby.rs:926 / money.rs:426 | same |
| cs_clamps_click:560 | lobby.rs:931 / money.rs:439 | same |
| cs_get_notice_selectable_item:604 | lobby.rs:939 | same |
| cs_profound_notice_clear:612 | lobby.rs:780 | same (log F13) |
| cs_deck_max_check:619 | lobby.rs:892 | same |
| regist_avatar_event:625 | lobby.rs:212 flush mapping | same |
| 33 *_event_handler:670-865 | lobby.rs:214-287 | same (all 33 mapped; quest and profound events correctly dropped) |
| pushout:872 | lobby.rs:447/614 | same (async message) |
| do_login:878 | lobby.rs:312 | DIFF F1 (also F17) |
| do_logout:924 | lobby.rs:394 | same |
| tag_collect_event_set_initial_avatar_item:930 | – | dead (TAG_COLLECT_EVENT_ON=false) |
| send_event_avatar_part:947 | – | dead (XMAS_EVENT_ON=false) |
| event_start_item_send:961 | lobby.rs:332 (skipped) | dead (cut-off 2006 is earlier than any possible login_at) |

### protocol/lobbyserver.rb (3)
| setup:17 | lobby.rs:420 command_count | same |
| unbind:24 | lobby.rs:632 | same |
| online_list:36 | session OnlineList | same |

### model/player.rb (43)
| def | Rust | Status |
|---|---|---|
| logout_all:72 | player.rs:237 | same |
| state_clear_all:77 | – | dead (no caller) |
| regist:85 | player.rs:128 | same |
| reregist:107 | player.rs:196 | DIFF F11 (low) |
| get_cpu_player:121 | duel_load.rs:274 | DIFF F9 |
| get_prf_owner_player:138 | player.rs:169 | same (no memcache) |
| login:156 | player.rs:341 | same |
| logout:225 | player.rs:432 | DIFF F12 (edge) |
| login_bonus_set:250, update_login_at:263 | lobby.rs:293 | same |
| count_total_time:269 | player.rs:440 | F12 |
| auth_on/auth_off/auth_off_all:275-290 | player.rs:212-234 | DIFF F11 (low) |
| login?/auth?/penalty?/comeback?:293-347 | player.rs:67-77, 272 | same |
| lock:302 | – | dead (no caller) |
| pass_failed:309 | player.rs:250 | F11 |
| auth_failed:316 | – | dead (empty) |
| same_ip_check:319 | player.rs:117 | same |
| comeback:325 | player.rs:385 | same (unreachable) |
| current_avatar:350 | player.rs:262 / various | same (see F3/F4 for the Avatar.new case) |
| get_friend_list_str:365 | – | dead (no caller) |
| get_friend_list_offset_str:405 | social.rs:77 | DIFF F4 |
| create_friend_link:455 | social.rs:376 | same |
| confirm_friend_link:475 | social.rs:395 | same |
| delete_friend_link:480 | social.rs:414 | same |
| create_block_link:485 | social.rs:426 | same |
| invite_friend:490 | regist.rs:84 / social.rs:156 | same |
| send_comeback_friend:495 | social.rs:180 | same |
| login_check:500 | – | dead (no caller; would raise ArgumentError) |
| invited?:511 | regist.rs:97 | same |
| invite_succeed:515 | regist.rs:116 | DIFF F3 |
| comebacked?:556 / comeback_succeed:566 | player.rs:277/289 | same (unreachable, COMEBACK_EVENT=false) |
| friend?:595 | social.rs:451 | same |
| friend_num:607 | – | dead |
| confirmed_friend_num:611 | achievement.rs:1547 | same (not re-verified in depth) |
| update_invited_users:623 | auth.rs:305 | same (never inserts) |
| update_comebacked_users:634 | – | dead (data_controller command missing from protocol? Rust has no handler; Ruby `cs_update_comebacked_users` is not in datacommand list) |
| update_played_tutorial:645 | player.rs:255 | F11 |

### model/avatar.rb 1-1800 (121)
| def | Rust | Status |
|---|---|---|
| cristmas_event_on:120, set_all_friend_max:157 | – | dead (no callers) |
| get_last_check_time:128, get_num_of_retries:136, present_has_received?/=:148-152 | money.rs:412 | same |
| Avatar.regist:165 | regist.rs:150 | DIFF F3, F15, F8 |
| rookie_present:289 | regist.rs:232 | same |
| name_check:325 | lobby.rs:358 | same |
| binder:338 | decks()[0] | same |
| coins:343 | items.rs:132 | same |
| tickets:357, copy_tickets:367 | items.rs:255 | same |
| item_count:377, item_count_later:387, set_item_count_later:399, full_item_count:411 | achievement.rs:1490-1525 | same (nil created_at edge only) |
| get_some_weapon_list:421 | achievement.rs:1327 inline | same (not re-verified in depth) |
| duel_deck:433 | live_avatar.rs:261 | same |
| exchangeable?:439 | – | dead (controller calls misspelt name) |
| exchange:449 | items.rs:961 | same |
| combine:482 | combine.rs:1153 | DIFF F5, F7, F14 |
| parts_num … slots_num:582-623, item_inventories:586, full_item_inventories:593, unused_item_inventories:660 | avatar.rs info_set | same |
| item_list_str … part_used_list_str:630-818 (15 list helpers) | avatar.rs:647-780 | same |
| check_time_over_part:799 | parts.rs:242 | same |
| equip_part:822 | parts.rs:254 | DIFF F8 (edge) |
| part_drop:876 | parts.rs:316 | same |
| all_equiped_parts_check:888, get_equiped_parts_list:913 | avatar.rs:470 | same |
| setted_parts_id_list:895, setted_parts_list_str:904 | social.rs other_avatar_info | same (not re-verified) |
| cards_list_str … slot_card_position_list_str:924-1076 (14 helpers) | avatar.rs info_set | same |
| max_cc_level_get:1080 | – | not found (only caller is CharaRecord, which is not used by any ported server) / dead |
| get_deck_index:1106 | live_avatar.rs:830 (deck_index 0) | same |
| deck_index_list_str … deck_max_cost_list_str:1111-1215 | avatar.rs info_set | same |
| update_deck_name:1136 | live_avatar.rs:276 | same |
| deck_name:1218 | – | dead (no caller) |
| current_cards_ids:1227 | matching.rs:348 | same (not re-verified in depth) |
| get_quest_log:1239, set_quest_log:1244 | quest.rs:1120/1125 | same |
| duel_deck_cards_id_str:1249, duel_deck_mask_cards_id_str:1257 | game.rs:250 / watch.rs:1385 | same (other review) |
| update_current_deck_index:1266 | live_avatar.rs:267 | same |
| create_deck:1274 | items.rs:532 | DIFF F16 (edge) |
| delete_deck:1317 | live_avatar.rs:296 | DIFF F6 |
| removed_deck_remain_card_update:1330 | live_avatar.rs:768-780 | same |
| update_chara_card_deck:1338 | live_avatar.rs:731 | DIFF F10 (edge) |
| update_slot_card_deck:1373 | live_avatar.rs:788 | same (F11 updated_at) |
| deck_clean_up_all:1398, deck_clean_up:1405 | avatar.rs:344 | DIFF F2 |
| update_check:1463 | live_avatar.rs:440 | same |
| parts_update_chek:1491 | – | dead (empty) |
| set_exp:1496, check_level_up:1505 | duel.rs:27/41 | same |
| set_duel_deck_exp:1520, set_deck_exp:1524 | duel.rs:86 | same |
| set_gems:1533 | duel.rs:73 / achievement.rs:1774 | same |
| set_quest_point:1542 | quest.rs:1101 | same (no listener for the event) |
| set_result:1551, set_special_result:1584 | duel.rs:143/218 | same |
| duel_foe_avatar_check_match_log:1591, duel_foe_avatar_get_cache:1604 | – | not found (F18) |
| energy_recovery_check:1611 | live_avatar.rs:406 | same |
| energy_max?:1640 | live_avatar.rs:343 | same |
| energy_use:1645 | quest.rs:476 | same |
| recovery_energy:1659 | live_avatar.rs:387 | same |
| recovery_energy_force:1673 | – | dead (no caller) |
| set_recovery_interval:1682 | – | dead (no caller) |
| get_recovery_interval:1688 | live_avatar.rs:339 | same |
| get_quest_find_pow:1693 | quest code (not re-verified) | same |
| get_next_recovery_time:1699 | live_avatar.rs:348 | same |
| get_energy:1715, check_energy:1720 | quest.rs:~468 | same |
| get_part:1730 | achievement.rs:1789 | same |
| get_item:1763 | achievement.rs:1817 | same |
| get_slot_card:1793 | achievement.rs:1845 | same |

## Coverage stats
- Defs in scope: 263 (lobby_controller 96, lobbyserver 3, player 43, avatar 1-1800 121).
- Reviewed: 263 (100%). About 10 small helpers ported inline in other modules (achievement, matching, watch) were only located and spot-checked.
- Not found in Rust: 3 (get_cpu_player creation branch, max_cc_level_get, duel_foe_avatar_*). Dead in Ruby: about 20 (listed above).
- Findings: 2 high, 4 medium (2 confirmed, 2 likely), 12 low (F7-F18).
