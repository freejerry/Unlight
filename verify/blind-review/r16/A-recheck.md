# Round 16 — A-recheck (blind review, 94fb1df -> f5aaee4 `rb`, `server-rs/crates`)

Read only. Blindness rules followed (no tests/, fixtures, tools/compare, tools/legacy, *.md, git log, memory; parity comments ignored).
Tools used: Ruby 2.7.8 (`ruby -e`, a 220k-case fuzz plus a 160k-case precision fuzz of the shared parsers), a standalone compile of the Rust parser functions copied verbatim from `db/achievement.rs`, Fiddle calls into `rb_num2ull`, and a scratch build of the locked `regex` crate version.
Scratch files are in `/tmp/claude-0/-home-user/8c5e7848-317d-5c93-b665-529c227b7bc5/scratchpad/r16parse/` (the fuzz harness) and `.../scratchpad/rxt/` (the regex check).

## Scope / coverage

| File | Hunks | Reviewed | Result |
|---|---|---|---|
| db/achievement.rs | 4 (1 is test code) | 4 | parsers: N16-1 |
| db/avatar.rs | 7 | 7 | same (the NULL-position bails cannot be reached; `param1` see N16-2) |
| db/combine.rs | 1 | 1 | N16-2 |
| db/dialogue.rs | 1 | 1 | same (`IS ?` = Sequel nil filter) |
| db/duel_load.rs | 6 | 6 | cpu_deck_id: same except N16-4; TERM checks: see N13-5 |
| db/live_avatar.rs | 1 | 1 | same (cannot be reached) |
| db/live_avatar_money.rs | 4 | 4 | same |
| db/live_avatar_quest.rs | 6 | 6 | same |
| db/match_log.rs | 1 | 1 | same |
| db/profound.rs | 10 | 10 | same |
| main.rs / net.rs | 1 + 2 | 3 | N13-5 residual (log only) |
| rule/feat.rs | 1 | 1 | N16-1 / N16-4 |
| rule/feats3.rs, override_feats.rs | 1 + 1 | 2 | same |
| rule/num.rs | 1 | 1 | same (Sequel typecast does not rescue FloatDomainError) |
| services/game.rs | 2 | 2 | same; the same fix is missing in raid (N16-3) |
| services/quest.rs | 4 | 4 | same |
| **Total** | **54** | **54 (100%)** | |

---

## (A) Status of earlier findings at f5aaee4

### r15 B (negative index)
| Finding | Status | Note |
|---|---|---|
| **F1 (medium) negative room stage** | **STILL OPEN** | `services/game.rs:900` and `:964` still have `stage as usize` (-1 becomes usize::MAX). `rule/deck.rs:225` still indexes `self.m.stage_deck[stage]`. `services/watch.rs:1553` still has `stage.max(0) as usize`. game.rs changed only in the command-path `catch_unwind` hunk. |
| F2 (medium) Skill Drain negative index | **FIXED** | feats3.rs:2915 and override_feats.rs:105 now use `ruby_index` and panic only on `None` (Ruby `nil.get_feat_ids` / `nil.charactor_id`). `foe_index` now holds the normalised index; Ruby keeps the raw -1, but both are used only as `chara_cards[...]` subscripts (chara_card.rb:3944/21830), so there is no observable change. Unreachable nuance: Ruby clears `@feats_enable[FEAT_SKILL_DRAIN]` before the raise, while Rust panics before `set_fe(false)`. An out-of-range index cannot be stored, because entrant.rb:624 rejects it. |
| F3a quest/raid stage | STILL OPEN | quest.rs:427 and raid.rs:785 have `stage as usize` (line numbers moved by 4) |
| F3b SEND_QUEST_BONUS | STILL OPEN | live_avatar_quest.rs:1227 `usize::try_from` |
| F3c SLOTS2REWARD | STILL OPEN | duel_load.rs:782-784 and rule/live.rs:285-287 |
| F3d CHARA_FEAT_EVENT_NO | STILL OPEN | not touched |
| F3e raid boss buff id | STILL OPEN | raid.rs:270/276 |

### r15 A (NULL columns)
| Finding | Status | Note |
|---|---|---|
| N1 phantom card in Ruby's cached deck | STILL OPEN | live_avatar.rs:981-995 is unchanged (the push still happens only after the UPDATE succeeds) |
| N2 load_master card 20011 `feat_id`/`passive_skill_id` decoded as non-null | STILL OPEN | duel_load.rs:145/150 still `Vec<(i64,)>` |
| N3 scripts.rs `players.name` as `String` | STILL OPEN | scripts.rs:123-124 |
| §3 withdrawals (r13 F2/F3/F4, R10B-8/9) | still UNREACHABLE | The code now raises like Ruby anyway (see r13 B below) |

### r13 A (new findings)
| Finding | Status | Note |
|---|---|---|
| N13-1 quest NULL current_deck raised for every CPU enemy (over-correction) | **FIXED** | `CostAvatar` passes `current_deck` through. `cost_of` runs only inside the cost-allocated loop and per condition, after the condition is unpacked, as in Ruby `get_allocation_id`. Nil → TypeError; missing deck → `nil.current_cost`. |
| N13-2 allocated_treasure NULL current_deck → binder | **FIXED** | live_avatar_quest.rs:1097 bails |
| N13-3 real_money DECK with NULL num | **FIXED** | DECK is no longer in the up-front bail. The set cards are granted first, then the `times` raise. `real_money_deck_set_all_cards` raises for card types only, as Ruby's `case` does. |
| N13-4 nested-array / Symbol literals | STILL OPEN | lit_pk / sql_literal are not touched |
| N13-5 signals before serve deferred | **CHANGED (mostly fixed)** | TERM is now trapped only after `install_term_trap` (main.rs:91), where Ruby's `ULServer.setup` traps it. Before that, the default action kills the process, as in Ruby. CPU-deck init stops at finer steps. Residual (log only): a TERM during `initialize_cpu_decks` makes Rust return early and carry on to `TcpListener::bind`, `GameServer::new`, `spawn_timers` and the main.rs `"GameServer Start: ip[..] port[..]"` log before `serve` sees `stopped_early`. In Ruby, `exit_server`'s `exit` raises SystemExit inside `initialize_CPU_deck`, so game.rb:46's Start line never prints and no port is bound. No DB side effects (GameServer::new only SELECTs channels). The stop checks are also coarser than Ruby's trap (none inside `complete_destroy`), which only changes timing. |
| N13-6 watch-cache panic delays packets | **FIXED** in game.rs (the `catch_unwind`, then `pump`, then `resume_unwind`) and quest.rs. **Missed in raid.rs**: see N16-3. Minor: if `pump` itself returns Err after a panic, game.rs returns that Err instead of re-raising the original panic. Both end in the same rescue, so only the log differs. |
| N13-7 unbind panic skips "Connection unbind >>" | STILL OPEN | game.rs:1644, quest.rs:1243 |
| N13-8 exchange CCID log prints i64::MIN | STILL OPEN | live_avatar_items.rs:1084/1122 |
| Notes 1-4 | STILL OPEN | position_bonus_level `n(d.value)` (live_avatar_quest.rs:341); test hook `UNLIGHT_QUEST_FOE_DAMAGE` still read (quest.rs:410) |

Older items carried in the r13 A table: no hunk touches r6 N4, r7 F3 (net.rs:612/662 unchanged), r7 F7, r7 N2, NEW-3, NEW-5, r9 B N6, r9 C F6, the r10/r11 logs, r10 A N1 item 6, R10B-9, r10 C N3, r11 A1 (`Uncaught`, net.rs:678-702), r11 B-2/3/4, C F3/F5/F6 residuals, or r12 B N1. They are all **STILL OPEN** as r13 left them.
- r10 A N2 (`duel_deck_cards` `n()`) is now **FIXED** (live_avatar_quest.rs:982-987).
- r10 A N3 is now **FIXED** in all copies.
- r12 C NEW-1, D N2 and D N4 were already fixed in r14.

### r13 B (duplicate sweep)
| Finding | Status | Note |
|---|---|---|
| F1 Skill Drain | FIXED | as r15 F2 above |
| F2 `CardInv.position: i64` | withdrawn (r15), now `Option<i64>` | All four new NULL paths (`deck_cards` bail, the `slot` position bail, `idx: Vec<Option>`, `join_opt`) are unreachable under NOT NULL. Each matches Ruby (`positon=` NoMethodError, `nil >= ` NoMethodError, `include?(nil)`, `join` of nil). No over-correction. |
| F3 `duel_load::deck_cards` COALESCE | FIXED (unreachable anyway) | Now `ORDER BY id`, then a stable sort on position, with a bail for a nil position when there are two or more rows (Ruby's comparator calls `positon=`). This matches glibc `qsort_r` (merge sort, stable) used by Ruby 2.7 on Linux. |
| F4 `removed_deck_remain_card_update` nil sort | FIXED (unreachable) | live_avatar.rs:1001-1005 |
| F5 three stale current_deck copies | FIXED | match_log.rs:38, live_avatar_quest.rs:982 (also: a missing deck now raises `nil.cards_id`, as `duel_deck.cards_id` does), :1097 |
| F6 quest_progress event flag NULL→0 | FIXED | :606 and :1736 use `event_flag_opt`; `nm(flag,"+")` raises like `nil + 1`. The StateUpdate `n(inv.quest_id)` sub-item is STILL OPEN. |
| F7 cpu_deck_id cost parse | FIXED | regex scan of every condition first, `[]` on nil raises, `split("~",2)` → `splitn(2)` (`"5~"` → hi 0 as in Ruby), nil upper bound raises only when `lo <= cost` (Ruby `&&` short-circuit), `allocation_id > 0 ? : self.id`. Residual: N16-4 (Unicode `\d`). |
| F8 selectable item missing elements | FIXED | missing 0..2 → `get_treasures_lit` with nil. Its `weapon_record_check` is `true` where Ruby passes `false`, but that matters only for TG_SLOT_CARD with a nil id and a non-nil num, which a gap-free `Vec` cannot hold. Unreachable. |
| F9 story_no NULL | FIXED | `Option`, `!= Some(0)`, nil deck index raises, nil parent → `chara_id IS NULL`, nil story → `level IS NULL`. A missing quest now raises `kind` as Ruby's log line 657 does. |
| F10 to_i/to_f copies | FIXED (unified) | combine.rs, avatar.rs, profound.rs and rule/feat.rs all use the shared parsers. The shared parsers differ from Ruby in two corner cases: N16-1. |
| F11 `Num::to_i` Inf/NaN | FIXED | `float_to_i` panics. I checked every one of the 37 call sites for over-correction: the duel arithmetic sites are Ruby `.to_i`; `[Inf].pack` raises FloatDomainError; the Sequel integer typecast (raid.rs:345/376, quest.rs:618, profound.rs:1280/1297) calls `Integer(Inf)`, and Sequel 4.49 `typecast_value` rescues only ArgumentError/TypeError, so it raises too. A finite out-of-i64 float still saturates where Ruby makes a Bignum (not reachable in practice). |
| r12 still-open (on_buff, SRP hex, deck level) | FIXED (r14) | srp lib.rs:31 now trims only the ASCII ISSPACE set |

---

## (B) New findings

No high and no medium findings.

### N16-1: the shared `ruby_to_i`/`ruby_to_inum`/`ruby_to_f` miss two Ruby parse rules (low, CONFIRMED by execution, client-reachable through one path)

**Rust:** `db/achievement.rs:172-264`.

**Ruby 2.7.8** (`rb_cstr_to_inum` base 10, `rb_cstr_to_dbl`). The full fuzz was 220k random strings over ` \t\v+-_.eE0159x　 \0dina` plus 160k precision cases. Every mismatch falls into one of two classes:

1. **`to_i`: the `0d`/`0D` decimal prefix after the optional sign.**
   ```
   ruby -e 'p "0d12".to_i, "-0d12".to_i, "0D12".to_i, "+0d1".to_i, " 0d9".to_i, "0d1_2".to_i'
   #=> 12, -12, 12, 1, 9, 12      Rust: 0, 0, 0, 0, 0, 0
   ```
   `"0d_1"`, `"0_d1"` and `"0d"` give 0 in both.
2. **`to_f`: a *signed* hexadecimal string goes through `ruby_strtod`'s hex path.** The `0x → 0.0` shortcut in `rb_cstr_to_dbl` checks only an unsigned leading `0x`.
   ```
   ruby -e 'p "0x1A".to_f, "+0x1A".to_f, "-0x1A".to_f, "-0x1p3".to_f, "-0x0e".to_f, "-0x".to_f'
   #=> 0.0, 26.0, -26.0, -8.0, -14.0, 0.0      Rust: 0.0, 0.0, -0.0, -0.0, -0.0, -0.0
   ```

Everything else matches bit-for-bit:
- whitespace (ASCII ISSPACE only; `\u3000` and NBSP stop the parse)
- `_` rules: `"1_e2"`→1/1.0, `"1e_2"`→1.0, `"+_1"`→0, `"1__0"`→1, `"1._5"`→1.0
- `".e1"`→0.0, `"1.5e"`→1.5, `"  -0"`→-0.0
- overflow: i64 clamp, `1e400`→Infinity, subnormals, 400-digit mantissas, correctly-rounded long decimals

**Reachability:**
- **Client:** `cs_get_notice_selectable_item(args)` (lobby.rs:1160 → live_avatar_money.rs:588: `select_index = arg_set[a.last].to_i`). A modified client that sends `"<id>,0d1"` (or `"-0d1"`) while holding a GET_SELECTABLE_ITEM notice:
  - Ruby: grants item 1 (or the last item).
  - Rust: grants item 0. The notice is consumed in both.
- **Operator data / stdin:** apology dates (achievement.rs:595-618), achievement `items`, card_cache, the cost conditions (only regex `\d` captures, so they cannot be affected), every `scripts.rs` `gets` number, and the profound `ttl` (`to_f`; only a signed-hex string differs).

**Fix:** accept `0[dD]` after the sign in `ruby_to_inum`, which also needs the `_` rule after the prefix (`"0d1_2"` = 12, `"0d_1"` = 0). For `ruby_to_f`, parse `[+-]0x…` as a C99 hex float (with optional `p` exponent), and return +0.0 for a sign followed by `0x` with no hex digits.

### N16-2: `combine_param1_str` values ≥ 2^64 or < -2^63 (low, CONFIRMED via Fiddle; operator data)

**Ruby:** `chara_card_slot_inventory.rb:271-290`: the inline C `param64_to_point` / `point_to_param64` call `NUM2ULL(self.combine_param1_str.to_i)`. Checked through `rb_num2ull`:
- 2^64 and 10^30 raise RangeError "bignum too big to convert into `unsigned long long'".
- -2^63-1 raises "bignum out of range".
- -1 gives 2^64-1.

**Rust:** `db/combine.rs:135-137`:
```rust
fn param1_value(s: &str) -> u64 { crate::db::achievement::ruby_to_inum(s) as u64 }
```
This truncates to the low 64 bits, after saturating at the i128 bounds for strings of 39 or more digits. Used by `combine_cost` (:143), the param reads (:287) and the combine update (:456).

The old code also truncated (`u128 as u64`), so this is not a regression, but the rewritten hunk still differs. `avatar.rs:127 param1()` (`>> 32`, `& 0xFFFFFFFF` on Ruby Integers) differs only past the i128 saturation point.

**Trigger:** an operator-edited `combine_param1_str` outside the u64 range. The server only writes `ULL2NUM` values, so normal play cannot produce one.
- Ruby raises on combine or slot info.
- Rust computes from the truncated bits.

### N16-3: raid duel commands still skip `pump` after an engine panic (the N13-6 fix was not applied to raid) (low, LIKELY)

**Rust** `services/raid.rs:622-641` `run`, and `duel_command` :983-1028:
```rust
let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(w)));
...
if let Err(p) = r {
    if let Some(e) = err.filter(|_| p.is::<ListenerRaised>()) { return Err(e); }
    std::panic::resume_unwind(p);          // unwinds out of duel_command
}
...
let r = run(conn, |w| match req { ... });
self.pump(conn, ctx).await?;               // not reached on a non-listener panic
```
A panic inside the engine that is not a `ListenerRaised` unwinds out of `run` and then out of `duel_command` before `pump`. The frames the engine queued in `ctrl.out` earlier in the same command wait for the next DuelTick or AiTick pump. The admin `CsDebugCode` path (raid.rs:1324-1326) has the same shape.

**Ruby** (`raid_controller` cs_* → `entrant.*_action`): each frame is `send_data`'d as its event fires. The `docommand` rescue does not withdraw them, so they go out in the same reactor turn.

game.rs:1372-1425 and quest.rs:739-786 now pump before `resume_unwind`. raid.rs is the third copy and was not changed.

**Trigger:** any engine raise during a raid boss-duel command, i.e. a Ruby exception inside a feat or passive handler. The client gets the earlier frames up to about 0.3 s late, possibly after frames from the tick.

**Fix:** pump before `resume_unwind`. For example, keep the payload from `run` and resume it after `self.pump`.

### N16-4: the Rust `regex` `\d` is Unicode-aware; Ruby's `\d` is ASCII-only (very low, CONFIRMED by execution; operator data)

**Ruby:**
```
LANG=C.UTF-8 ruby -e 'p "\u0661:5".scan(/([\d~]+):(\d+)/), "\uff15:5".scan(/([\d~]+):(\d+)/)'
#=> [], []
```
**Rust** (`regex` at the locked version, scratch build):
```
r"([\d~]+):(\d+)".captures("١:5") -> Some("١")
r"([\d~]+):(\d+)".captures("５:5") -> Some("５")
```

**Sites:**
- `db/duel_load.rs:458`: the rewritten `cpu_deck_id` (in this diff).
- `db/live_avatar_quest.rs:1108` and `services/matching.rs:1385`: the other cost-condition copies.
- `rule/feat.rs:366` `COND_PTN` (`(\d?)`, `\*(\d)`).
- `scripts.rs:713` (`[^\d]+`).

**Effect:**
- A cost condition such as `"١~3:5"` raises `nil[0]` in Ruby. Rust matches it, and `ruby_to_i` turns the Unicode digit into 0, so the range becomes `0~3`.
- In `easing_condition_all_type`, `"W*５"`: Ruby leaves the optional `*n` group unmatched (nil), while Rust captures "５" (→ 0 copies).

Only non-ASCII digits in the `cpu_card_datas`, `treasure_datas` or feat condition columns trigger it.

**Fix:** `(?-u:\d)` or `[0-9]`.

---

## Notes (not counted)
1. game.rs:1421: when `pump` fails after a caught panic, the pump error is returned in place of the original panic. Both reach `rescued`, so only the log text differs.
2. Ruby 2.7 FrozenError: none involved.
3. The new `duel_load::cost_of` reads the deck list from the DB (`ORDER BY id`) on every condition. The code it replaces (`av.deck_at`) also read it fresh, so nothing changes against Ruby's cached `chara_card_decks`.

## Coverage stats
- Diff: 54/54 hunks in 18 files reviewed against Ruby (100%).
- Earlier findings rechecked: r15 B 7, r15 A 3 plus the §3 list, r13 A 8 plus notes and the carried table, r13 B 11 plus the r12 carry-overs.
- Status: r15 F1 (medium) **STILL OPEN**. r15 F2 FIXED. r13 N13-1/2/3/6, B F1/F3/F4/F5/F6/F7/F8/F9/F10/F11 FIXED (F6 sub-item open). N13-5 CHANGED (log-only residual). N13-4/7/8, r15 A N1-N3, r15 B F3a-e STILL OPEN.
- Over-corrections found: 0. Checked: every new bail in avatar/duel_load/live_avatar/live_avatar_quest/match_log/quest/profound, and the `float_to_i` change across 37 sites.
- New: 0 high, 0 medium, 3 low (N16-1 client-reachable via the selectable-item args, N16-2, N16-3), 1 very low (N16-4).
