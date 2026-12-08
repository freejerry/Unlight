# Round 13 — A-recheck (blind review, c0c9197 -> 78b3098, `server-rs/crates`)

## Scope / coverage

| Area | Files | Hunks | Reviewed |
|---|---|---|---|
| db/achievement.rs | 1 | 12 | 12 |
| db/avatar.rs | 1 | 5 | 5 |
| db/combine.rs | 1 | 3 | 3 |
| db/duel_load.rs | 1 | 3 | 3 |
| db/ev_chain.rs | 1 | 2 | 2 |
| db/live_avatar_duel.rs | 1 | 1 | 1 |
| db/live_avatar_items.rs | 1 | 6 | 6 |
| db/live_avatar_money.rs | 1 | 6 | 6 |
| db/live_avatar_parts.rs | 1 | 5 | 5 |
| db/live_avatar_profound.rs | 1 | 2 | 2 |
| db/live_avatar_quest.rs | 1 | 10 | 10 |
| db/match_log.rs | 1 | 1 | 1 |
| db/regist.rs | 1 | 2 | 2 |
| db/scenario.rs | 1 | 7 | 7 (literal_tests hunk = test code, not used) |
| db/social.rs | 1 | 1 | 1 |
| watch_duel.rs | 1 | 1 | 1 |
| duel_ctrl.rs | 1 | 2 | 2 |
| net.rs | 1 | 4 | 4 |
| rule/feats1.rs | 1 | 1 | 1 |
| rule/mod.rs | 1 | 1 | 1 |
| num.rs | 1 | 1 | 1 |
| scripts.rs | 1 | 2 | 2 |
| services/data.rs | 1 | 2 | 2 |
| services/game.rs | 1 | 18 | 18 |
| services/matching.rs | 1 | 16 | 16 |
| services/quest.rs | 1 | 3 | 3 |
| **Total** | **26** | **117** | **117 (100%)** |

Sequel 4.49 literal and typecast behaviour was checked by running the gem (scratchpad/gemhome). `Kernel#rand(-n)` was checked in Ruby.

---

## (A) Status of earlier findings at 78b3098

### r9 A
| Finding | Status | Note |
|---|---|---|
| r6 N1 + NEW-2 residual (write_after_read) | FIXED | net.rs Read arm writes when `write_after_read \|\| write_before_close`, then clears the flag |
| r6 N2 / N3 | FIXED | |
| r6 N4 | STILL OPEN | |
| r7 F1 | FIXED | |
| r7 F2 (walk + World loss) | FIXED | quest.rs keeps the world on a land_bonus_on error and uses catch_unwind+resume_unwind on a reward_event panic |
| r7 F3 (logout rescue) | CHANGED | unbind is now wrapped (`rescued` + println). Dispatch ErrorMAX `service.logout` (net.rs:648) and `exit_logouts` (net.rs:613) are still unwrapped |
| r7 F4 -> NEW-1 (watch cache) | FIXED (online) | `rec` writes inside the engine via rule::live::run; `frozen` is dead online. See N13-6 for a timing residual |
| r7 F5, F6, F8 | FIXED | |
| r7 F7 | STILL OPEN | |
| r7 N2 (game.rs NULL name `unwrap_or_default`) | STILL OPEN | |
| NEW-3 (raid.rs) | STILL OPEN | not in diff |
| NEW-4 (EvServer Data/GameReward) | FIXED | ev_chain.rs `GameReward` / `Data`; set at game.rs:656 and data.rs:111/419 |
| NEW-5 | STILL OPEN | |

### r9 B
| Finding | Status | Note |
|---|---|---|
| N1 (lit_pk) | CHANGED, mostly fixed | `[]`->None, falsy checks, Symbol handled; nested-array residual, see N13-4 |
| N2 (scenario typecast_int) | FIXED | now `sql_literal` |
| N3 (fire_pack_error) | FIXED | |
| N4 (scenario parser) | FIXED | `\v`, `:a=`, `;`/newline, comments, `__END__`, `==`/`!=` |
| N5 (get_own_card `[[2]]`) | FIXED | residual for `[]`/Symbol/`[[a,b]]` elements, see N13-4 |
| N6 (active-not-last chain runs fn) | STILL OPEN | now observable in the land_clear no-match path (Note 1) |
| N7 | UNREACHABLE (unchanged) | |
| N8 | FIXED | |
| Older carried items (r6 B2 log, r4 sort, D-10 UTF-8, D4 updated_at, created_days, mem_row) | STILL OPEN | not touched |

### r9 C
| Finding | Status |
|---|---|
| F1(a) get_quest_treasure_event raise | FIXED (`raises = count != 3 \|\| quest_listener`) |
| F1(b) send_prf_info raise | FIXED (`push_raising` only when listened) |
| F2 invite_succeed on level-up | FIXED (live_avatar_duel.rs) |
| F3 exchange COIN/rarity | FIXED |
| F4 reset_result/reset_bp events | FIXED (`push_vals(Ev::Result, ...)`) |
| F5 treasure Option fields | FIXED; residual: Note 2 (position_bonus_level) |
| F6 empty chara_card_id never reads deck_cards_id | STILL OPEN |
| B5 log, decks_num, 05-N3, test hooks | STILL OPEN |

### r10 A
| Finding | Status |
|---|---|
| N1 matching NULL columns | PARTIAL: items 1-5 FIXED; item 6 STILL OPEN (`get_cpu_room` `pick` does `cpu.unwrap_or(0)`; CpuRoomData rule NULL -> 0) |
| N2 duel_deck_cards `n()` (live_avatar_quest.rs:982) | STILL OPEN |
| N3 NULL current_deck | CHANGED: fixed in matching/game/achievement; over-correction in quest.rs (N13-1); missed copy in allocated_treasure (N13-2) |
| N4 | FIXED |
| Notes (friend?(nil), mid-duel inventory delete) | unchanged |

### r10 B
| Finding | Status |
|---|---|
| R10B-1/2/3 (logs) | STILL OPEN |
| R10B-4 quest_ba_name NULL | FIXED |
| R10B-5 slot_combine_data NULL | FIXED |
| R10B-6 Combine Case::result nils | FIXED (`@@combine_param` memo still not modelled, r2 #5) |
| R10B-7 exchange NULL require | FIXED |
| R10B-8 next_ids / end_positions | FIXED |
| R10B-9 check_road_exist uses `nexts` | STILL OPEN |
| C-1..C-3 | unchanged |

### r10 C
| Finding | Status |
|---|---|
| N1 CPU deck `avatar_id IS ?` | FIXED |
| N2 mixed-NULL card_position | FIXED |
| N3 live.rs:160 passive_no NULL | STILL OPEN |
| N4 logs, E1-E4 | STILL OPEN |

### r11
| Finding | Status |
|---|---|
| A1 `Uncaught` never constructed (net.rs:663-687) | STILL OPEN |
| A2 get_own_vanguard_card_id NULL deck | FIXED |
| A3 | STILL OPEN |
| A4 get_quest_flag raw column | FIXED |
| B-1 delete_all_cpu_data | FIXED (cache read first, ORDER BY id) |
| B-2, B-3 (data.rs log), B-4 | STILL OPEN |
| C F1 infection serial bytes | FIXED (`rawstr::decode`) |
| C F2a friend_list name RawText | FIXED |
| C F2b regist.rs invite/invited names | STILL OPEN; also plain String names at live_avatar_items.rs:954, combine.rs:1214 |
| C F3, F5 | STILL OPEN |
| C F4 parts set_stat raw | FIXED |
| C F6 | PARTIAL: rm_item_type/num/item name/parts_type FIXED; match_logs.warn, MatchLog refresh, estimation NULLs STILL OPEN |
| World::rand negative residual | FIXED (`unsigned_abs`) |

### r12
| Finding | Status |
|---|---|
| A | no findings |
| B N1 (feats.rs:352) | STILL OPEN; notes N2-N4 unchanged |
| C NEW-1 (chara.rs:383 `a(1).i() as usize`) | STILL OPEN |
| D N1 profound raise | FIXED |
| D N2 negative deck level (live_avatar_duel.rs:137) | STILL OPEN |
| D N3 rand(-n) | FIXED |
| D N4 unlight-srp lib.rs:31 `trim_start` | STILL OPEN |
| Flash policy F18 partial | unchanged |

**Totals (A):** about 40 FIXED, about 35 STILL OPEN, 4 CHANGED/PARTIAL (r7 F3, r9 B N1, r10 A N1, r10 A N3). Over-corrections: 1 (N13-1).

---

## (B) New findings

No high and no medium findings.

### N13-1 — low — quest.rs: NULL current_deck raises for every CPU enemy (over-correction) — CONFIRMED (reading; operator data)
- Ruby: `app/server/model/cpu_card_data.rb:95-113` (via `chara_card_deck.rb` `get_cpu_deck` / `ai.rb:24`). `chara_card_decks[current_deck]` is read only when CpuCardData exists, `allocation_type == QUEST_ALLOC_TYPE_COST` and there is at least one condition.
- Rust: `server-rs/crates/.../services/quest.rs:302-304`
  ```rust
  if enemy != 0 { let cd = av.row.current_deck.ok_or_else(|| ...)?; ... }
  ```
- Trigger: an avatar row with current_deck NULL starts any quest battle with a non-zero enemy whose CpuCardData is not cost-allocated. Ruby proceeds; Rust errors.
- Also pre-existing: an out-of-range current_deck gives cost `None` in Rust, which skips allocation; Ruby raises NoMethodError on `nil.current_cost`.

### N13-2 — low — allocated_treasure still maps a NULL current_deck to the binder (missed copy of r10 A N3) — CONFIRMED
- Ruby: `app/server/model/treasure_data.rb:97`: `chara_card_decks[current_deck]` with nil raises TypeError.
- Rust: `server-rs/crates/.../db/live_avatar_quest.rs:1095`
  ```rust
  deck_at(n(row.current_deck))
  ```
- Trigger: NULL current_deck and a treasure allocation; Rust uses deck index 0 (binder) and grants against it.

### N13-3 — low — real_money DECK with NULL num fails before granting set items — CONFIRMED (reading; operator data)
- Ruby: `live_avatar` `real_money_item_to_item` runs `real_money_deck_set_all_cards` (grants the extra set items) and only then raises at `num.times`. Inside, a set item with a NULL num raises.
- Rust: `server-rs/crates/.../db/live_avatar_money.rs`: an up-front bail when `rmi.num == NIL_NUM && typed.contains(kind)` (DECK included); `real_money_deck_set_all_cards` loops `0..NIL_NUM`, which is empty and does not raise.
- Trigger: a real_money_item of DECK type with NULL num, redeemed through the lobby event-serial path (no transaction). Ruby leaves the extra set items granted; Rust grants nothing. A set item with NULL num: Ruby raises, Rust silently grants zero.

### N13-4 — very low — nested-array / Symbol literals in lit_pk and get_own_card — CONFIRMED (Sequel run)
- Ruby (Sequel 4.49): `[]` -> `(NULL)`; `[[a,b]]` is a condition specifier -> `(a = b)`; a Symbol is a column reference.
- Rust: `db/achievement.rs` `lit_pk` and `get_own_card` via `db/scenario.rs` `sql_literal` (Sym -> Err; len 0 -> Err; len >= 2 -> Err).
- Differences:
  - `get_own_card`: an element `[]` errors where Ruby matches nothing (`IN ((NULL))`); `[[1,2]]` errors where Ruby has `level IN (1 = 2)`; a Symbol level errors where Ruby has `level = id`.
  - `lit_pk`: `[[]]` errors where Ruby gives nil; `[[2,2]]` errors where Ruby finds id 1.
- Reachable only through scenario GiveItem data.

### N13-5 — low — signals before serve are deferred — CONFIRMED (reading)
- Ruby: the TERM trap is installed in `ULServer.setup`. Before it, the default action kills the process at once (or exits at the next step inside `initialize_CPU_deck`).
- Rust: `net.rs` `stop_requested` / `request_stop` (`send_replace`) / `serve` `stopped_early`; duel_load.rs checks `stop_requested` at each ccd loop.
- Trigger: SIGTERM during startup. Rust finishes init (cache flush, ensure_models, ranking init, CPU decks up to the next ccd), logs the "Start" lines, then runs exit_server. Ruby would not log "Start" or run exit_server.

### N13-6 — low — watch-cache failure on the client-command path delays packets — LIKELY
- Rust: `services/game.rs` ~1395-1413 (`w.ev` path): a panic in `rec` skips `pump`, so packets already queued wait for the next duel tick (<= 0.3 s). The tick path (`duel_update_rescued`) pumps correctly.
- Ruby sends them in the same turn.

### N13-7 — log only — unbind panic skips "Connection unbind >>" log — CONFIRMED
- Ruby: every server's `unbind` does `rescue => e; puts e.message` and then logs "Connection unbind >>".
- Rust: e.g. `services/game.rs:1632`, `services/quest.rs:1238`: after a panic is caught, the trailing log line is skipped.

### N13-8 — log only — exchange CCID log prints i64::MIN for a NULL key — CONFIRMED
- Rust: `db/live_avatar_items.rs` `exchange_requirements` log uses the `NIL_CARD` sentinel; Ruby interpolates nil as "".

---

## Notes (not counted)
1. Residual of r9 N6: in the land_clear no-match path, when `get_quest_treasure_event` is in an active chain but not last, Ruby's function raises ArgumentError; Rust returns Ok(false).
2. `position_bonus_level` reads a NULL value as 0 (`n(d.value)`); Ruby returns nil.
3. `invite_succeed` with a NULL player name searches `""` where Ruby uses `IS NULL`.
4. A test hook is still in product code: env `UNLIGHT_QUEST_FOE_DAMAGE` (services/quest.rs ~412).
5. Over-correction checks that came out the same as Ruby: game `prev_level` nil raise (unreachable, set_exp raises first); `apply_results` allowing lp nil when wp <= 0 (same as Ruby).
6. FEAT_HELL `float_to_i` panics on Inf/NaN, the same as Ruby `ceil` FloatDomainError.

## Coverage stats
- 117/117 hunks in 26 files reviewed (100%).
- New: 0 high, 0 medium, 5 low (N13-1, N13-2, N13-3, N13-5, N13-6), 1 very low (N13-4), 2 log-only (N13-7, N13-8).
- Confidence: 6 CONFIRMED, 1 LIKELY (N13-6), N13-4 confirmed by execution.
