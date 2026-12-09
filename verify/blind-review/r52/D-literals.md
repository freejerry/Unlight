# r52 D: inline literal sweep (residual #90, round-43 C)

Snapshot: af8cf5f (extracted to scratchpad/r52d/src, read-only). Verdicts per def: scratchpad/review/r52/D-literals-verdicts.tsv (1377 rows: C1 262, C2 279, C3 836).

## Method
- I reran the extraction on af8cf5f:
  - **Ruby:** Ripper literal extraction found 4,486 defs and 12,723 literals.
  - **Rust:** a tokenizer found 5,656 units (2,301 fns and 3,355 match arms).
- Pairing comes from four sources:
  - **Name matching:** 1,597 named pairs (1,178 clean, 419 flagged); 629 defs were unmatched by name.
  - **Mention matching:** 197 pairs.
  - **duelmap:** 137 mapped, 3 not mapped.
  - **Manual relocation:** 9 overrides, found by grepping for distinctive constants.
- **C.1:** I mapped the 262 trivial-literal Ruby defs by hand and compared operators, boundaries and indexes.
- **C.2:** I hand-read all 279 pairs side by side. These are the 265 auto-accepted on the 0/1/-1 form alone, plus 14 that appeared in the rerun.
- **C.3** is an order-aware comparison. Scripts: scratchpad/r52d/c3/rb_sites.rb, rs_sites.py, c3.py and show3.py.
  - For every call site, index chain and array literal, I flattened the argument tokens into a sequence: int and float literals, true/false, and named constants (resolved to values on both sides).
  - On the Rust side, callees are expanded 2 levels deep. Log, format and error macros are skipped.
  - Each Ruby site is tested against the Rust unit(s) in this order:
    - **ok:** an ordered subsequence of some Rust site.
    - **PERM:** same multiset as some Rust site, but out of order.
    - **ok_split:** an ordered subsequence of the whole unit stream.
    - **ORDER:** same multiset as the unit stream, but out of order.
    - **missing:** none of the above.
  - A second pass drops booleans and retests, giving the `*_nobool` statuses.
  - Every PERM, ORDER and ORDER_nobool flag was hand-checked.

## Counts

**C.1 (262 defs)**

| Verdict | Defs |
|---|---|
| same | 182 |
| dead (no caller, or client-side only) | 77 |
| n/a (code generator; the Rust engine is hand-written) | 1 |
| known | 2 (see Excluded) |

**C.2 (279 pairs)**
- All 279 are the same.
- 10 pairs had been name-mapped to the wrong Rust function. Their real counterparts were relocated and compared:
  - quest_controller → quest.rs:541
  - watch_controller → watch.rs:1616
  - exchange_requirements → live_avatar_items.rs:1067
  - cpu_current_cards_ids → matching.rs:415
  - infection_serial_check → live_avatar_money.rs:332
  - use_item_with → live_avatar_items.rs:403
  - vanish → live_avatar_parts.rs:206
  - new_multi_duel → duel.rs:102
  - weapon_multi_num_check → achievement.rs:1924
  - Feat PHASES → feat.rs:59/173
- Points checked explicitly:
  - `(ids << x) ? 0 : 1` pushes booleans in Ruby; Rust's `to_string` matches.
  - Rb::bit nil semantics match.
  - Kernel `rand(0)` draws a float, in the rarity loops.
  - Num `/` is floor division on both sides.
  - The QM constants 101..207 match.
  - The 5/10/AP_INV_MAX defaults match.
  - MultiDuel init matches: one nested 1vs1 event slot plus 5 fillers.
  - end_positions has 15 entries on both sides.
  - The watch counters match.

**C.3:** 2,598 Ruby sites in 836 Ruby defs with sites. There are 2,012 mapped pairs in total.

| Status | Sites |
|---|---|
| ok | 1,152 |
| ok_split | 578 |
| ok_nobool | 71 |
| ok_split_nobool | 2 |
| PERM | 32 |
| ORDER | 94 |
| ORDER_nobool | 3 |
| missing | 666 |

- **Per def:** 394 same, 95 same after hand-check (they contained PERM/ORDER flags), 347 not order-comparable.
- **PERM and ORDER (129 flags), all hand-checked.** None is a real argument swap. Sites checked include:
  - watch `args[1][0..9]` unpacking; `sc_watch_duel_finish_event(true, args[0])`
  - land_clear `get_treasures(trs[0],trs[2],trs[1])`, which maps to `get_treasures_lit(tt, value, slot)`
  - weekly ranking `ranking[i+100]`; field_status `[[1,0]]*3`
  - FoeRotate third argument 0; change_initiative `[b, a]`
  - raid determine_session (deck_damages before boss_damage)
  - `achievement_check(EVENT_DUEL_05, ...)`; get_rare_card_check bounds; created_days 86400
  - AI cards_move_points `[12-ret, u]`; karmic_ring `rand(2)==1`
  - avatar info_set field order and defaults 10/30
  - The remaining flags come from Rust's on/off/update_buff_event helper abstractions, which reorder constants without changing behaviour.
- **missing (666 sites):** 428 are in chara_card.rb.
  - Most are sites where one side passes a variable or bool expression (`b(pl)`, `side`) where the other has a literal, or where a constant is inlined as a number in a different expression shape.
  - The 100 literal-only missing sites were reviewed. They are packet handlers that pass tuple elements structurally (`sc_get_item(args[0],args[1])` and similar) and zero-filled bonus arrays. None is a swap.
- **Limits:**
  - Single-literal positions are not order-tested; C.1 and C.2 cover those by hand.
  - "missing" means not order-comparable, not "different".

## Findings
No new findings, either client-reachable or otherwise.

## Excluded (already reported or not real)
- **Already reported:**
  - **deck_clean_up nil `chara_cards.kind`:** Rust treats it as 0 and passes; Ruby resets the deck. Operator data only, UNREACHABLE. See r30/B-deck-inventory.md:103 (r16 NULL family).
  - **get_recovery_interval / next_recovery_time NULL `recovery_interval` with `.max(1)`:** see r2/05-items-misc N6 and r43 D-N3.
  - **Boss buff nil `:limit`:** see 11-raid-profound F6.
  - **ai_phase_cond_gen caption with two markers:** Ruby raises SyntaxError at boot, Rust accepts it, and no shipped data has two markers. See 13-ai-feat-base.md:117.
  - **sort_by instability vs Rust's stable sort/min_by_key** (collection feat, draw_low_cards): see SUMMARY.md:74 and r35.
- **Not real:**
  - **quest next_success raise order:** Ruby's log line calls get_treasure_bonus_level before sc_next_success, so the order matches.
- **Unreachable:**
  - **equiped? with nil avatar_id:** cannot be triggered.
  - **land_no >= 63 shift:** unreachable.

## Coverage
- **C.1:** 262 of 262 defs reviewed.
- **C.2:** 279 of 279 pairs reviewed.
- **C.3:** 2,598 sites classified; 129 of 129 PERM/ORDER flags hand-checked; 100 of 100 literal-only missing sites reviewed.
