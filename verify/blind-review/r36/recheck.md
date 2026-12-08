# r36 recheck of eab6d9f (fixes for round 33)

Scope: `git diff 9566c25 eab6d9f` (12 files). Ruby reference: app/server, Ruby 2.7.8 (`LANG=C.UTF-8`), Sequel 4.49 (scratchpad gemhome).
Harnesses: /tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r36h
- `h/`: verbatim copy of num.rs `float_to_i`, `ruby_gsub_str`, `ruby_float_to_s` (sed-extracted lines 329-408, 426-460) plus a copy of the rawstr encode/decode.
- `srp/`: links the real `unlight-srp` and `unlight-protocol` crates and runs the auth.rs flow: `text()` → `raw()` → session_key/strong_key/matcher/cert.
- Ruby side: names.rb, floats.rb, pk.rb, srp.rb (srp.rb is eval'd with GMP replaced by `Integer#pow`). Outputs: cmp_gsub.txt, rb_f.txt/rs_f.txt, rb_p.txt/rs_p.txt, srp_rb.txt/srp_rs.txt.

## Verdict per targeted finding

| r33 item | hunk(s) | status |
|---|---|---|
| B33A-1 gsub replacement escapes | num.rs `ruby_gsub_str`, duel_ctrl.rs `watch_name`, watch.rs:1226 | **PARTIAL**: the function is exact (56/56 cases). Two of the four duel_ctrl call sites raise at a different point than Ruby (R1) |
| B33A-2 EventSerial pass compare | live_avatar_money.rs:220-223 | FIXED |
| B33A-3 invalid-UTF-8 name at comment/log/notice | raid_chat.rs:220-223, profound.rs:1810-1813, achievement.rs:2187/2199 | FIXED (raise point matches Ruby's `save`). Caveat: the r5 B1 family (see notes) |
| B33A-4 / B33B-F1 SRP client key raw bytes | unlight-srp lib.rs, auth.rs:180/300/302 | FIXED for the client key (10/10 c_pub cases identical). The salt variant still differs (N1) |
| B33B-F2 Float#to_s | num.rs `ruby_float_to_s`; live_avatar_money `ruby_float`, `Num` Display, watch `float_s` | FIXED (15,475 values, 0 differences) |
| B33B-F3 rand(-n) | combine.rs:1033-1035 | **PARTIAL**: negative max fixed. max == 0 is still refused (R2) |
| B33B-F4 FloatDomainError on packed floats | duel_ctrl.rs:127-129, watch.rs:192-201 | FIXED (26 pack('N') cases identical) |
| B33B-F5 Bignum shop prices | live_avatar_items.rs:126-143 | FIXED for the reported case (positive price overflow). Negative prices: N2 |
| C33-2 CPU deck cards reload | duel_load.rs:340, 614, 860-872 | FIXED for the reported scenario. Small residual in fallback mode: N3 |

Counts: 6 fixed, 2 partially fixed (B33A-1, F3), 0 regressions in normal play. New findings: 0 high, 0 medium, 3 low (N1-N3).

---

## B33A-1: gsub replacement escapes

### The function: exact
`ruby_gsub_str` reproduces `rb_reg_regsub` with `regexp = Qnil` (a String pattern):
- `\1`..`\9` are dropped, because `p = s` is set before the `continue`;
- `\k<name>` raises IndexError, because NAME_TO_NUMBER is 0 with a nil regexp;
- `\k<` without `>` raises RuntimeError;
- `\k` without `<` and unknown escapes are kept;
- a lone trailing `\` is kept;
- a backslash followed by a non-ASCII character keeps both.

Matrix: 56 names were run against `"__NAME__さん"` (names.rb vs harness `h gsub`). All 56 are SAME, including the IndexError/RuntimeError split. The matrix covered:
- `\0 \& \' \` \\ \1 \5 \9`, `\k<> \k<x> \k<x \k<名> \k<名 \k<\0> \0\k<> \k \kx`;
- `\\\\0`, `\\\0`, a lone `\`, `名\0前`, `\名`, `名\`;
- invalid UTF-8 after force_encoding: `\xFF`, `\xE3\0`, `\xE3\x81\0`, `\k<\xFF>`, `\k<\xFF`;
- a valid U+10FFFF char next to a backslash.

Invalid bytes are carried as rawstr private-use characters. Their bytes are never `\`, `<` or `>`, so scanning is the same as Ruby's one-byte `mbclen` on invalid bytes. Only the exception message differs: Ruby's IndexError for `\k<\xFF>` reads `"\xFF"`, and Rust's has the mapped character. That is log text only.

### R1 (medium, CONFIRMED by reading; same trigger as B33A-1: an avatar name containing `\k<...>`): two call sites raise later than Ruby

**Battle result.** Ruby duel_controller.rb:638-652:
```ruby
def duel_battle_result_phase_handler(duel, ret)
  audience_str_data = [DUEL_MSGDLG_BTL_RESULT,DUEL_NAME_WATCH.gsub("__NAME__",duel.avatar_names[duel.initi[0]].force_encoding("UTF-8"))] if duel&&duel.avatar_names
  if ret[0].size==0
    ... set_message_str_data(DUEL_MSGDLG_BTL_RESULT,name)
  else
    a = audience_str_data = nil
  end
  ... sc_duel_battle_result_phase(...)
```
- The gsub is the first statement and runs whatever `ret[0]` holds.

Rust duel_ctrl.rs:1127-1140:
```rust
if at(&ret, 0).arr().is_empty() { ctrl(w).message(DUEL_MSGDLG_BTL_RESULT, ...) }
...
ctrl(w).send("sc_duel_battle_result_phase", ...);
let aud = if at(&ret, 0).arr().is_empty() { J::Array(vec![.., watch_name(w, w.duel.initi[0])]) } else { J::Null };
```
- When `ret[0]` is non-empty, Ruby raises in every battle-result phase where the `\k<>` avatar holds initiative. Rust never calls `watch_name`, so it does not raise and the duel goes on.
- When `ret[0]` is empty, Ruby raises before it sends anything. Rust first sends the BTL_RESULT message and `sc_duel_battle_result_phase` to the first controller's client (frames queued before a panic still go out, game.rs:1428), then panics.

**Trap action.** Ruby duel_controller.rb:1181-1197 (and the foe side at 1200-1216):
- order: `set_message_str_data(..)`, then the gsub (which raises), then `sc_entrant_trap_action_event`.

Rust duel_ctrl.rs:1375-1387:
- order: `c.message(..)`, then `c.send("sc_entrant_trap_action_event", ..)`, then `watch_name(..)` (which panics).
- Rust sends one extra `sc_entrant_trap_action_event` frame before the raise.

**Other sites.** DetermineMove (506) and BuffOn (1313/1323) raise at the same point as Ruby: after the sends, before `set_cache_act_command`. Watch replay (watch_controller.rb:930/940 vs watch.rs:1223-1227) also matches: the gsub is evaluated before `set_message_str_data`.

**After the raise.** In both versions the exception leaves the listener chain, so the other controller's handler and the rest of the engine step are skipped. Rust catches it with the existing catch_unwind sites, `duel_command` (game.rs:1430) and `duel_update_rescued` (rule/duel.rs:231). These model Ruby's server-loop rescue the same way they do for other engine raises. Only the two orderings above differ.

**Ruby 2.7 note (not counted).** For AI duels, Ruby's `avatar_names` side for the AI is `AI.name`, a frozen String in 2.7, so `force_encoding` raises FrozenError before gsub is reached. This is r7 N1, still pending the reference-version decision. The fix does not change it.

## B33A-2: EventSerial: fixed
- Ruby's `str_eql` returns true only when the lengths match and `rb_str_comparable` holds. For UTF-8 against ASCII-8BIT that needs one side to be 7-bit (or both empty), and then memcmp.
- Run: `["" == "".b, "ab"=="ab".b, "é"=="é".b, broken=="..".b]` gives `[true,true,false,false]`.
- Rust `p == Some(pass) && pass.is_ascii()` gives the same result in every case: a mapped invalid byte is non-ASCII, so it fails.
- Pre-existing, not part of this fix: a stored `pass` that is not valid UTF-8 makes the `Option<String>` decode fail in Rust, where Ruby just compares false. Operator data only.

## B33A-3: invalid UTF-8 names: fixed
- **RaidChat** cs_set_comment: the check sits before `profound::set_comment`, the same point as Ruby's `pc.save` (profound_comment.rb:49-55). Nothing is stored, cached or sent in either version.
- **ProfoundLog::set_damage**: the check sits at the INSERT, as Ruby's `pl.save` (profound_log.rb:57-66) does, so the CACHE set and delete are skipped in both. It covers both callers (raid.rs:338 damage, raid.rs:370 heal, where the boss name is `a_name`).
- **write_notice**, update path:
  - Ruby: `an.body += "|#{b}".force_encoding("UTF-8")`, then `save_changes`. The `before_update` cache delete runs, then the literal raises.
  - Rust: cache delete, then the check. Same.
- **write_notice**, insert path: `d.save` raises; in Rust the check comes before the INSERT. Same.
- Every notice that embeds another avatar's name goes through `Achievements::write_notice`. live_avatar.rs:732 rewrites only a body already stored.
- `QuestLog::write_log` (`set_quest_log`, live_avatar_quest.rs:1396) has no caller in Rust, and Ruby's `cs_set_quest_log` is undefined, so it is dead in both.
- Caveat (r5 B1 family, not counted): `utf8_literal_check` also raises for a name that holds a *valid* U+10FF00..U+10FFFF character, because rawstr maps those byte by byte. Ruby accepts it. The fix adds four more sites with this behaviour. It needs a modified client.

## B33A-4 / F1: SRP client key: fixed
- srp.rb `srp_compute_u`, `get_session_key`, `get_matcher` and `get_cert` concatenate the ASCII-8BIT packet string and index bytes in `hex2array`.
- Rust now passes `raw(&c_pub)` everywhere. `String#hex` via `from_utf8_lossy` stops at the first non-hex byte, as Ruby does.
- Run with these keys: `ab\xFF`, `\xFF`, `1f あ`, U+10FFFF+`12`, `abc\0def`, `\xE3abcdef0123`, plain hex, `a\xffb\xfe\xfdc`, ` \t-ff\xff`, `0xab\xff_cd`, `éab`.
- u, S, M and cert are identical in all cases where the salt is ASCII.

### N1 (low, CONFIRMED by running; crafted client): a salt that is not ASCII still diverges
- Ruby `get_matcher` builds `array2hex(@m)+hexdigest(username)+salt+c_p_key+s_p_key+strong_key`. `salt` is the DB value (UTF-8).
  - **Valid non-ASCII salt with an ASCII c_pub** (`"sält"`, c_pub `"ab"`): the concatenation is a UTF-8 String, so `hex2array` uses `length`/`[i,2]` in *characters*. Ruby M=`e04b2626…`, Rust M=`bb2f5824…` (Rust hashes bytes). Ruby's login therefore succeeds for a different matcher than Rust's.
  - **Non-ASCII salt (valid or invalid) with a non-ASCII c_pub**: Ruby raises `Encoding::CompatibilityError` in `get_matcher` (UTF-8 + ASCII-8BIT). Rust computes a matcher and answers `sc_request_reregist` and pass_failed, or `cert`.
- Reachable only when a crafted client registers a non-ASCII salt: `length_of :salt, minimum 8` is the only validation. This is the "F1 salt variant" r33 left unrun. It is not a regression.

## F2: Float#to_s: fixed
- floats.rb generated 15,475 doubles and compared them against `h float`, with 0 differences. The sample included:
  - every `1e±k`, `-1e±k`, `1.5e±k`, `9.999…e±k` and `1.2345678901234567e±k` for k = -330..320;
  - `10**e` and its prev_float/next_float for e = -20..20;
  - x.5 values, negatives, ±0.0, ±Infinity, NaN (including random-payload NaNs), subnormals (5e-324, MIN), MAX, EPSILON;
  - 0.1+0.2, ±1/3, 2**53±1, 2**63, 2**64, 1e16±, 999999999999999.9;
  - 5,000 random bit patterns, 5,000 random magnitudes and 2,000 large integers as floats.
- All four users now share it: live_avatar_money `ruby_float`, the scripts.rs backup CSV, `Num` Display and watch `float_s`.
- Pre-existing note, not part of the diff: scripts.rs:859 reads REAL columns through `CAST(... AS TEXT)`, which may round to 15 significant digits before `ruby_float`. Ruby formats the exact double. Operator backup tool only; not re-verified.

## F3: rand(-n): partial
- `rand(max.abs())` for max < 0 matches Kernel#rand(-n) (r33 run: same draws). Both the Seeded and the Kernel paths take `|max|`.

### R2 (low, residual of F3; operator data)
- `max == 0` is still refused (`ensure!(max != 0, ...)`), and the whole combine fails.
- Ruby `rand(0) + min` draws a Float, so the combine goes on with a Float parameter.
- Unchanged from r33; the new comment acknowledges it.

## F4: packed floats: fixed
- pk.rb vs `h toi` (the same `float_to_i` the hunks call, masked to 32 bits): 26 cases, all identical. Cases: ±0.5, ±1.5, ±1.9, 2**31, 2**32+3, -(2**32+3), 2**63, 2**63+2048, -2**63, 2**64, 2**64+4096, ±1e20, ±1e300, 2**80+2**30, 5e-324, -0.0, 4294967295.9, ±Inf, NaN.
- ±Inf and NaN raise FloatDomainError in Ruby and panic in Rust, at the same point: building the packet's arguments, before the send.
- watch.rs: JSON cannot carry a non-finite number, so that branch stays unreachable. It is consistent anyway.

## F5: shop Bignum: fixed for the reported case

### N2 (low, CONFIRMED; operator data with a huge negative price): the new `i64::try_from` raises where Ruby completes the purchase
- Ruby shop.rb:91-92: `ret = [gems - a[2]*amount, [...]]`. With `price = -5e18`, `amount = 2` the result is a Bignum (gems + 1e19).
  - avatar.rb:2478-2486 then runs `amount.times get_item`, `use_coin`, `self.gems = ret[0]`, `save_changes`.
  - Sequel writes the literal `10000000000000000000`; SQLite stores it as REAL and Sequel reads it back as Integer 10**19 (run with Sequel 4.49).
  - The purchase succeeds.
- Rust live_avatar_items.rs:141 bails with "bignum too big to convert into `long long'" inside `buy_article`, before any item is granted.
- The coin vector is still computed in i64 (`a[3+i].unwrap_or(0) * amount`, line 139). A huge negative coin price wraps to a positive count. Ruby passes a negative Bignum to `use_coin`.
- Before the commit Rust wrapped instead; both behaviours differ from Ruby. Only absurd negative prices trigger it.

## C33-2: CPU deck reload: fixed for the reported scenario
Ruby reload points on the shared `@@CPU_DECK` object:
- `cards` (refresh, then `card_inventories`): MultiDuel.new `deck2.cards` / `deck1.cards`;
- `cards_id` (check_CPU_deck at init);
- `mask_cards_id` (game_controller.rb:77/87).

Rust now reloads:
- in `load_deck`, after the alive check, matching Ruby where `refresh` raises "Record not found" before associations are cleared;
- in `deck_cards_id` (init).

Rust's order matches Ruby's in each server:
- Game CPU: cpu deck first. Rust loads the cpu deck and then the opponent's (game.rs:1003-1004); Ruby's `MultiDuel.new(AI, opp, cpu_deck, …)` handles deck1 = cpu first.
- Quest: player deck, then cpu.
- Raid: `profound_start_set_up` reads boss names and runs the existence test from the snapshot. The duel's `deck.cards` then reloads it (raid_controller.rb:34-50 vs live_avatar_profound.rs:427-461 and raid.rs:792).
- Watch: the CPU replay reloads, as watch_controller.rb:114-119 does.

The boss-name scenario in C33-2 now behaves like Ruby, and so does the emptied-deck one (the next lookup falls back to the name query and sees the empty deck).

Game `mask_cards_id`: Rust uses `deck_card_ids` (no reload) right after `load_deck`'s reload, within the same request. No observable difference.

### N3 (low, CONFIRMED by reading; operator edits only): fallback mode refreshes the kept snapshot in Rust but not in Ruby
- Once `@@CPU_DECK[x]`'s snapshot is empty (after a duel reloaded it following an operator delete), Ruby `get_cpu_deck` returns a **new** object found by name on every call. That object's `cards` reload never touches `@@CPU_DECK[x]`, which stays empty, so every later lookup reads the DB live.
- Rust `cpu_deck_cards_reload` refreshes every entry whose `deck == deck_id`. The by-name deck usually has the same id, so the next `load_deck` repopulates the kept entry. After that, `cpu_deck_id` and `cpu_deck_card_inventories` answer from that snapshot, not from the DB now.
- The two differ only if the operator then edits the deck's inventories again. Rust's boss names and existence test lag by one duel; Ruby's are live.

## Regressions searched
- `ruby_gsub_str`: no panic paths. Slices land only on ASCII positions or the ends of the string, and `match_indices` is boundary-safe. The empty-pattern guard is unreachable.
- Float `to_s` change in `Num` Display: all formats were previously identical for |x| in [1e-4, 1e15). Only out-of-range magnitudes changed, and those now match Ruby.
- The SRP API change to `impl AsRef<[u8]>` leaves the ASCII paths byte-for-byte the same (verified).
- `cpu_deck_cards_reload` is a no-op for player decks: their ids never equal a CPU deck id.
- No new differences were found outside N1-N3, R1 and R2.
