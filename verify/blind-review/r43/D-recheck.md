# r43-D: recheck of 958e7bd (diff a5e332a..958e7bd, 17 files)

Method: I read every hunk of `git diff a5e332a 958e7bd` against the Ruby original (app/server/src). I checked library behaviour with Ruby 2.7.8: `rand(0).class`, `[Bignum].pack("N")`, `5 != 5.0`, `Random#rand(0)`, and `10**19 + 10.0`. Blindness rules were followed. I ignored comments that claim parity.

## Scope and coverage table

| Hunk (Rust @958e7bd) | Ruby counterpart | Status |
|---|---|---|
| services/game.rs:216-220, 1561-1567, 1590 (`sock`, `negotiation_nil_shared`) | ulserver.rb:153-177 `negotiation(nil)` -> `@player = nil`; game_controller `cs_match_start` / `cs_debug_code` gate on `@player` | same (C41-1 FIXED) |
| services/watch.rs:980-1015 (`gone`, `prune_gone`, `release_object`), 1395-1398, 1717-1723, 1743, 1871-1883 | watch_controller.rb:181, 1283-1301; watchserver.rb:26-37; ulserver.rb:204-212 | same (C41-2 FIXED) |
| services/lobby.rs:107-133, 672-711, 732-737 (inventory flag key) | lobby_controller.rb:38-82 `@avatar.player_id` | same (C41-3 FIXED) |
| services/quest.rs:64-68, 211-222, 1062-1064, 1158-1196 (`avatar_is_current`, `player_avatar`) | quest_controller.rb:22-31, 515-523; player.rb:350-360 | cs_get_quest same, with side differences N2 and N3 (C41-4 FIXED for cs_get_quest) |
| rule/mod.rs:361-367 `rand_num`; feats1.rs:1365; feats3.rs:3769-3771, 4198 | chara_card.rb:8996, 24141-24143, 25159 | same; casablanca (chara_card.rb:10603) not converted, see N1 |
| db/combine.rs (Num memo, getn/setn, combine_update, over_check, normal_combine_id_check, save, weapon_data, Case::result mod 2, CombineRandom::float) | combine_case.rb:153-165, 275-304; chara_card_slot_inventory.rb:136-180, 347-620, 699-711, 837-937; avatar.rb:481-579 | same (r36 R2 FIXED); informational N6 |
| db/mod.rs:265-312 `BigInt`, `big_bind`; avatar.rs:59-60, 1157, 1233; live_avatar.rs:50-52, 147-149, 379-385, 402-410; live_avatar_parts.rs:155-158; achievement.rs:643, 2457-2466; live_avatar_items.rs:116-146, 231-237, 607-613; live_avatar_duel.rs:103-107; lobby.rs:257; quest.rs:144 | avatar.rb:1533-1539 `set_gems`, shop buy (`self.gems = ret[0]`), `update_gems_event` pack 'N' | Bignum storage and packets same; residuals N4 and N5 |
| unlight-srp lib.rs:187-195; auth.rs:151 | srp.rb:63-68 `rand(1000)` (Kernel) | same (B41-F1 FIXED) |

## Claimed fixes

### C41-1 (Game short negotiation then cs_match_start): FIXED
- The dispatcher (net.rs:988-995) calls `negotiation_nil` and then the new `negotiation_nil_shared`. Game's version clears `sides[sock].player`.
- `match_start` returns when `side.player.is_none()` (game.rs:895). `CsDebugCode` checks `s.player` (game.rs:1401). Both now see nil, as Ruby's `@player` is nil.
- A side is only created in Login, after `handle` has set `conn.sock` (game.rs:1590). So `sock` is always set when a side exists.
- unbind: `session.player` is None, so Rust takes the `closed = true` branch. Ruby `unbind` skips `do_logout` without `@player`. Consistent.

### C41-2 (Watch audience list): FIXED
- Unbind without `@player`: Ruby keeps the object in `@@audience_list` and keeps calling `duel_update`. Rust now marks the viewer `gone` and keeps it while any audience entry points at it (watch.rs:1871-1883). Sends go to a dead channel. Ruby's `send_data` on an unbound connection writes nothing.
- When the watched duel finishes, `duel_finish_handler` (Rust dispatch) sends, then `release_object` bails on `player_id == None` before `watch = None`. That is the same point where Ruby raises `@player.id` (watch_controller.rb:1285).
  - The error ends `all_duel_update` (watch.rs:1494 `r?`). Ruby's exception leaves `each_value`, and the EM timer rescues it (watch.rb:53-58). Audiences later in the list miss that tick in both.
- Entry replaced (`set_audience`) or deleted by another connection's `release_object`: `prune_gone` drops the unreferenced viewer. Ruby's object is then unreferenced too.
- Short negotiation followed by `cs_watch_finish` / `cs_watch_start` in the same read: `negotiation_nil_shared` clears `viewer.player_id`, so `release_object` and `set_audience` bail where Ruby raises on `@player.id`.
- Re-negotiation to B, then unbind: `do_logout` deletes key B. The A entry still points at the connection, so the viewer is kept with `player_id = None`. Ruby `logout` sets `@player = nil` (ulserver.rb:209). Same.
- If `release_object` raises inside `do_logout`, Rust leaves `player_id` as is. Ruby leaves `@player` set as well. Same.

### C41-3 (Lobby inventory-flag key): FIXED
- The key is now built from `av.row.player_id`, with nil printing as an empty string. This matches `"#{@avatar.player_id}"`.
- `cs_inventory_update_check` reads it only when the avatar exists, as Ruby's `if @avatar` does.
- No avatar in `cs_update_*`: Rust bails before any send. Ruby skips the `if` and then raises at `CACHE.delete("..#{@avatar.player_id}")`. Same result.
- Ruby has no other reader or writer of these keys (grep).

### C41-4 (Quest `cs_get_quest` after re-negotiation): FIXED for `cs_get_quest`
- Ruby `@player.current_avatar` is `@player.avatars[0]`, memoised on the Player object (player.rb:350-360). do_login takes `@player.avatars[0]`, the same cached association object.
- Rust models this as follows:
  - `Negotiation` clears `avatar_is_current` and `player_avatar` (a new Player object).
  - do_login sets `avatar_is_current` and adopts a cached `player_avatar` when the id matches (the same object becomes `@avatar`).
  - `cs_get_quest` otherwise uses or creates `player_avatar` with `events_off`. Ruby's object has no `init`, so `@event` is nil.
  - With no avatar at all, it falls back to `get_quest_without_avatar` (Ruby `Avatar.new`).
- do_login when B has no avatars: Ruby keeps the old `@avatar`. Rust returns before setting `avatar_is_current`, so later `cs_get_quest` uses B's path. Same.
- Residuals of the same "`@player.current_avatar` vs `@avatar`" class remain elsewhere (N2) or were added by the new path (N3).

### r36 R2 / B41-F2 (`rand(0)` gives a Float): combine FIXED; feats PARTIAL (casablanca missed, N1)
- Combine mod 2 with `max == 0` now gives `Num::F(float + min)`. It draws the same two 32-bit words as Ruby's `rand(0)` (`RubyRandom::float`, Kernel stream).
- The value flows as Ruby's does:
  - Merge: `new + old`; float addition is commutative.
  - `combine_base_sap` getter: `.to_i` only for sap (`getn`).
  - `a + v`, then `limit_check` of the getter value: for sap the limit sees the truncated value, for the others the Float.
  - `incre` with `v > 0`.
  - `COMB_PASSIVE_SET[v]` truncates the index; `card_id = v` goes through Sequel's `Integer(v)`.
  - `over_check`: a Float total minus an integer max never reaches 0, and the loop never ends in both. f64 arithmetic is identical.
  - `normal_combine_id_check` compares the same values.
  - before_save `NUM2INT` truncation (`-x + 128` applied first, as in Ruby).
- `weapon_data` sends the int fields truncated (`get`), as `pack` does. The `cnt` / `cnt_max` / `passive_pass_set` strings use `Float#to_s` (`getn` / `passive_pass_set_n`). The only fields that can carry a Float are pass values (set by `passive_id` via mod 2), and they print as Ruby prints them.
- Feats: `scolor_attack`, `directional_beam` and `carp_quake` (both draws) now use `rand_num`:
  - `tmp_damage` is `Num`.
  - `draw_cards` compares with `Num` equality, so `1.xx` never equals the drawn count and the whole deck is drawn, as in deck.rb:39.
  - `finish_casablanca_feat` was not converted (N1).

### Bignum gems: FIXED for storage and packets; residuals N4 and N5
- `BigInt` reads a REAL cell as an integer (exact for integral doubles). Ruby's Sequel reads it back as an Integer (r36, confirmed).
- `big_bind` writes values past i64 as REAL. Sequel writes the literal, which SQLite stores as REAL.
- Packets use `g as u32`. Ruby 2.7.8 gives `[10**19+5].pack("N").unpack1("N") == 2313682949 == (10**19+5) & 0xffffffff`, and negative values match too. So Ruby takes the low 32 bits, as Rust does.
- `buy_article` no longer raises on a Bignum result (removes r36 N2's raise).
- `set_gems` (achievement), `get_gems`, `pay`: exact i128 arithmetic.

### B41-F1 (SRP `rand_hex` RNG): FIXED
- `rand(1000)` is now drawn from the process Kernel generator (`kernel_below(1000)`), only when `UNLIGHT_SRP_RAND` is unset.
- Rust draws before reading `Time.now`; Ruby reads the time first. The output is unchanged (same second, no other Kernel draw in between).
- `rand_hex()` with `thread_rng` is still used only by unlight-probe and tests.

## New findings

### N1 (low, UNREACHABLE with shipped data; CONFIRMED in code): casablanca still treats `rand(0)` as 0
- Ruby chara_card.rb:10603: `mov_up = rand(Feat.pow(@feats[FEAT_CASABLANCA]))+1`.
- Rust feats1.rs:1861: `let up = self.rand(p) + 1;`.
- With pow 0, Ruby's MOVE_UP state value becomes `1.xx` (Float) and enters move arithmetic. Rust stores 1. The packets are the same, because `on_buff_event` truncates the value when packing.
- r41 B41-F2 listed casablanca with the other three; this commit missed it. Shipped pow is at least 1.

### N2 (low, modified client or pre-login re-negotiation; CONFIRMED): `cs_quest_next_land` still uses `@avatar` where Ruby uses `@player`
- Ruby quest_controller.rb:148 `AI.chara_card_deck(enemy, @player)`: `get_cpu_deck` -> `get_allocation_id(player)` reads `player.current_avatar.chara_card_decks[current_deck].current_cost` (cpu_card_data.rb:102-103).
- Ruby :169 `MultiDuel.new(@player.current_avatar, ...)` gives the duel's `avatar_names[0]`.
- Rust quest.rs:327 `CostAvatar { avatar_id: av.id(), current_deck: av.row.current_deck }` and quest.rs:450 `names: [av.row.name ...]` both use `conn.avatar`.
- Scenario a: after re-negotiating to logged-in player B, a cost-allocated CPU monster is chosen by B's deck cost in Ruby and by A's in Rust (a different enemy deck). The duel name is B's in Ruby (read by the `DUEL_NAME_WATCH.gsub` lines) and A's in Rust.
- Scenario b: `@player` is nil (short negotiation, or negotiation for an unknown id, followed by `cs_quest_next_land` in the same read).
  - Ruby skips the allocation (`ccd && player`), then raises at `MultiDuel.new(@player.current_avatar` after `sc_next_success` and the `@current_*` updates. No duel starts.
  - Rust allocates by A's cost and `start_quest_duel` builds the duel and sends the session and start packets.
- This is the same class as C41-4 and was not covered by it.

### N3 (low, only on the new C41-4 path; CONFIRMED): the listener-less avatar still runs `use_energy_event`'s body
- Ruby avatar.rb:1653 `@event.use_energy_event(false) if @event`. The `current_avatar` of a Player that never ran `init` has `@event == nil`, so `get_next_recovery_time` is not run.
- Rust `energy_use` (live_avatar_quest.rs:579) always calls `use_energy_event(false)`, which runs `get_next_recovery_time` (live_avatar.rs:557-572). With `events_off` only the push is diverted.
- Effects on `player_avatar`:
  - When the stored `last_recovery_at` is in the future and energy is below max, Rust writes `last_recovery_at` (and `updated_at`). Ruby writes nothing.
  - A NULL `recovery_interval` makes Rust raise after the quest inventory was inserted. Ruby succeeds. The schema default makes NULL unlikely.

### N4 (low, only with gems above 2^53, i.e. after an absurd negative shop price; CONFIRMED): integer reward gems go through f64
- Ruby reward.rb:217 `@avatar.set_gems(add_point)` and RewardData gems are Integers, so Ruby `self.gems += i` is exact (Bignum).
- Rust `RewardEffect::Gems(i) => set_gems_f(i as f64)` -> `(g as f64 + i).trunc() as i128` (live_avatar_duel.rs:104).
- Example 1: gems = 10**19 (read back from REAL), +10.
  - Ruby: 10000000000000000010, saves, and sends low32 = 2313682954.
  - Rust: `1e19 + 10.0 == 1e19` (checked in Ruby), so no save; it sends 2313682944.
- Example 2: gems = 2**60 + 1 (stored as an exact INTEGER), +10.
  - Ruby writes 2**60 + 11.
  - Rust writes 2**60, a DB difference.
- The duel paths (Game, Quest, Raid) pass a Float in Ruby as well, so they match.
- The rounding is not new (a5e332a did the same in i64), but the Bignum claim makes this range reachable and it is not handled.

### N5 (low, residual of r36 N2; unchanged): coin cost is still clamped to i64
- live_avatar_items.rs:141-143: `(a[3+i] * amount).clamp(i64::MIN, i64::MAX)`.
- Ruby passes the exact (possibly Bignum, negative) product to `use_coin`. Only absurd negative coin prices are affected.

### N6 (informational, UNREACHABLE): `Slot::setn` stores the value even when it equals the old one
- Ruby setters only assign when `@x != n`. Ruby 2.7.8: `5 != 5.0` is false, so an Integer is kept when the new value is an equal Float.
- Rust `setn` (combine.rs:317-323) always stores, so `I(5)` becomes `F(5.0)` and would print "5.0" in `passive_pass_set`.
- This needs `rand(0)` to return exactly 0.0 or float sums to cancel exactly. That is not reachable in practice.

### Note (test aid only, not verified)
- `CombineRandom::Seeded` now answers `rand(0)` with `r.float()`. Ruby's `Random#rand(0)` raises `ArgumentError: invalid argument - 0` (checked).
- If the QA preloader routes `CombineCase#rand` through a `Random` instance, the seeded mode differs. I did not read the preloader (blind rules). It only matters when `UNLIGHT_WEAPON_*_PLAYER` is set.

## Coverage stats
- Diff hunks in scope: 17 files, all reviewed. The Ruby defs compared directly are the 24 listed in the table (counted with callers).
- Claimed fixes: 7 groups.
  - FIXED: C41-1, C41-2, C41-3, C41-4 (cs_get_quest), combine `rand(0)`, Bignum gems (storage and packets), SRP. Total 7.
  - PARTIAL: feats `rand(0)` (casablanca missed). Bignum gems has the residuals N4 and N5.
  - NOT FIXED: 0.
- New findings: 0 high, 0 medium, 5 low (N1-N5), plus 1 informational (N6) and 1 unverified test-aid note. N2 and N4 are existing differences next to the claimed fixes. N3 comes from the new code.
