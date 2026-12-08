# Round 3: friend links and weapon combine internals

Ruby: the `rb` branch working tree (`app/server/src`). Rust: `server-rs/crates/unlight-server/src`. The blindness rules were followed. I ignored parity claims in Rust comments.

## (A) What I covered

### Friend links

| Ruby def | Rust | Status |
|---|---|---|
| friend_link.rb `get_link` (with the `unless`-newline bug: memcache read only, the query always runs, nothing is set) | social.rs:386 `get_link_cache` + :396 `link_num` | same (`!= 2` drops NULL types on both sides) |
| `get_link_num`, `get_black_link_num`, `get_request_list_num`, `get_link_offset`, `get_request_list_offset`, `get_black_list_offset` | social.rs:76 `friend_list` | same (limit/offset raises, nil count) |
| `create_link` | social.rs:438 (tail), :419 `insert_link` | same: self check, `check_already_exist?`, default type 0, cache-delete order a,b |
| `create_block_link` | social.rs:506 | same: "already blocked by them", then MAX_BLOCK_NUM=10, then delete, insert, cache-delete. A self-block inserts in both. A re-block deletes and re-inserts with a new id in both. |
| `change_link_type`, `#change_type` | social.rs:468 `confirm_friend_link` | same: no direction check, so the applicant can confirm their own request and a BLOCK link can be turned into FRIEND. `save_changes` only on a real change. The cache-delete uses the link's own relating/related ids. |
| `delete_link` | social.rs:490 | same |
| `check_already_exist?` | social.rs:363 | same (`IS ?` for nil) |
| `#status`, `#other_id` | social.rs:33/42 | same, apart from the per-link `refresh` race (a link deleted mid-list gives 0 in Ruby). That race is not reported. |
| `get_all_link`, `get_friend_list_str`, `cache_delete`, `cache_update`, `==` | – | dead or log-only |
| `is_blocked`, `get_black_list`, `get_request_list` | raid/global_chat code | out of this scope (raid help and profound) |
| player.rb `create_friend_link` | lobby.rs:559-578 + social.rs:438 | the check order OWN_MAX → OTHER_MAX → APPLY, `>` vs `<=`, the nil other id and the other side's capacity (fresh `Player[o_id]`, NULL → 10) are all the same. **The own-capacity snapshot is DIFF (F1).** |
| `confirm_friend_link`, `delete_friend_link`, `create_block_link`, `friend?`, `confirmed_friend_num` | social.rs:468/490/506/532 | same |
| `invite_friend` (`InviteLog::invite`, check=true in Data, false in create_avatar) | social.rs:161, regist.rs:88 | same: check=false always inserts, and `check_already_exist?` has no side effect |
| invite_log.rb `check_invited?`, `check_already_exist?`, `invite_after_update` | regist.rs:101 / social.rs:161 / – | same / same / dead |
| `update_invited_users` | auth.rs | same (never inserts, because `Player[:name=>self.name]` exists) |
| comeback_log `comeback` | social.rs:186 | same |
| lobby_controller `cs_friend_apply`, `cs_block_apply`, `cs_friend_confirm`, `cs_friend_delete` | lobby.rs:559-611 | guards (`@player&&@avatar` vs `@player`) are the same; the nil paths were covered in R2 |
| data_controller `cs_request_friend_list`, `cs_friend_invite`, `cs_send_comeback_friend` | data.rs:297-331 | same |
| ulserver `negotiation`/`login`, lobby `do_login`, `cs_create_avatar`, `Player#login_bonus_set`/`refresh`/`current_avatar`, `Avatar#use_item` → `ItemInventory#use` → `AvatarItem#friend_max_up` → `Avatar#inc_friend_max` | session.rs:151, lobby.rs:524-540, 754-830 | analysed for F1 |

### Weapon combine

| Ruby def | Rust | Status |
|---|---|---|
| combine_case.rb `self.combine` (grouping by `limited`, `max_priority` starting at 0 so negative priorities are dropped, a block-local `c` that is fresh in each iteration, `i==0 \|\| size<2`) | combine.rs:1127 `combine_cases` | same |
| `get_update_param_hash` (merge order; point keys are summed, the others take the new value) | combine.rs:1171-1182 | same |
| `choose_one` (cumulative list, min 100, `rand(prob)`, reversed scan with a strict `>`, so roll 0 selects nothing) | combine.rs:1099 | same |
| `check?` (`add_list_used`; an empty material list passes) | combine.rs:938 | same |
| `condition` (memcache, no TTL, a miss resets both procs) / `get_range_judge_proc` / `get_condition_base_proc` / `get_condition_add_proc` | combine.rs:860-936 | same with shipped data (all requirements are `{:base=>[a..b]}` or `{:add=>[[id]]}`); the edges are known R2 items |
| `get_result_combined_param`, `get_mod_args`, and `add_point`, `add_point_rnd` (`rand(max)+min`; `rand(1)` consumes nothing, used by `:add_*\|0\|1`), `shift_point_rnd` (hash order t first, `n.times`), `shift_base/add_point_rnd`, `shift_base/add_point` (f==t collapses to `{f=>n}` in both), `set_max`, `set_passive`, `change_weapon` (base_max/add_max appended after the shift) | combine.rs:963-1056 | same; the arity and type edges are known R2 items |
| chara_card_slot_inventory.rb `before_save` + `update_combine_param1/2/3`, inline `param64_to_point`/`point_to_param64`/`point_to_param32`/`param32_to_point` | combine.rs:117-150, 437-496 | same: field order, sign-magnitude `-v+128`, unmasked `m`, `NUM2INT` sign extension, re-reading the string per field, uint32 truncation |
| all 17 memoised getters and setters (`\|\|=` memo, `modified!` when `memo != n`, including the duplicate `combine_base_sap=`) | combine.rs:269-302 | same (see F3 for the double-assignment nuance) |
| `set_combine_cnt`/`combine_cnt`/`*_max`/`*_pass` with `idx` ≥ 2 → `send(nil)` raises | combine.rs:287-301 | same (raise) |
| `combine_passive_num`, `combine_passive_set_idx`, `combine_passive_pass_set`, `combine_passive_id`, `combine_passive_cost`, `combine_cost` (passive cost thrown away, a third slot raises) | combine.rs:139-155, 347-397 | same |
| `have_exp` (double `material_exp` read), `update_exp` (table loop `break if exp<prm`, cap 20, level only set while <20, psv rule [29,2] reversed → 0/1, setter not saved) | combine.rs:399-437 | same; SC_LEVEL_EXP_TABLE and COMB_* constants compared with common_constants.rb |
| `limit_check`, `add_param_limit_check` (level + restriction_add_param read from the card at that moment, including after `:new_weapon_id`) | combine.rs:498-512 | same |
| `combine_update` (key order, double setter, the passive_id path, `incre` keys) | combine.rs:515-575 | same apart from F3 (unobservable) |
| `over_check` (`rand(l.size)`, removal and reset rules) | combine.rs:578-603 | same |
| `normal_combine_id_check` (start `[:base_sdp]`, max 0, ties ≠0, first two keys, rule table) | combine.rs:606-640 | same, all ten table cells |
| `change_restriction_act`, `delete_from_deck`, `use_combine_passive` (`combine_passive_num.times` counts the active ones, not their indices; B→A move), `get_all_passive_id`, `write_log` (reads only) | combine.rs:643-716, 257-273 | same |
| `card`, `restriction_add_param` | combine.rs:236-255, 341 | same |
| avatar.rb `combine` (split, shift base, `to_i` materials, binder association, base lookup with no ownership check, `combine_cases` association, reject rule with CHARA_GROUP_MEMBERS, pre/post log, success rule with COMB_EXP_ITEM_IDS, update/save order, refresh_inventory, change_restriction_act, deletes, event, return) | combine.rs:1294-1416 | same apart from F2 |
| `combine_weapon_passive_cnt_update`, `check_use_combine_passive` | combine.rs:1420-1445 | same (`duel_deck` calls `refresh`, so a fresh query is correct) |
| weapon_card.rb `get_passive_id`, `restriction_charas` | card_cache.rs (R2) | same |
| `material_add_param_list` etc., `combine_check` | – | dead (only `combine_check`, which has no caller) |
| lobby `cs_request_combine` | lobby.rs:1018 | same |

I also checked the data: every material card (1-21, 5000-7005, 9000-9005, 10000+) has `material_exp` > 0 in `data/csv/ja/WeaponCards.csv`. The CombineCases mod types in use are 0, 1, 2, 3, 7, 8 and 9; `limited` is 0/1/40/600, `priority` 0/5, `pow` 100/1000.

## (B) New findings

### F1 (medium, CONFIRMED; supersedes R2 N6). `friend_apply_capacity` is a stale snapshot in sessions where Ruby reads the live lobby avatar

**The disputed point, settled from the Ruby code paths:**

1. `Player#current_avatar` (player.rb:350-363) memoises `@current_avatar` on the **Player object**. The object comes from `self.avatars[0]`, the cached `one_to_many :avatars` association.
2. Sequel `Model#refresh` clears the association cache (`@associations`). It does not touch the plain instance variable `@current_avatar`. (This is Sequel 4 associations-plugin behaviour, from the Gemfile's `sequel ~>4.0`. The gem is not installed here, so I could not open its source.)
3. `@player` is a fresh `Player[id]` from `negotiation` (ulserver.rb:156). Player has no caching plugin.
4. In the lobby, the only caller of `@player.current_avatar` is `create_friend_link` (player.rb:458). Every other lobby use of `@player` (lobby_controller.rb:88-91, 238-281, 873-968; lobbyserver.rb:27; `rookie_present` ignores its player argument) never calls it.
5. `cs_avatar_use_item` → `@avatar.use_item` → `it.use(self)` → `friend_max_up` → `@owner.inc_friend_max` changes `@avatar` in memory and saves it (avatar.rb:1852, 3512; avatar_item.rb:685).

**The resulting sequences:**

- **Case A: the avatar existed at lobby login (normal play). STALE. Rust matches.**
  - `do_login`: `@player.avatars.size` loads the association; `@avatar = avatars[0]`. Then `@player.login_bonus_set` → `refresh` (player.rb:252) clears the association.
  - At the first `cs_friend_apply`, `current_avatar` reloads `avatars` and gets a **new** Avatar object B, reading `friend_max` from the DB at that moment. B is memoised for the whole connection and never refreshed or mutated.
  - Rust `lobby.rs:563-572` reads `friend_max` from the DB at the first apply and caches it for the connection. Same.
- **Case B: the avatar was created on this connection. LIVE. Rust differs.**
  - `do_login` with no avatar: `login_bonus_set` is never reached, so there is no refresh.
  - `cs_create_avatar`: `@player.refresh; @avatar = @player.avatars[0]` (lobby_controller.rb:90-91) loads the association with `@avatar` itself.
  - The first apply (impossible before this, because of the `@avatar` guard): `current_avatar` returns `avatars[0]`, which **is `@avatar`**. Every later apply reads `@avatar.friend_max` in memory, which `inc_friend_max` updates.
  - Also live when `rookie_present` raises, because `@avatar` was already assigned.
- **Case C: `do_login` raised before `login_bonus_set`. LIVE.** Possible raise points are lobby_controller.rb:888 (`@player.login_at < st` with a nil `login_at`), `create_event_quest_flag` and `event_start_item_send`. `do_command` rescues the error and the connection stays up (ulserver.rb:90-95; Rust net.rs:672 also continues). Without the refresh, `current_avatar` is `@avatar`.
- **Case D: re-negotiation on a live connection, then an apply before Login. FRESH.**
  - Ruby: `negotiation` makes a new `@player` with no memo while `@avatar` stays set, so the next apply reads the DB again.
  - Rust: `Session::negotiation` (session.rs:151) does not clear `conn.friend_apply_capacity`; only Login does (lobby.rs:532). Crafted client.
- **Case E: Case A plus a second successful `cs_create_avatar` (a second avatar; only `uniqueness_of :name` is validated) before the first apply. LIVE**, through the reloaded `@avatar`. If it happens after the first apply, both sides keep the old snapshot.

**Rust:** `lobby.rs:563-572`

```rust
let capacity = match conn.friend_apply_capacity { Some(c) => c, None => { let c = social::friend_capacity(pool, p.id).await?; conn.friend_apply_capacity = Some(c); c } };
```

It is reset only at Login acceptance (`lobby.rs:532`). It is never refreshed after `friend_max_up` (live_avatar_items.rs:507-511 updates `self.row.friend_max`, which this check never consults).

**Ruby:** player.rb:458 `f_num = self.current_avatar.friend_max if self.current_avatar.friend_max`

**Scenario (Case B, normal client):**

1. A new player logs in to the lobby and creates an avatar (`friend_max` 10).
2. They send friend applies until they have 10 non-block links. Incoming requests count too.
3. They use a friend-slot item: `sc_update_friend_max(15)`.
4. They apply to another player:
   - Ruby: 15 > 10, so the link is created and `sc_friend_apply_success` is sent.
   - Rust: 10 ≤ 10, so it sends `sc_error_no(63)` and no link is written.

The error persists until reconnect. Case C/E behave the same way; in Case D Rust is stale where Ruby is fresh.

**Fix shape:** take the capacity from the live `conn.avatar` row whenever Ruby's `@player.@current_avatar` is `@avatar`. That is after `create_avatar`, and after a `do_login` that ended before `login_bonus_set`. Clear the cache on `negotiation`.

### F2 (low, CONFIRMED, crafted client). The combine base id accepts fewer string forms than SQLite

- Ruby avatar.rb:491: `base_sci = CharaCardSlotInventory[base_id]`, where `base_id` is the raw split String. Sequel literalises it as `WHERE id = '…'`.
- Rust combine.rs:1319: `base_id.and_then(|s| s.trim().parse::<i64>().ok())`.
- Checked with sqlite3 3.53 on an INTEGER PRIMARY KEY: `'12.0'`, `'1e1'` (→10) and `'1.2e1'` (→12) all match a row. `'12abc'`, `'0x0c'` and `'12.5'` do not. Rust's `parse` rejects the first three, so a request like `"12.0,345"` gets:
  - Ruby: a combine on inventory 12.
  - Rust: `sc_combine_result(false,0,0)`.
- Material ids use `to_i` on both sides and agree. Only a crafted client sends such ids.

### F3 (low, UNREACHABLE with shipped data). A setter assigned twice: Ruby marks the record modified, Rust does not

- Ruby `combine_update` and `change_restriction_act` assign each field twice: `x = a + v`, then `x = limit(...)`.
- When `a+v` is out of range and the clamp returns the old value, the first assignment still calls `modified!`. `save_changes` then writes `UPDATE … SET updated_at`.
- Rust (combine.rs:533-541, 643-651) calls `set` once with the clamped value, so `modified` stays false.
- If nothing else changed, Rust's `save` (combine.rs:441) skips the UPDATE. The only difference is `updated_at`.
- It cannot happen with shipped data:
  - Every material has `material_exp > 0`, so `exp` always changes in a successful combine.
  - In `change_restriction_act`, every add field is ≤ the old cap (level), so `+5` always stays within the new cap (level+5). The values really change.
- It is the same family as R2 N4.

### F4 (low, UNREACHABLE). `combine_param1_str` parsing edges

- Rust `param1_value` (combine.rs:127-141) strips every `_`:
  - Ruby `"1__2".to_i` is 1 and `"_12".to_i` is 0.
  - Rust gives 12 for both.
- For values ≥ 2^64, Ruby `NUM2ULL` raises RangeError, while Rust wraps (or gives 0 above u128).
- The server only ever writes `ULL2NUM(...).to_s`, so neither case is reachable without manual DB edits.

No other differences were found in the combine formulas, the RNG call order and counts, caps, `mod_args` parsing (beyond the known R2 #5/#14 items), exp/level, passive assignment or save order.

## (C) Residual gaps

- F1 relies on Sequel 4's "`refresh` clears the association cache" (`_refresh_set_values` in the associations plugin). The gem source is not in the container, so that part is from knowledge of Sequel, not a file I could open.
- `FriendLink::is_blocked`/`get_black_list` callers (raid help in global_chat, profound) were not compared; that is another area.
- In F2, the string-to-id semantics assume the Rust target DB (SQLite). Under the MySQL backend, which Ruby also supports, `'12abc'` would match id 12 as well.
- The per-link `status` → `refresh` race in the friend list (Ruby returns 0 for a link deleted mid-request) is not modelled in Rust. I did not report it.

Counts: friend defs in scope 34 (22 live, all reviewed; 12 dead or out of scope). Combine defs in scope 78 (all reviewed; 9 dead). New findings: 4 (F1 medium, F2 low, F3 low/unreachable, F4 low/unreachable).
