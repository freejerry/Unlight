# Round 58 A: every finding (r1 to r57) classified LOGIC / EXTREME, and the overfitting inventory

## Rules, sources and how to read the table

**Rules followed.** I did not read tests/, fixtures, tools/compare, tools/legacy, READMEs, commit messages or memory. The only state-changing git call was `git fetch -q origin rust-backend`. FETCH_HEAD = **5bda131**. It is newer than r57's c28dd1d. `git diff c28dd1d 5bda131` touches only scripts.rs, db/achievement.rs, bin/unlight-admin.rs and net.rs; I read that diff, which fixes the r57 S items. All line numbers in part B are at 5bda131.

**Sources.**
- review/SUMMARY.md (r1).
- /mnt/project-files/blind-review/ROUND2..ROUND56-SUMMARY.md, the same files as review/rN/SUMMARY.md.
- review/r57/B-scripts-recheck.md. r57 has no SUMMARY.md.
- Recheck tables used for status: r43/D-recheck.md, r47/D-recheck.md, r48/D-recheck.md, r52/E-recheck.md, r54/A-recheck.md, r55/B-recheck.md, r56/B-recheck.md, plus r2/01-net-auth.md for one residual.

**Granularity.** One row per finding a round summary names, plus r57's S1 to S6. When a summary lumps many lows together (for example r1 "NULL columns", r10 "NULL treated as 0", the r2 log lines), that group is one row. The individual sub-items are in the per-area reports and have the same class as their group.

**Status codes.**
- F: fixed, and a later round confirmed it.
- F*: fixed in code at 5bda131, but no reviewer has run it yet. Applies to r57 S1 to S6.
- F?: a later summary says "mostly fixed" or confirms the area as consistent, but the item was not named again.
- P: partially fixed.
- O: open at the last mention.
- W: withdrawn, or not a difference.
- U: a difference exists but cannot be reached; no fix expected.

**Class codes.**
- **LOGIC**: reachable in normal play, or in normal operator use with valid or shipped data. This covers game rules, rewards, packet content and order, DB results and state machines. It also covers malformed or reordered client input that a normal or modified client can send, when it changes game state.
- **EXT:x**: an extreme condition only. x is one of:
  - **RT**: a Ruby runtime or library quirk: String encoding tags, `gsub`/Sequel literal raising, the SQLite NUL literal, Float/Integer formatting edges, FrozenError, Ruby-version behaviour.
  - **DALLI**: memcached/Dalli limits, Marshal byte layout and sizes, sharing a memcached with Ruby servers.
  - **DATA**: operator-edited or hand-edited data: NULLs in columns the code never writes NULL to, odd typed values, negative or out-of-range master data, bad scenario or feat rows, a schema rename.
  - **TIME**: DST gaps, huge years, odd time strings, Sequel time typecasting.
  - **BIG**: Integers past 64 bits.
  - **EM**: EventMachine timing: turn order, ready list, split frames, FIN/RST timing, backpressure, shutdown order.
  - **FAULT**: DB errors, a locked DB, memcached down, cross-process races within milliseconds.
  - **DEPLOY**: paths, config, environment, test hooks, mixed Ruby/Rust deployment.
  - **CRASH**: emulating a Ruby process crash or abort.
  - **UNR**: unreachable with shipped data and code.
- **COS**: log, stdout or `updated_at` only. Neither game logic nor an extreme.

**Judgement calls.** These follow the user's rule that only normal-play behaviour counts.

1. **Invalid UTF-8 names and strings from a modified client, NUL bytes, U+10FFxx: EXT:RT.**
   - The official Flash client only sends valid UTF-8 without NUL.
   - In every such case Ruby's outcome comes from String encoding tags, Sequel's literal `gsub` or the sqlite3 quoting raising. Examples: registration fails, a deck rename is kept, a weekly ranking save raises.
   - No game rule defines it.
   - A Rust-native policy, such as rejecting non-UTF-8 at decode, is enough.
   - Exception: where a normal client's valid input reaches a Ruby library quirk, I classed it LOGIC. The case is `gsub` backslash escapes in names, B33A-1/r36 R1, because the official client allows `\` in names.
2. **Truncated fields, negative `:char` values, out-of-order commands and renegotiation from a modified client: LOGIC** when they change game state (rewards, duel state, DB rows).
3. **Process-crash emulation: EXT:CRASH.** This covers the 1-byte frame (`00 01 XX`), a zero-length session key, an exception in a trap or ErrorMAX logout, and a SyntaxError in eval. The input is a malformed client frame, but Ruby's "outcome" is an exception escaping `EM.run`, not game logic.
4. **Shutdown logout order: EXT:EM.** Who gets the Game disconnect penalty at SIGTERM is decided by EM's descriptor order.
5. **Cross-server cache staleness in normal play: LOGIC.** Ruby's per-connection `@avatar` keeps stale columns and association arrays while another server (Quest, Raid, Lobby) changes the row. A normal player triggers this by using two servers (r30 to r37). A race of a few milliseconds between two processes writing one row is **EXT:FAULT**.

---

## (A) Classified table of all findings

### Round 1 (c2403c8)

| ID | Description | Status | Class |
|---|---|---|---|
| H1 | Infallible Deed compares `move_point` field, not `Entrant#move_point` (tmp_power) | F (r2) | LOGIC |
| H2 | Acupuncture `get_direction==0` vs raw `direction==0` | F (r2) | LOGIC |
| H3 | Match/Game pushout registers new conn before old logout; old logout deletes new from online list | F (r2) | LOGIC |
| H4 | LOGIN_BONUS_ITEM 149 rows vs 148 | F (r2, run r56) | LOGIC |
| H5 | `deck_clean_up_all` missing `slot_check` | F (r2) | LOGIC |
| H6 | `quest_all_out` each+delete skip bug not reproduced | F (r2) | LOGIC (Ruby bug in normal play) |
| H7 | NULL verifier → predictable SRP secret (CPU/prf_owner accounts) | F (r2) | LOGIC (security) |
| M1 | cards_max writes bypass setter packet | F (r2, r11) | LOGIC |
| M2 | skill-drain overrides ignored (`get_feat_nos`) | F (r2) | LOGIC |
| M3 | Quest same-IP cooldown 24h vs 8h, per-process vs memcached | F (r2) | LOGIC |
| M4 | Raid logout NameError `ERROR_PRF_INV_IS_NONE` skips logout | F (r2) | LOGIC (Ruby bug, normal play) |
| M5 | `MultiDuel#set_turn` counter | F (r2) | LOGIC |
| M6 | Data rank from login-time avatar vs DB re-read | F (r2) | LOGIC |
| M7 | friend list with avatar-less player (id 0) / prf hash join | F (r2, r30) | LOGIC |
| M8 | `other_duel_cnt_check` not ported | F (r2, r27) | LOGIC |
| M9 | achievement new-list memcached never expiring; `event_point_cnt_check` crash | F (r2; R5-1 reopen W r6) | LOGIC |
| M10 | item_no 500-505 not in effect table: `@reward.update` before raise | F? (r2 "most M fixed") | LOGIC (shipped data) |
| M11 | combine reads stale cached binder; duplicate material id re-applied | F? (r2) | LOGIC |
| M12 | GlobalChat help queue index past list → Ruby stops, Rust wraps | F? (r2; R4-1 follow-up F) | LOGIC |
| M13 | negative chara-change index / unknown direction (modified client) | F (r4, r14, r16) | LOGIC |
| M14 | `deck_position = -1` → Ruby `ret[-1]` | F (r2) | LOGIC |
| M15a | command split over two TCP reads | F (A48-1 r52) | EXT:EM |
| M15b | 1-byte command crashes Ruby process | F (emulated) | EXT:CRASH |
| M15c | Rust `accept()` error exits process | F? | EXT:FAULT |
| M16 | `save_changes` only dirty columns; Auth disconnect adds total_time again | F (r2); total_time Float part W (r17) | LOGIC (DB) |
| r1-L1 | NULL columns treated as 0/"" vs Ruby raise (group) | mostly F | EXT:DATA |
| r1-L2 | memcached / Sequel model caches replaced by DB reads (effect only when operator edits data) | F? (r5, r17) | EXT:DATA |
| r1-L3 | UTC vs server-local time (scripts, Harden/Absorp minutes, prf hash) | F (r17, r45) | LOGIC for the production TZ; EXT:DEPLOY for other TZs |
| r1-L4 | one global tick: an exception in one duel skips others' tick | F? | EXT:FAULT |
| r1-L5 | env test hooks in product code (`UNLIGHT_SRP_RAND`, …) | O (still present, 21 vars) | EXT:DEPLOY |
| r1-L6 | stale comment quest.rs | – | COS |

### Round 2 (38c8a2a)

| ID | Description | Status | Class |
|---|---|---|---|
| R2-1 | `reactor_crash` exits without unbinding everyone | F (r4) | EXT:CRASH |
| R2-2 | Lobby friend-cap snapshot (r3 corrected scope) | F (r4) | LOGIC |
| R2-3 | Lobby commands with missing last field run handler with nil (paid item etc.) | F (r4) | LOGIC (modified client) |
| R2-4 | negative chara index vs weapon arrays of own length | F (r4) | LOGIC |
| R2-L1 | Quest CPU deck with all cards missing → Rust clears land (overcorrection) | F? | EXT:DATA |
| R2-L2 | `item_calc_check` extra refresh | F? | LOGIC |
| R2-L3 | AI room player fields 1/1500/0 vs nil | F? | LOGIC |
| R2-L4 | Chat/GlobalChat pushout deletes new id | F (r30) | LOGIC |
| R2-L5 | Match CPU condition `+` panic stops 5 s timer | F? | EXT:DATA |
| R2-L6 | Match negotiation-only logout removes same player on another conn | F (r28) | LOGIC |
| R2-L7 | name compare in internal encoding; invalid UTF-8 names | F (r4, r6) | EXT:RT |
| R2-L8 | RaidChat NUL byte stored | F | EXT:RT |
| R2-L9 | duel/AI tick starts at first duel vs process start | F? | EXT:EM |
| R2-L10 | lottery empty pool missing `rand(0)` | F (r27) | LOGIC (RNG stream) |
| R2-L11 | `cs_get_quest` nil `find_time` missing rand | F? | EXT:DATA |
| R2-L12 | `cpu_deck_id` extra draw on cache miss | F (r4) | LOGIC |
| R2-L13 | log formats / `updated_at` | mostly F | COS |

### Round 3 (38c8a2a)

| ID | Description | Status | Class |
|---|---|---|---|
| R3-1 | friend cap with avatar created in same connection / renegotiation | F (r4) | LOGIC |
| R3-2 | model cache decodes text as UTF-8 (invalid-UTF-8 room name) | F (r4) | EXT:RT |
| R3-L1 | `bp_ranking_reward` `filter{point != 1500}` resets NULL rows | F (r4) | EXT:DATA |
| R3-L2 | memcached format Marshal vs JSON; env var name | F (r54) | EXT:DALLI/DEPLOY |
| R3-L3 | stop_all.sh, 20 s stop wait, default ports without `-p` | O? | EXT:DEPLOY |
| R3-L4 | `delete_all_cpu_data` transaction per deck | F (r4) | EXT:FAULT |
| R3-L5 | Quest/Raid AI stays in update list after abort (log/order only) | O? | EXT:EM |
| R3-L6 | non-duel timers fixed-rate vs after-run | F (r4) | EXT:EM |
| R3-L7 | NULL match_log, avatar deleted mid-duel, combine ids `'12.0'`/`'1e1'`, trap dupes | F?/O? | EXT:DATA |
| R3-L8 | reads bypass the 1 h model cache | F (r5) | EXT:DATA |

### Round 4 (fec02d6)

| ID | Description | Status | Class |
|---|---|---|---|
| R4-1 | GlobalChat short negotiation leaves player in help-loop copy | F (r6) | LOGIC (modified client) |
| R4-L1 | unbind clears whole send queue (`deliver_on_close`) | F (r6) | EXT:EM |
| R4-L2 | cache value >1 MB skipped vs Dalli raise | F (r6) | EXT:DALLI |
| R4-L3 | slot `card_position` NULL write path (modified client) → Ruby raises, flags differ | F (r6) | LOGIC |
| R4-L4 | second avatar → live friend cap | F (r6) | LOGIC |
| R4-L5 | CPU_DECK stale after another process rebuilds | F (r6, r9) | EXT:FAULT |
| R4-L6 | other connections still write after crash | F (r6) | EXT:CRASH |
| R4-L7 | Raid conn waiting for duel end keeps crashed process alive | F? | EXT:CRASH |
| R4-L8 | non-UTF-8 names can register twice | F (r6) | EXT:RT |
| R4-L9 | `AI.init` not ported | F (r6) | LOGIC |
| R4-L10 | empty buy packet → shop 0 vs nil | F? | LOGIC (modified client) |
| R4-L11 | NULL `match_stage` filler rand | O? | EXT:DATA |
| R4-L12 | ` 010` octal in bp_ranking_reward | F (r6) | EXT:DATA |
| R4-L13 | apology data without count | O? | EXT:DATA |
| R4-L14 | logs | – | COS |

### Round 5 (fec02d6)

| ID | Description | Status | Class |
|---|---|---|---|
| R5-1 | achi_check_inv cache never stored → event_point_cnt_check | W (r6) | – |
| R5-2 | bp_ranking_reward `5005.0`/`5e3` weapon id | F (r6) | EXT:DATA |
| R5-3 | EM dispatches up to 10 chunks after close | F (r6) | EXT:EM |
| R5-4 | epoll write-before-close (5 servers) | W/F (r6) | EXT:EM |
| R5-5 | Dalli 2.0.2 rejects keys with spaces/non-ASCII | F? (cache.rs check_key) | EXT:DALLI |
| R5-6 | startup flush_all no retry | O? | EXT:FAULT |
| B1 | relayed strings with U+10FFxx collapse to one byte | F (r6); see r36 note | EXT:RT |
| B2 | Boolean field with non-bool → Rust panic | F (r7) | EXT:DATA |
| B3 | Quest deck check reads live vs 1 h model cache | F? | EXT:DATA |
| B4 | Raid deck count only rows with existing cards | F (r6) | EXT:DATA |
| R5-L1 | achievement check reads DB vs in-memory avatar | F (r6) | LOGIC |
| R5-L2 | scenario interpreter only simple literals | P (r6, r9, r13) | EXT:DATA (no shipped scenarios) |
| R5-L3 | weapon effects table missing 155 shipped weapons → panic | F (r6) | LOGIC (shipped data) |

### Round 6 (1990ea3)

| ID | Description | Status | Class |
|---|---|---|---|
| N1 | CheckSec timer close: flush_all vs EM read then 16 pages | F (r9) | EXT:EM |
| N2 | TERM writes queued packets | F (r9) | EXT:EM |
| N3 | race: CheckSec between close and unbind | F (r9) | EXT:EM |
| N4 | epoll approximations (always writable, check-list order) | superseded by turn model; P | EXT:EM |
| N5 | `cpu_deck_id` raises on stale CPU_DECK too early | F (r9) | EXT:FAULT |
| N6 | negative level `LEVEL_EXP_TABLE[-1]` | F (r9) | EXT:UNR |
| Script N1 | empty nested array in Panel text | F (r9) | EXT:DATA |
| Script N2 | blank FlagSet:/GiveItem: fails whole script; `0o`, `:1a` | F (r9) | EXT:DATA |
| Script N3 | unsupported Ruby constructs in scenarios | O | EXT:DATA |
| N7 | TG_OWN_CARD missing id → 0 vs `level IS NULL` | F (r9) | EXT:DATA |
| D-10 | scenario lossy decode | O? (listed r33) | EXT:RT |
| N8 | logs, test hooks | – | COS / EXT:DEPLOY |

### Round 7 (1990ea3)

| ID | Description | Status | Class |
|---|---|---|---|
| N1 | FrozenError on `AI.name.force_encoding` (Ruby ≥2.7) | W (user chose pre-2.7) | EXT:RT |
| F1 | Game duel timer task dies on panic | F (r9) | EXT:FAULT |
| F2 | Quest/Raid tick traversal continues after panic, loses reward state | F (r9, r16) | EXT:FAULT |
| F3 | panics outside `rescued` (logout, unbind, pushout, TERM) | F (r25) | EXT:CRASH |
| F4 | Game watch-cache write failure: packets lost / desync | F (r9, r13) | EXT:FAULT |
| F5 | Raid listener error still sends phase packets | F (r9) | EXT:DATA (raised by NULL prf data) |
| F6 | Watch undefined handler name → Ruby method_missing WARN, Rust bails (hidden move in fog, normal play) | F (r9) | LOGIC |
| F7 | Auth missing WARN | O? | COS |
| F8 | GlobalChat block check once vs per recipient (DB error only) | F (r9) | EXT:FAULT |
| N2 | NULL avatar name: Ruby raises at pack, Rust sends "" | O (r9) | EXT:DATA |

### Round 8 (1990ea3)

| ID | Description | Status | Class |
|---|---|---|---|
| P1 | recursion depth 600-700 (Rust abort) vs 1,500-2,000 (Ruby) | U | EXT:UNR |
| P2 | `rand(0)` Integer 0 vs Float | F (r43, r47) | EXT:UNR (pow ≥1 in shipped data) |
| P3 | Inf/NaN to Integer: saturate vs FloatDomainError | F (r16) | EXT:UNR |
| P4 | `transform_of_fire` `unimplemented!` (creator as 1st entrant) | U (r51) | EXT:UNR |
| P5 | i64 wrap vs Bignum | F (BigInt work r43-r52) | EXT:BIG |

### Round 9 (c0c9197)

| ID | Description | Status | Class |
|---|---|---|---|
| A-1 | watch-cache write failure: Rust runs whole engine step | F (r13 N13-6) | EXT:FAULT |
| A-2 | timer close vs waiting read: up to 20 chunks / 32 pages | F (turn model) | EXT:EM |
| A-3 | Raid listener error logged twice | ? | COS |
| A-4/B-7 | Game counts `slot_card_get` listener from login; Data lacks 4 achievement listeners | F (r10) | LOGIC |
| B-1 | GiveItem id lookups `false`, `[nil]`, `[]`, Symbol | F?/O | EXT:DATA |
| B-2 | GiveItem `[1,[5]]` writes "[5]" | F? | EXT:DATA |
| B-3 | `*_lit` grant failure on wrong type leaves no stuck event | F? | EXT:DATA |
| B-4/B-5 | scenario literal edges (`\v`, `;`, `__END__`, nested-array level) | O | EXT:DATA |
| C-1 | raise before event (land_clear cost-0 chest; send_prf_info NULL status) | F (r16) | LOGIC (cost-0 deck chest) / EXT:DATA (NULL status) |
| C-2 | negative level -1→0 invite reward | U | EXT:UNR |
| C-3 | exchange with NULL card id | F? | EXT:DATA |
| C-4 | `reset_result`/`reset_bp` nil | F? | EXT:DATA |
| C-5 | treasure data NULL fields | F? | EXT:DATA |
| C-6 | CPU `chara_card_id` "" (`positon` typo path) | O? | EXT:DATA |

### Round 10 (c0c9197)

| ID | Description | Status | Class |
|---|---|---|---|
| R10-H | no CPU avatar → Quest/Game/Raid/Watch exit at boot (fresh install, 2nd start) | F (duel_load uses `avatar_id IS ?`) | LOGIC (normal operator use) |
| R10-L1 | duplicate port only half fixed: `deck_slot_ids` with NULL card_position | F (r13) | EXT:DATA |
| R10-L2 | quest gift sender NULL name ("n" vs "") | F? | EXT:DATA |
| R10-L3 | NULL → 0 (channel fields, CPU room, current_deck, point/level, combine, …) | F (r13, r16) | EXT:DATA |
| R10-L4 | negative/NULL `mod_type`, card 20011 feat missing, memcached fail mid-clear | F (r15) | EXT:DATA/FAULT |
| R10-L5 | log lines | – | COS |

### Round 11 (c0c9197)

| ID | Description | Status | Class |
|---|---|---|---|
| R11-M | scenario literal SyntaxError kills Ruby Lobby process; Rust logs and continues | O (`net::Uncaught` exists but nothing returns it) | EXT:DATA + CRASH |
| R11-L1 | `get_own_vanguard_card_id` NULL current_deck → binder | F (r13) | EXT:DATA |
| R11-L2 | `delete_all_cpu_data` with 0 or ≥2 CPU players skips cache, random pick | F (r57 run identical) | EXT:DATA |
| R11-L3 | GlobalChat logout keeps player (double negotiation) | F (r23) | LOGIC (modified client) |
| R11-L4 | `check_infection_serial` counts chars vs bytes | F? (r13 char/byte sweep) | LOGIC (crafted serial → reward) |
| R11-L5 | non-UTF-8 names: friend list, invite/regist, weekly ranking save | F (r14) | EXT:RT |
| R11-L6 | `set_stat` no-op UPDATE / updated_at | F? | COS |
| R11-L7 | `estimation_rankings` 300 seed rows at boot | F (r57) | LOGIC |
| R11-L8 | NULL quest_flag, rm_item fields, parts_type, estimation fields, MatchLog row deleted | F? | EXT:DATA |
| R11-L9 | `World::rand(-n)` | F (r12, r41) | EXT:DATA |

### Round 12 (c0c9197)

| ID | Description | Status | Class |
|---|---|---|---|
| R12-M | `on_buff` negative chara index panic (modified client) | F (r14) | LOGIC |
| R12-1 | SRP `ruby_hex` strips Unicode whitespace | F (r14) | EXT:RT (only the sender's own malformed handshake) |
| R12-2 | negative deck level raises after exp write | F (r14) | EXT:UNR |
| R12-3 | `send_prf_info` NULL deck status raises in Lobby path | F? | EXT:DATA |
| R12-4 | dialogue negative weight sum | F? | EXT:DATA |
| R12-5 | `use_feat_event` nil feat id | U | EXT:UNR |

### Round 13 (78b3098)

| ID | Description | Status | Class |
|---|---|---|---|
| R13-1 | Skill Drain negative chara index panic | F (r16) | LOGIC |
| R13-2 | `CardInv.position` i64 vs NULL | W (r15 NOT NULL) | – |
| R13-L1 | `deck_cards` COALESCE / `removed_deck_remain_card_update` nil position | W (r15) | – |
| N13-1/2/3 | NULL current_deck / event_flag / story_no / DECK item num | F (r16) | EXT:DATA |
| R13-L2 | several `to_i`/`to_f` implementations disagree | F (r16, r18, r20) | LOGIC (client strings) + EXT:DATA (DB strings) |
| R13-L3 | `Num::to_i` ±Inf/NaN | F (r16) | EXT:UNR |
| N13-4 | GiveItem literals `[]`, `[[]]`, Symbol | O? | EXT:DATA |
| N13-5 | TERM during startup waits for init | P (log residual) | EXT:EM / COS |
| N13-6 | packets up to 0.3 s late after watch-cache failure | F (r16, r18) | EXT:FAULT |
| R13-L4 | `UNLIGHT_QUEST_FOE_DAMAGE` hook | O | EXT:DEPLOY |

### Rounds 14 to 16

| ID | Description | Status | Class |
|---|---|---|---|
| R14 | no new findings | – | – |
| R15-M | negative room stage (`cs_create_room` `:char`) breaks PvP start | F (r16) | LOGIC (modified client) |
| R15-N1 | truncated `cs_update_card_inventory_info` leaves a phantom card in Ruby's cached deck | F (r16) | LOGIC (modified client) |
| R15-N2 | card 20011 feat/passive NULL preloaded | F (r16) | EXT:DATA |
| R15-N3 | scripts reads CPU name as String | F (r16) | EXT:DATA |
| R15-N4 | negative/out-of-range DB values (stage, rarity, slot_type, event tables, boss buff) | F (r16) | EXT:DATA |
| N16-1 | `"0d12".to_i`, `"+0x1A".to_f`; client path `cs_get_notice_selectable_item "<id>,0d1"` | F (r18) | LOGIC (client input) |
| N16-2 | `as u64` vs NUM2ULL RangeError | F (r18) | EXT:DATA |
| N16-3 | Raid flush after engine panic | F (r18) | EXT:FAULT |
| N16-4 | regex `\d` Unicode digits | F (r18) | EXT:DATA |

### Round 17 (fd2d3b3)

| ID | Description | Status | Class |
|---|---|---|---|
| T1 | COMMIT failure without ROLLBACK | F (r19) | EXT:FAULT |
| T2 | sqlx max_lifetime reconnect mid-transaction | F (r19) | EXT:FAULT |
| T3 | UPDATE/DELETE hitting no row: Sequel raises (`require_modification`) | F (r19, 63 sites) | EXT:FAULT (cross-process race) |
| T4 | BEGIN IMMEDIATE at boot | F (r19) | EXT:FAULT |
| T5 | concurrent boot CPU deck rebuild | F (r19) | EXT:FAULT |
| T6 | atomic `quest_clear_num` increment | F (r19) | EXT:FAULT |
| C-N1 | `get_friend_prf` key content (never read) | F (r19) | EXT:UNR |
| C-N2 | duel tables built at boot vs first duel | F (r19) | EXT:DATA |
| Time-F1 | `created_at` in future: day count floor | F (r19) | EXT:DATA |

### Round 18 (52236e9)

| ID | Description | Status | Class |
|---|---|---|---|
| N18-1 | `ruby_hex_float` underscores | F (r20) | EXT:DATA |
| N18-2 | Match ladder timer stops after panic | F (r20) | EXT:FAULT/DATA |
| N18-3 | duel-start raise skips pump | F (r20) | EXT:FAULT |
| E1 | two avatar copies (row/pending_row) desync after mid-handler raise; modified `cs_get_notice_selectable_item` eats gems | F (r20, r23, r28) | LOGIC (modified client) |
| E2 | Quest `cs_quest_next_land` raise mid duel start: Rust retry re-charges AP | F (r20) | EXT:FAULT/DATA |
| E3 | Data marks events registered early (DB error) | F (r20) | EXT:FAULT |
| E4 | Watch records watched duel later; `cs_watch_cancel` reply | F (r20, r23) | LOGIC |
| F1 | deck rename with NUL stored | F (r20) | EXT:RT |
| F2 | session_key nil/"" pack | F (r24, r26) | EXT:UNR |
| F3 | Float >2^63 packed | F (r24) | EXT:UNR |
| S-F1 | shutdown logout order decides Game disconnect penalty | F (r21-r25) | EXT:EM |
| S-F2 | Quest/Raid/Watch pushout uses new conn's player | F (r22) | LOGIC (modified client) |
| S-F3 | same socket, second Login as another player (Game: `@player.current_avatar` for deck/AP/penalty/winner; Match) | Match F (r28); Game O (last listed r32/r41) | LOGIC (modified client) |
| S-F4 | GlobalChat stale/empty list | F (r23) | LOGIC/COS |

### Rounds 19 to 26

| ID | Description | Status | Class |
|---|---|---|---|
| r19-A F1-F6 | writes when Ruby writes nothing (0/negative effect values); refresh of a vanished row; dirty-flag timing | F (r22) | EXT:DATA/FAULT |
| r19-A F7 | log order | F (r24) | COS |
| B19-1/N22-1/N24-1 | boot feat check: which bad feat rows stop which servers | F (r26) | EXT:DATA |
| B19-2 | ROLLBACK failure error reported | F (r22) | EXT:FAULT |
| N20-1 | `@no` nil after a failed first duel/watch (Watch/Quest raise later) | P: Quest `cs_debug_code` residual O (admin-only, r32) | EXT:FAULT (the trigger is a failed duel start) |
| N20-2 | avatar not resynced after errors in tick/opponent/RaidData paths | F (r23, r28) | EXT:FAULT/DATA |
| N21-1 | TERM deadlock when a logged-in client closes during trap | F (r23) | EXT:EM (bug in the shutdown emulation) |
| N21-2 | conn id assigned at task start | F (r23) | EXT:EM |
| N21-3 | SIGINT race: EOF/read takes freed lock before lower ids | O (last listed r32) | EXT:EM |
| N23-1 | Quest/Watch logout swallows `@no` nil error (Ruby crashes) | F (r25) | EXT:CRASH |
| N23-2 | panic in logout during ErrorMAX/trap | F (r25) | EXT:CRASH |
| N23-3 | timers run during teardown | F (r25) | EXT:EM |
| N23-4 | Game `after_error` misses opponent sync | F (r28) | EXT:FAULT/DATA |
| N24-2/N26-1 | `feat_no` NULL: runtime 0 vs nil; `CHARA_FEAT_EVENT_NO[nil]` TypeError | F (r26, r28) | EXT:DATA |
| N24-3 | zero-length crypt sends plaintext | F (r26) | EXT:UNR/CRASH |
| unlight-admin | admin binary does not run the boot feat check | O (5bda131: main.rs:95 only) | EXT:DATA |
| N25-1 | Match A→B relogin drops key A (regression) | F (r28) | LOGIC (modified client) |
| N25-2 | Match entry `player` not updated by other sockets' actions | F (r28, r32) | LOGIC |

### Rounds 27 to 32

| ID | Description | Status | Class |
|---|---|---|---|
| R27C-1 | finder of a boss killed by others: achievement reward written as notice in Ruby | F (r29) | LOGIC |
| R27D-1 | timers not before queued reads | F (r29) | EXT:EM |
| R27D-2 | near-simultaneous timers order | F (r29) | EXT:EM |
| R27A-1 | Lobby event-handler log lines missing | O? (r32) | COS |
| R27A-2 | truncated last field nil vs 0 (buy_part, copy_card, exchange) | F (r30) | LOGIC (modified client) |
| R27A-3 | negative `pow` in prf rarity draw | F (r30) | EXT:DATA |
| R27D-3 | Match CPU_POP timer not ported (log only) | O? | COS |
| R27D-4 | `congestion_rate` div_euclid with negative max | F (r30) | EXT:DATA |
| N28-1 | playerless Match conn joins quickmatch under old key | F (r32) | LOGIC (renegotiation) |
| N28-2 | playerless conn: CsMatchFinish/RoomExit/RoomJoin ignored | F (r32) | LOGIC (modified client) |
| N28-3 | `negotiation_nil` try_lock | F (r32) | EXT:EM |
| N29-1 | timers due mid-turn run before polled reads | F (r32) | EXT:EM |
| N29-2 | shared duel/AI timer gap | F (r32) | EXT:EM |
| B30-1 | `decks_num` refreshes the avatar (Lobby stale-avatar semantics) | F (r32) | LOGIC |
| B30-2 | same non-ASCII deck name still UPDATEs in Ruby (updated_at) | F (r32) | EXT:RT / COS |
| B30-3 | slot snapshot loaded before bad inventory id raise | F (r32) | LOGIC (modified client) |
| N30A-1 | quest duel `is_get_bp` true vs 0 | F (r32) | LOGIC (stored only) |
| C30-1 | friend `players.state` NULL | F (r32) | EXT:DATA |
| C30-2 | `friend?(nil)` matches NULL links | F (r32) | EXT:DATA |
| R31B-1 | Quest re-queries deck status each step vs cached array | F (r34, r37) | LOGIC |
| R31B-2 | RaidData `send_prf_info` re-queries decks, writes CDS_NONE | F (r34) | LOGIC |
| R31A-1 | Data `cs_get_profound` loads fresh avatar vs login avatar (EVENT_PRF 550-552) | F (r34) | LOGIC (shipped 2014 event data) |
| R31B-3 | Raid `cs_update_current_deck_index` deck list timing | F (r34) | LOGIC |
| R31A-2/B-4 | Raid end `set_exp/set_gems` refresh (ms race) | F (r34) | EXT:FAULT |
| C31-1 | xmas part check reads cached parts | F (r34) | LOGIC |
| C31-2 | scenario_inventories cached | F (r34) | EXT:DATA |
| C31-3 | friend link deleted between list and status reload | F (r34) | EXT:FAULT |
| R31-x1 | Match nil `point` saved as 0 | F (r34) | EXT:DATA |
| R31-x2 | more env hooks (`UNLIGHT_WEAPON_*`, `UNLIGHT_COMBINE_SRAND`) | O | EXT:DEPLOY |
| R32 | no new findings | – | – |

### Rounds 33 to 37

| ID | Description | Status | Class |
|---|---|---|---|
| B33A-1 | `gsub("__NAME__", name)` backslash escapes; `\k<>` raises (official client allows `\`) | F (r36, r39) | **LOGIC** (library quirk reachable by a normal client) |
| B33A-2 | EventSerial non-ASCII password never equal in Ruby | F (r36) | EXT:RT (+DATA) |
| B33A-3 | invalid-UTF-8 stored name: ProfoundComment etc. raise | F (r36) | EXT:RT |
| B33A-4 | SRP public key with invalid UTF-8 hashed after conversion | F (r36) | EXT:RT |
| B33B-F2 | `Float#to_s` exponent from 1e16 vs 1e15; Infinity text | F (r36) | EXT:RT/DATA |
| B33B-F3 | combine `rand(-3)` with limit ≤0 | F (r36) | EXT:DATA |
| B33B-F4 | NaN/Inf/≥2^63 floats packed | F (r36) | EXT:UNR |
| B33B-F5 | shop `price*amount` i64 wrap | F (r36) | EXT:BIG/DATA |
| C33-2 | CPU deck object refreshed per duel (operator edits running CPU decks) | F (r36) | EXT:DATA |
| C33-1 | `WEEK_DUEL_ACHIEVEMENT_CHECK_IDS.concat` growth (memory only) | – | – |
| r2/01 F4 res. | reregist change detection: binary vs UTF-8 compare | O (unreachable in practice) | EXT:RT |
| r2/r4 N4 | Player email/salt/verifier stored in converted form (non-UTF-8) | O? | EXT:RT |
| R34-N1 | deck status not refreshed after `next_land` (`cards` refresh) | F (r37) | LOGIC |
| R34-N2 | binder list cached via treasure/achievement code after `set_gems` | F (r37) | LOGIC |
| R34-N3 | QuestClearLog reads fresh avatar decks | F (r37) | LOGIC |
| R34-N4 | allocated treasure reads `player.current_avatar` decks | F (r37, r39) | LOGIC |
| R34-N5 | Sequel caches nil `ScenarioInventory#scenario` | F (r37) | EXT:DATA |
| R34-N6 | log level fatal vs error | F? | COS |
| C35-1 | boolean columns with `'t'`, `2`, `''` | F (r37, r39) | EXT:DATA |
| C35-2 | `cpu_room_datas` NULL card_data_no/rule | F (r37, r39) | EXT:DATA |
| C35-3 | `set_end_type` NULL | F (r37) | EXT:DATA |
| B35-F1 | Rage passive `pow ≤ 0` as LIMIT | F (r37) | EXT:DATA |
| R36-R1 | gsub raise point in battle result / trap handlers (packets before raise) | F (r39) | LOGIC |
| R36-R2 | combine with `rand(0)` limit fails in Rust | F (r43) | EXT:DATA |
| R36-N1 | SRP non-ASCII salt: char vs byte indexing, CompatibilityError | F (r39) | EXT:RT |
| R36-N2 | huge negative price: gems past i64 | F (r39) | EXT:BIG |
| R36-N3 | emptied CPU deck snapshot | F (r39) | EXT:DATA |
| R36-x | `utf8_literal_check` rejects valid U+10FFxx | O | EXT:RT |
| R37-1 | engine loads its own deck list (no visible effect) | – | – |
| R37-2 | Quest `player.current_avatar` before first refresh | F (r39) | LOGIC (practically unreachable) |
| R37-3 | filler cards `filler = 1` vs bool read | F (r39) | EXT:DATA |
| R37-4 | nil rule CPU room order (caller disabled) | F (r39) | EXT:UNR |

### Rounds 38 to 42

| ID | Description | Status | Class |
|---|---|---|---|
| R38-1 | reward-game dice item: `sc_use_item`/achievement before reward packets | F (r42) | LOGIC |
| R38-2 | nil char/int field in duel packets: raise point (truncated client cmds) | F (r42) | LOGIC (modified client) |
| R38-3 | Data `do_login` raise drops earlier achievement packets (bad apology data) | F (r42) | EXT:DATA |
| R40-1 | Match direct writes bypass queue (achievement check, nego, login) | F (r42) | LOGIC (modified client) |
| R40-2 | Game Negotiation/Login replies before queued replies; key change | F (r42) | LOGIC (modified client) |
| C40-1 | post-finish engine packets vs reward-game packets | U | EXT:UNR |
| C41-1 | Game short Negotiation keeps side player → `cs_match_start` starts | F (r43) | LOGIC (modified client) |
| C41-2 | Watch audience after failed renegotiation | F (r43) | LOGIC (modified client) |
| C41-3 | Lobby inventory-flag key session player vs `@avatar.player_id` | F (r43) | LOGIC |
| C41-4 | Quest `cs_get_quest` on renegotiated socket | F (r43) | LOGIC (modified client) |
| B41-F1 | SRP `rand_hex` uses thread_rng, not Kernel stream | F (r43) | EXT:RT (RNG stream only visible with fixed seed) |
| B41-F2 | `World::rand(0)` Integer vs Float | F (r43, r47) | EXT:UNR |
| A41-F1 | `ONE_DAY_SALE_CHECK_AT` server TZ (unread) | – | EXT:DEPLOY |
| A41-F2 | PERCENT_CASH key/value | F (r56) | EXT:DEPLOY/DALLI |
| A41-F3 | CPU_POP timers not ported (no-op) | – | COS |
| A41-F4 | no `-p` → Ruby NameError, Rust default port | O | EXT:DEPLOY |

### Rounds 43 to 47

| ID | Description | Status | Class |
|---|---|---|---|
| R43B-1 | raid ranking cache Marshal >1 MB at ~8,900 members → Ruby fails join/boss/rewards | F (r47) | EXT:DALLI |
| R43A-1 | room_friend_check room_id not rawstr-encoded | F (r47) | EXT:RT |
| R43A-2 | nil string field exception text | – | COS |
| D-N1 | casablanca `rand(0)` Float | F (r47) | EXT:UNR |
| D-N2 | `cs_quest_next_land` uses `@avatar` vs `@player.current_avatar` (renegotiation) | F (r47) | LOGIC (modified client) |
| D-N3 | listener-less avatar runs `use_energy_event` body | F (r47) | LOGIC (new path) |
| D-N4 | reward gems via f64 past 2^53 | F (r47) | EXT:BIG |
| D-N5 | coin cost clamped to i64 | O (unobservable) | EXT:BIG |
| A44-1 | watch command list JSON larger → 1 MB earlier | F (r55; N47-1 W) | EXT:DALLI |
| A44-2 | raid comment cache size growth | F (r47) | EXT:DALLI |
| r44-F1 | `all_equiped_parts_check` writes all 5 columns (cross-server interleave) | F (r47) | EXT:FAULT |
| r44-F2 | `send_avatar` columns, xmas full save (two Quest conns) | F (r47) | EXT:FAULT |
| r44-F3 | part detach clamp write (operator data) | F (r47) | EXT:DATA |
| r44-F4 | vanish/`quest_all_out` column sets | F (r47) | EXT:FAULT |
| R45A-1 | DST spring-gap timestamps read 1 h late in Ruby | F (r48) | EXT:TIME |
| R45A-2 | non-standard time strings | F (r52) | EXT:TIME/DATA |
| R45B-1 | Quest/Raid `cs_debug_code` role read from DB vs negotiation-time `@player` | F (r47) | EXT:DATA (operator edits role mid-session) |
| R46-B1 | Match unbind self-send waits on a stalled peer's writer; freezes process | F (r48) | EXT:EM (backpressure) |
| N47-1 | watch list u32 move point / no `@` links | W (r55) | – |
| N47-2 | DST gap for non-zero seconds | F (r48) | EXT:TIME |
| N47-3 | ranking size calc for altered column types | O? | EXT:DATA |
| N47-4 | Float state truncated in boss buff cache (casablanca pow 0) | U | EXT:UNR |
| N47-5 | odd time strings | F (r52) | EXT:TIME |
| N47-6 | memcached own ~1,048,48x limit | F (r48, r54) | EXT:DALLI |

### Rounds 48 to 53

| ID | Description | Status | Class |
|---|---|---|---|
| A48-1 | split frames under load (EM reads later) | F (r52) | EXT:EM |
| A48-2 | data+RST same read: timer may run first | F (r54, via R51-3) | EXT:EM |
| R48D-1 | raid ranking `all` only Dalli check, not memcached limit | F? (r54 "same reject point") | EXT:DALLI |
| R48D-2 | memcached deletes old value on reject | F? | EXT:DALLI |
| R48D-3..7 | time strings Ruby reads but Rust rejects / vice versa; per-column checks; `SELECT *` checks | F (r52) | EXT:TIME |
| R50-1 | old conn's same-turn command after relogin still runs (Chat/Lobby) | F (r54) | EXT:EM |
| R50-2 | old conn's queued reply dropped in Ruby | F (r54) | EXT:EM |
| R51-3 | Match host close vs B's join in the same turn (match_logs row) | F (r54) | EXT:EM |
| R51-1/2 | R50-1/2 in Lobby | F (r54) | EXT:EM |
| R51B-1 | failed renegotiation mid Quest/Raid duel: Ruby finishes duel and grants rewards | F (r53) | LOGIC (modified client) |
| #81 / R52C-2 / R52E-2 | Match avatar's cached deck list after a Lobby deck delete | F (r54) | LOGIC |
| N51C-1 | unparsable TZ: Ruby UTC vs Rust system zone | F (r52, r54) | EXT:DEPLOY |
| N52-1 | same-turn reads ordered by lock order, not ready list | P (r57: residual "fav lost", 1/60 DB miss) | EXT:EM |
| N52-2 | `pages_turn` drops earlier pages | W (r53) / F (r54) | EXT:EM |
| N52-3 | keep-alive timer close drops earlier pages | F (r54) | EXT:EM |
| N52-4 | callback-caused close not at end of turn | F (r54) | EXT:EM |
| N52-5 | log only | – | COS |
| N52-6 | pushed-out conn with backlog skips same-turn data | F (r54) | EXT:EM |
| R52B-1 | `Time#-` 1 ULP on >9 fraction digits | F (r54) | EXT:TIME |
| R52B-2 | >64-bit integer column storage | F (r54) | EXT:BIG |
| R52B-3 | TEXT in integer columns `to_i` | F (r54) | EXT:DATA |
| R52B-4 | gems read limited to 128 bits | note | EXT:BIG |
| R52C-1 | avatar create: Binder insert failure must roll back the avatar | F (r52) | EXT:FAULT |
| R52C-3 | operator-renamed `avatars` column: Ruby logs in, Rust sends only login_cert | **O** (r54) | EXT:DATA |
| R52C-4 | Ruby and Rust cannot share memcached | F (r54) | EXT:DEPLOY/DALLI |
| R52C-5 | accept backlog 100 while DB locked | F (r54) | EXT:FAULT |
| R52E-1 | orphan deck row with next avatar id | F (r54) | EXT:DATA |
| R52E-3 | SRP rand_hex chrono TZ | F (r54) | EXT:DEPLOY |
| R52E-4 | Watch pack ≥2^64 | U | EXT:UNR |
| R52-dep | crypt.rb_orig, constdata_keys, SV_IP, MySQL, SQLite version, locale file | n/a | EXT:DEPLOY |
| N53-1 | Quest socket lingers ~300 s after failed renegotiation | F (r54) | EXT:EM |
| N53-2 | `blank?` absent with Gemfile gems; Rust import_csv_data copies the crash | O (self-inconsistent) | EXT:DEPLOY |

### Rounds 54 to 57

| ID | Description | Status | Class |
|---|---|---|---|
| N54-1 | conn with >10 chunks re-read in same turn | F (r55) | EXT:EM |
| N54-2 | accepted conn's first data read in accept turn | F (r55) | EXT:EM |
| N54-3 | write-only event vs same-turn reads (Chat F; Match double login loses `sc_channel_exit_success`) | Chat F; Match **P** (r57, 5bda131 changes net.rs budget) | EXT:EM |
| N54-4 | idle conn pushed out while its data waits | F (r55) | EXT:EM |
| r54-B lows | percent_cash key, treasure_list/achi_check_inv bytes, watch_duel UTF-8, prf buff ns, `IC:`, non-Dalli values | F (r55, r56) | EXT:DALLI/DEPLOY |
| N55-1 | Marshal Time ivar order | F (r56) | EXT:DALLI |
| N55-2 | `@` link to `C:`/`IC:` | F (r56) | EXT:DALLI |
| N56-1 | client FIN: same-turn pages lost | F (r57) | EXT:EM |
| N56-2 | PERCENT_CASH symlink resolution (Ruby ≤2.3) | O | EXT:DEPLOY |
| N56-3 | Marshal String-subclass sharing | U | EXT:DALLI |
| S1 | extend_* with an unparsable stored datetime: Ruby raises before writing | F* (5bda131 `extend_rows`, `time_parse_error`) | EXT:TIME/DATA |
| S2 | ranking_event_reward leaves no model-cache entries | F* (5bda131 `model_cache::col`) | EXT:DATA (visible only if master data changes within TTL) |
| S3 | bp_ranking_reward with TG_OWN_CARD reward: Ruby NoMethodError after first card | F* (5bda131 achievement.rs:2472 bail) | **LOGIC** (normal operator use, valid data; reproduces a Ruby crash) |
| S4 | backup_db writes `""` vs `"0"` for INTEGER cells holding `''` | F* (5bda131 scripts.rs:923) | LOGIC (normal operator use) |
| S5 | non-canonical weapon id cached under different key | F* (5bda131 `lookup_str`) | EXT:DATA/DALLI |
| S6 | two Ruby load-time stdout lines | F* (5bda131 unlight-admin.rs:73) | COS |

### Counts

These were counted mechanically from the last column of the table above.

**Totals.**
- **360 rows.** This includes 3 "no new findings" placeholder rows.
- By **first-listed class**:
  - **LOGIC: 93**
  - **EXTREME: 243**
  - **COS: 16**
  - withdrawn or no class: 8

**Category mentions.** A row with a mixed class counts in each category it names, so these overlap.

| Category | Rows |
|---|---|
| DATA | 82 |
| EM | 41 |
| FAULT | 34 |
| RT | 21 |
| UNR | 20 |
| DEPLOY | 15 |
| DALLI | 13 |
| TIME | 7 |
| BIG | 7 |
| CRASH | 7 |

**Open or partial at 5bda131.**

| Class | Open or partial items |
|---|---|
| LOGIC | 2: r18 S-F3 Game part; N20-1 admin residual (borderline) |
| LOGIC, fixed but not yet run | 2: r57 S3, S4 |
| LOGIC, not named since r2 | 7 |
| EXTREME | ≈ 25 (listed at the end of part C) |
| COS | 3 |

**How the EXTREME items were closed.** About 140 of the 243 EXTREME rows were closed by adding Ruby-mimicking code; part B covers that code. The rest are either open or unreachable, or were withdrawn.

---

## (B) Overfitting inventory: Rust code added only to mimic Ruby in extreme conditions

### How to read the table

- Line numbers are at FETCH_HEAD 5bda131.
- "Remove?" asks whether the code can be removed or simplified without changing any LOGIC row of part A.
- Size is approximate, counted in source lines.

### Main inventory

| # | Area / mechanism | Location (5bda131) | Size | What it mimics (finding IDs) | Remove? / interaction |
|---|---|---|---|---|---|
| B1 | **EventMachine turn / ready-list model** | net.rs:598-1345. `REACTOR` guard bookkeeping (`LAST_CB`, `IDLE_AFTER`, `epoll_wait_began`). `EmTurn` (`next_turn`, `open_poll`, `in_poll`, `polled_pending`). `WRITE_ARMED`, `ADDED`, `EOF_AT`, `at_eof` (MSG_PEEK). `arrival()` reads kernel `SO_TIMESTAMPNS` receive stamps via `recvmsg`. `stamp_arrivals`, `READS`, `WaitingRead`, `CLOSING`, `ClosingInTurn`, `next_of_poll`, `read_may_run`, `timer_may_run`, `wait_turn`, `timer_reactor`, `read_turn`, `lock_reactor`. `Timer`/`DUE`/`TIMER_RAN` (751-810). | ≈ 750 | R27D-1/2, N29-1/2, N52-1..6, N54-1..4, R50-1/2, R51-1..3, A48-2, N56-1, N6-N1..N4, A-2 | **Removable.** All are EXT:EM. Keep only a plain global mutex (`REACTOR`) around each callback: R46 showed handler atomicity, and that alone gives every LOGIC race the Ruby result, e.g. last room seat, double boss kill. The kernel receive stamps, MSG_PEEK EOF detection, ready-list reconstruction and the 200 ms watchdog in `em_turn` are pure timing mimicry. Timers can be plain `tokio::time::interval` tasks that take the same mutex. |
| B2 | **Per-connection EM read/write budget and close-in-turn semantics** | net.rs `ConnCtx` fields `pages_turn`, `close_turn`, `write_before_close` (223-480; the write-arming at 300-370, the 16-page loop at 341). `run_conn` 1530-1989: 10 reads per turn, `unconstrained` polls (new in 5bda131), the `close_turn` branches (1641, 1657, 1720, 1808, 1837-1842), the EOF peek path, the writer task `gone` notify. | ≈ 350 of run_conn's 460 | R5-3, R5-4, R4-L1, N52-2/3/6, N53-1, N56-1, N54-3 | **Mostly removable.** **Keep** these, which matter for LOGIC rows: (a) dispatch every command of a received chunk in order, also after a handler closed the connection; N28-2, C41-1, R40-1/2 and R51B-1 use same-chunk sequences; (b) the per-connection ordered send queue (R40-1/2, R38-1 depend on order within one client); (c) non-blocking writer that drops output when the peer is gone (R46-B1 is EXT but a blocking writer would be a real Rust hang). |
| B3 | **Control-message settling** | net.rs:673-750 `IN_FLIGHT`, `SETTLED`, `Lent`, `ControlTx`, `settled()`; `run_control` 1296-1331 | ≈ 120 | Cross-connection calls (pushout, broadcasts, duel updates) complete inside the sender's callback | **Keep.** LOGIC packet order across clients (R40 confirmed Match broadcasts, pushout chains, Game duel updates) depends on it. Simplify only the parts that interact with B1's turn model. |
| B4 | **Shutdown emulation (TERM trap / SIGINT / crash teardown order)** | net.rs:48-137 `Stop`, `install_term_trap`, `spawn_signal_watch`; 138-165 `reactor_stall`; 184-205 `CRASHED`, `STOPPING`, `CRASH_NOTIFY`; 1347-1450 `LIVE`, `EXIT_ORDER`, `exit_logouts`, `exit_order_leave`, `logout_rescued`. db/mod.rs:100-115 `trap_raised`, `trap_raised_wait`. serve() 483-590 accept loop (10 per turn, backlog 100, the trap/teardown sequencing). | ≈ 300 | R18 S-F1, N21-1/2/3, N23-1/2/3, N13-5, R52C-5, N2 (r6) | **Simplify.** A natural graceful shutdown is enough: stop accepting, log every online player out (any order, or id order), flush, exit. The exact `@@online_list` order, "a trap logout that raised aborts the loop", ThreadError and the timer freeze between trap and teardown are EXT:EM/CRASH. N21-1, a deadlock, shows this emulation itself caused a real bug. |
| B5 | **Crash emulation** | net.rs:199 `reactor_crash` and 11 callers. dispatch 1463-1518: nil command number (1-byte frame) → crash; zero-length key → "divided by 0" crash; ErrorMAX logout error → crash. net.rs:1453 `encode_frame` panics "divided by 0". `Uncaught` 1520-1528 (dead: nothing constructs it). Service-level `reactor_crash` in data.rs:486, game.rs:1769, matching.rs:2035, quest.rs:1393, raid.rs:1461, watch.rs:1873 (logout error ⇒ whole process ends). | ≈ 80 + 6 call sites | M15b, R2-1, R4-L6/L7, N23-1/2, N24-3, F3 (r7) | **Remove.** Natural Rust: on a 1-byte/garbage frame drop that frame or close that connection; on a logout error log it and continue. Taking down the whole server because Ruby did is the opposite of the new standard. Note: deliberately crashing on a client-sendable 1-byte frame is also a DoS vector that Rust need not copy. `Uncaught` is dead code; R11-M stays open by design. |
| B6 | **Marshal byte layout (shared memcached with Ruby)** | db/rmarshal.rs (whole file, 1003 lines: dump/load 4.8, Time ivars, encodings, `C:`/`IC:`, links). cache.rs:248-412 `get_r`, `deserialize`, `json_to_r`, `r_to_json`, `ruby_join`, `join_r`, `key_text`, `time_text`; `set_r` 450-485 | ≈ 1,150 | R3-L2, R52C-4, r54-B lows, N55-1/2, N56-3 | **Removable if no mixed Ruby/Rust deployment** (EXT:DEPLOY). A Rust-only cluster can store JSON (the pre-r54 design). Interaction: the cache keys and TTLs themselves are LOGIC (cross-server state: quest cooldown M3, duel penalties, MatchLog ids, achievement lists) and must stay. |
| B7 | **Marshal size accounting / Dalli and memcached limits** | db/marshal.rs (513 lines: `MVal`, `W`, `model_array_size`, `json_size`, `json_size_shared`, `load_rows`); cache.rs:413-449 `guard_max_value`, `item_size_ok`, `set_sized`; cache.rs:212 `check_key` (Dalli key rules); callers profound.rs (raid ranking, ~1535-1548, comment cache ~2007-2098), watch_duel.rs:72-77 | ≈ 600 | R4-L2, R43B-1, A44-1/2, N47-6, R48D-1/2, R5-5, S5 | **Remove.** All EXT:DALLI. Rust can simply store whatever fits; if a value is too large, log and skip, or rely on memcached's own error. Note R43B-1: with ≥8,900 raid members the original breaks joins and boss fights entirely; copying that is pure overfitting. |
| B8 | **Ruby `Time` / `Date._parse` / Sequel time typecasting** | rtime.rs (whole, 1033: wide-year `timew`, `find_time_t`, `guess_local_offset`, `timelocalw`); date_parse.rs (whole, 740: Onigmo-faithful `Date._parse`); time.rs:98-530 (`relaxed_rfc3339`, `apply_offset`, `zone_offset`, `time_parse`, `make_time`, `parse_wide`, `parse`); db/mod.rs:244-385 `DbTime` (INTEGER via `Time.at`, REAL via `DateTime.jd` incl. Julian `jd_to_civil`/`c_jd_to_civil`), `time_literal`, `times_ok` (+47 `DbTime` annotations, 35 `times_ok` calls in 12 files); scripts.rs `time_parse_error` (5bda131) | ≈ 2,300 + ~80 call sites | R45A-1/2, N47-2/5, R48D-3..7, R52B-1, S1, Time-F1 | **Simplify strongly.** Keep: Sequel's canonical `YYYY-MM-DD HH:MM:SS[.ffffff]` UTC read/write, microsecond truncation, local-day/week boundaries and Float second arithmetic (LOGIC, r17/r45 confirmed). Replace the rest with chrono parsing of the canonical format. An unparsable value can be `None` or an error, whichever is natural; no `times_ok` second pass. The production zone (Asia/Tokyo) has no DST, so even the DST-gap code has no LOGIC effect there. |
| B9 | **Integers past 64 bits** | db/mod.rs:417-560 `BigInt` (i128, TEXT/REAL decoding), `big_bind`/`BigVal`, `DbBig` (num_bigint), `bind_big`; achievement.rs `ruby_to_big`; ~170 `BigInt` refs in 13 files (avatar.rs, live_avatar*.rs, achievement.rs, lobby.rs, quest.rs); live_avatar_items.rs:116-146 (i128 coin/price), live_avatar_duel.rs:103-124 `set_gems_i` | ≈ 250 + call sites | P5, B33B-F5, R36-N2, D-N4, D-N5, R52B-2/3/4 | **Removable.** EXT:BIG/DATA: gems, coins and prices never approach 2^63 with shipped data. Use i64 with checked arithmetic (an error is the natural Rust behaviour). Interaction: `ruby_to_inum`/`ruby_to_i` for client-supplied strings (N16-1, LOGIC) must stay, but can return i64. |
| B10 | **Operator-data crash/raise mimicry at boot** | duel_load.rs:35-110 `boot_feat_check` (storage classes, `__FEAT__` regexes, UTF-8 checks), :121-135 related; rule/feat.rs:631 `FEAT_NO_NIL` sentinel and its 6 refs (`list_events_rb` panics) | ≈ 120 | B19-1, N22-1, N24-1/2, N26-1 | **Remove.** EXT:DATA only; no shipped feat row triggers it. If kept for safety, a simple "invalid feat row → refuse boot" is enough, and then unlight-admin does not need it (the open "unlight-admin" row disappears). |
| B11 | **Sequel `require_modification` (NoExistingObject)** | db/mod.rs:146-170 `require_one`, `require_one_sqlx`, `exec_one`; 63 + 7 call sites in 19 files | ≈ 30 + 70 one-line sites | T3, T5, r19 A F1-F6 | **Optional.** EXT:FAULT; r19 showed every site is a no-op in normal play. Cheap and harmless, so keeping it is fine; removing changes nothing in LOGIC. |
| B12 | **Transaction details** | db/mod.rs:116-144 `transaction_begin`/`transaction_end` (rollback on failed COMMIT, ignore ROLLBACK error); regist.rs:219-243 avatar+Binder in one transaction | ≈ 40 | T1, B19-2, R52C-1 | **Keep.** Small, and correct transactional behaviour is natural, not mimicry. Only the "Sequel ignores ROLLBACK error, reports original" detail is Ruby-specific, and it is harmless. |
| B13 | **String encoding mimicry for invalid UTF-8 / NUL** | unlight-protocol/src/rawstr.rs (69 lines: U+10FF00+byte mapping) and its 25 uses. db/mod.rs:336-360 `RawText`; `avatar_name_check`, `avatar_validate`; `utf8_literal_check` (9 refs); `sql_literal_check` (16 refs). unlight-srp lib.rs:93 `hex2array_utf8`, :274 `matcher_salt`. live_avatar_money.rs serial password ASCII rule. Deck rename binary-vs-UTF-8 compare (B30-2). | ≈ 300 + ~60 call sites | R2-L7/8, R3-2, R4-L8, R11-L5, F1 (r18), B30-2, B33A-2/3/4, R36-N1, R43A-1, R12-1, D-10, R36-x | **Simplify.** EXT:RT (judgement 1). Natural Rust: reject or lossy-convert non-UTF-8 client strings at decode, and refuse NUL in names, consistently. Interaction: rawstr is also what lets Rust relay arbitrary bytes. Dropping it and requiring UTF-8 *fixes* the open R36-x (valid U+10FFxx then passes through unchanged). Keep the `gsub` replacement emulation `rule/num.rs:355 ruby_gsub_str`: it is LOGIC (B33A-1/R36-R1). |
| B14 | **Float formatting edges** | rule/num.rs:429 `ruby_float_to_s`; live_avatar_money.rs:34 `ruby_float` | ≈ 60 | B33B-F2 | **Simplify, do not remove.** Basic Ruby `Float#to_s` ("1.0", "5.5") is LOGIC: packet/CSV strings, cash item price list. The 1e15/1e16 switch, Infinity and NaN text are EXT:UNR. |
| B15 | **`rand(0)` Float / Num status values** | rule/mod.rs:361-367 `rand_num`; 5 call sites feats1.rs:1365, 1861, feats3.rs:3769-3771, 4198; status-as-`Num` refactor for casablanca (chara.rs, feats*.rs, passives.rs: r47 "status values become Num") | ≈ 10 + refactor | P2, B41-F2, D-N1, N47-4, R36-R2 (combine.rs `CombineRandom::float`) | **`rand_num` removable** (EXT:UNR, pow ≥1 in shipped data). **Keep `Num` itself**: num.rs's Integer/Float model is LOGIC (x1.5 passives produce Float HP/damage in normal play). Reverting the casablanca status-as-Num change is possible but touches many feats; low value. |
| B16 | **PERCENT_CASH key from the Ruby install path** | db/ranking.rs:283-317 `percent_cash_key`, `DEFAULT_SRC_DIR`, `set_db_path` (`UNLIGHT_RUBY_SRC_DIR`, canonicalize) | ≈ 35 | A41-F2, F1 (r55/r56), N56-2 | **Remove** unless mixed deployment: EXT:DEPLOY. A fixed key works for Rust-only. |
| B17 | **Scenario literal parser (Ruby `eval` subset)** | db/scenario.rs:25-430 `Lit`, `IntBind`, `Parser` (octal, escapes, `0o`/`:1a` SyntaxError cases), `eval` | ≈ 400 | R5-L2, Script N1-N3, B-1..B-5 (r9), N13-4, D-10, R11-M | **Simplify.** No shipped scenarios exist; only the forms real data uses are LOGIC. The SyntaxError edge cases and the `:1a`/`0o` rejections are EXT:DATA. |
| B18 | **Script/admin edge mimicry (r57)** | scripts.rs:35-70 `extend_rows`, `time_parse_error` (Ruby error texts); :352-359 model-cache write for display names; :449-460 `lookup_str` cache key `WeaponCard:5005.0`; unlight-admin.rs:72-74 two `println!`s | ≈ 60 | S1, S2, S5, S6 | S1/S2/S5 are EXT and removable. S6 is cosmetic. **Keep S3 (achievement.rs:2472) and S4 (scripts.rs:923)**: LOGIC (normal operator use). S3 deliberately aborts the reward script like Ruby's NoMethodError, a Ruby bug in normal operator use; whether to keep that bug is a separate user decision. |
| B19 | **Test hooks in product code** | 21 env vars (5bda131): `UNLIGHT_SRP_RAND`, `UNLIGHT_KERNEL_SRAND` (rng.rs:191 `kernel_reseed`, called per command at net.rs:1482), `UNLIGHT_DUEL_SEED`, `UNLIGHT_WATCH_SEED`, `UNLIGHT_COMBINE_SRAND`, `UNLIGHT_WEAPON_*` (3), `UNLIGHT_HALLS_MUTATION_PLAYER`, `UNLIGHT_LOGIN_BONUS_INDEX`, `UNLIGHT_QUEST_FOE_DAMAGE`, `UNLIGHT_CLOCK_FILE`, `UNLIGHT_TIME_SCALE`, `UNLIGHT_QUEST_TICK_MS`, `UNLIGHT_TO_F_CASES`, `UNLIGHT_DUMP_DUEL` | ≈ 100 | r1-L5, R13-L4, R31-x2, r41 note | **Remove or compile-gate** (`#[cfg(feature="test-hooks")]`). Not Ruby mimicry, but EXT:DEPLOY. `UNLIGHT_SRP_RAND` would fix the SRP secret if set in production. |
| B20 | **Other DATA-only mimicry** (spread, small each) | `ruby_index` on DB-sourced indices (stage/rarity/slot_type/event tables/boss buff, r15 N4); `sequel_bool` (db/mod.rs:230) for `'t'`/`2` booleans (C35-1, R37-3); NULL-as-nil handling across ~30 sites (r16 audit: 31 operator-only items); `Num::to_i` Inf panics (37 sites); `ruby_hex_float` underscores; cached nil `scenario` (R34-N5); TEXT-in-integer `to_i` (in `BigInt` decode) | dispersed, ≈ 300 | r16 B list, C35-1, R37-3, N18-1, R52B-3 … | **Optional, case by case.** Each is EXT:DATA. Interaction: `ruby_index` on **client** values (negative `:char` chara index, room stage) is LOGIC (R12-M, R13-1, R15-M) and must stay; the helper is shared, so only the DB-sourced call sites could revert. |

### What must not be removed

These look like Ruby mimicry, but they serve LOGIC rows.

- **Global reactor mutex** around each callback (net.rs:601 `REACTOR`). It gives handler atomicity (r46).
- **IN_FLIGHT settle** of cross-connection controls (B3).
- **Per-connection ordered send queue**, plus the control queue for Match/Game self-replies (R40-1/2, R38-1, R42).
- **Chunk dispatch**: all commands of one chunk run in order, even after close. It also counts invalid command numbers to `COMMAND_ERROR_MAX` and then runs the ErrorMAX logout.
- **`negotiation_nil` handling** for a body under 4 bytes (C41-1, R4-1, N28-x).
- **`decode_nils` / truncated-field-as-nil handling**, unlight-protocol build.rs:188 plus every service's dispatch. R2-3, R27A-2 and R38-2 are LOGIC: a truncated `cs_real_money_item_result_check` still grants items.
- **`ruby_gsub_str`** (B33A-1), `ruby_to_i`/`ruby_to_f` for client strings (N16-1), `ruby_index` for client indices, the `Num` Integer/Float model, the Kernel-compatible RNG stream (`RubyRandom`, verified byte-identical in r41), and per-connection avatar caching with Ruby's refresh points (r30-r37 LOGIC rows).

### Size estimate

**Removable or simplifiable code without touching any LOGIC row, at 5bda131: about 5,500–6,000 lines.**

| Part | Approx. lines |
|---|---|
| net.rs (B1 + B2 + B4 + B5), of 1,989 | ≈ 1,450 |
| rmarshal.rs + marshal.rs + cache glue (B6 + B7) | ≈ 1,750 |
| rtime.rs + date_parse.rs + time.rs parse + DbTime/times_ok (B8) | ≈ 2,300 |
| BigInt (B9) | ≈ 250 |
| feat boot check (B10) | ≈ 120 |
| scenario edges (B17) | ≈ 200 |
| encoding mimicry (B13) | ≈ 300 |
| hooks (B19) | ≈ 100 |

Plus roughly 250 one-line call sites: `DbTime`, `times_ok`, `BigInt`, `require_one`, `*_literal_check`, `reactor_crash`.

**Highest-value removals.** Ranked by risk saved, they are B1/B2/B5 (net.rs), B8 (time) and B6/B7 (Marshal). These are the most intricate parts. They also produced their own regressions: N21-1 deadlock, N54-3/N54-4 regressions, N52-1's Rust-only 1/60 DB miss.

---

## (C) Open LOGIC items

None of the open items is high or medium severity under the new standard.

### Open LOGIC items

1. **r18 S-F3 (Game part)**, modified client.
   - Trigger: on one socket, Login as A, then Login as B, then start matching, play and logout.
   - Ruby reads `@player.current_avatar` (B) for deck, name, AP, AP penalty and winner name. Rust uses A's.
   - The Match part was fixed in r28. The Quest variant C41-4 and D-N2 were fixed in r43 and r47.
   - Last listed as open in r32; r41 C says "unchanged". No later recheck.
2. **N20-1 residual**, admin only.
   - Quest `cs_debug_code` with `@no` nil. Ruby raises; Rust operates on entrants 0/1.
   - The trigger needs a failed first duel start, so this is arguably EXT:FAULT. It is listed here only because the command path itself is normal admin use.
   - Last listed open in r32.

### Fixed in 5bda131 but not yet run by a reviewer

These are LOGIC.

- **r57 S3**: bp_ranking_reward with a TG_OWN_CARD reward aborts after the first card, like Ruby.
  - Location: achievement.rs:2472-2475, guarded by `no_event`.
  - User decision: keep reproducing this Ruby crash in an operator script, or not?
- **r57 S4**: backup_db writes `"0"` for INTEGER cells holding `''`. Location: scripts.rs:923-926.

### Status never re-confirmed by name after r2

Summaries said "mostly fixed" or confirmed the area, but these items were not named again. They need a quick recheck, not a known open difference.

| Item | Description |
|---|---|
| M10 | effect-less items 500-505: `@reward.update` before raise |
| M11 | combine with stale binder; duplicate material id |
| M12 | GlobalChat help queue index past list |
| R2-L2 | `item_calc_check` refresh |
| R2-L3 | AI room player fields |
| R4-L10 | empty buy packet → shop nil |
| R11-L4 | `check_infection_serial` byte vs char length |

### Open items that are not LOGIC

For completeness. Under the new standard these need no further work, and several of their emulations can be removed (part B).

- **EM timing:** N52-1 remainder, N54-3 Match, N21-3, N6-N4.
- **Operator data:** R52C-3 renamed column, R11-M scenario SyntaxError crash, Script N3 / B-4,B-5 / N13-4 scenario literals, N2 (r7) NULL avatar name, N47-3, unlight-admin feat check.
- **Encoding:** R36-x U+10FFxx in `utf8_literal_check`, D-10, r2/01 F4 residual, r2/r4 N4.
- **Deployment:** test hooks, N56-2, A41-F4, N53-2, R3-L3.
- **Unobservable:** D-N5.
- **Cosmetic:** R27A-1, R27D-3, F7 (r7).
