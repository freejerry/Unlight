# Round 50 A: residual gaps from all rounds (rust-backend 6b8ee76)

Code read: `git fetch origin rust-backend` → FETCH_HEAD **6b8ee76f38b153edd518f43679d7e3af8ae9042e** (extracted with `git archive` into `scratchpad/r50src` and `scratchpad/r50build`; the repo was not touched). Ruby: `app/server/src` (2.7.8). Blindness rules of BRIEF.md followed (no tests/, fixtures, tools/compare|legacy, READMEs, *.md under server-rs, commit messages, memory; Rust parity comments ignored).

Method:
- Every `*.md` under `review/` and `review/r*/` was scanned for a "gaps / residual / not checked" section (`r50/gaps_raw.txt`, 84 sections in 62 reports). Round-1 area reports (01-18) and SUMMARY/ROUND files have no such section (they end with coverage stats); their "notes" were not mined. r2-r9 and r13-r16, r19-r26, r28-r29, r32, r34, r36-r37, r39, r42 recheck reports only list finding statuses; their findings are not gaps and are not repeated here.
- Items were deduplicated by subject. "Covered" cites the later report that closed the question; "open" items are ranked, and the top ones were investigated against 6b8ee76, with real Ruby where possible.
- Real runs: unmodified Ruby ChatServer (r49a copy at `scratchpad/r50h/rb`, memcached 11294, port 22051) and the Rust `--service chat` built at 6b8ee76 (`cargo build --release --offline`, `scratchpad/r8target/release/unlight-server`, own memcached on 22099, port 22052), both on a SQLite DB created by Ruby's own `create_table` (r49a `schema_from_ruby.db`) plus one player/avatar row. The only deployment-file change versus r49a: `net/crypt.rb` (`crypt.rb_orig`) returns `des_a.pack('C*')` instead of the Array, because `send_data` does `d << @crypt.encrypt(data)` (the real crypt.rb is not in the repo; r43A made the same String assumption). Without it Ruby cannot send any encrypted frame. Scripts: `scratchpad/r50h/{cli.py,t1.py,exp.py,lat.py}`. A SQLite tie-order test: `scratchpad/r50t/ord.rb`.

## (A) Deduplicated gap list with status

Status: **COV** = since covered (report cited); **FIXED** = the code now handles it; **OPEN** = still not checked; **OPEN-env** = depends on deployment/environment, not on code; **OPEN-unr** = open but argued unreachable; **R50** = investigated in this round (section B).

### A1. Engine / feats

| # | Gap | Source(s) | Status |
|---|---|---|---|
| 1 | transform_of_fire ghost card hooks in RULE_1VS1 | r3 feat-events R2, r12 B | OPEN-unr (only deck 10061, quests are 3vs3) |
| 2 | Ruby `sort`/`sort_by` tie stability (glibc qsort_r) | r11 C#4, r12 A/B/C, r3 R4, r30 B, r33 C, r35 A#1/B, r35 C | COV-env: r35 A tested stable to 100k on glibc 2.39; r35 B notes glibc ≥2.37 introsort risk. Environmental |
| 3 | `World::rand` with negative / zero n | r11 C#2 | COV r12 C (all callers enumerated); r41 B#3 deck.rs curse loop unreachable |
| 4 | nil-ivar crash paths in feats (antiseptic, curse_care, locked_value, Feat.pow(nil)) | r12 A | OPEN-unr (phase order) |
| 5 | `shape()` / `CHARA_FEAT_EVENT_NO` / dispatcher shadowing not re-diffed | r12 A/B, r3 feat-shapes | COV r3 feat-events (2843 rules, 1781 names) and SUMMARY (dumpers byte-identical) |
| 6 | helper internals (attribute_damage, special_deal, …) | r12 A/B | COV round-1 14-17 |
| 7 | generic event engine (`World::ev`, hook sort, Remove goals) | r3 feat-shapes | COV r12 C |
| 8 | check_feat internals | r3 feat-shapes | COV round-1 13 |
| 9 | `exit_game` synchronous in Ruby vs in pump | r3 duel-lifecycle | COV r40 A C1 (unreachable) |
| 10 | Integer `/` `%` sign audit in feats (60 sites spot-checked) | r33 B | **R50**: all plain-i64 sites re-listed; no new difference (B.3) |
| 11 | Float `%` via floor vs fmod | r33 B | OPEN-unr (duel floats are multiples of 0.5; formula equal there) |
| 12 | feat body truthiness / array mutations not swept line by line | r35 C, r33 C, r7 send-fields, r38 A | OPEN (engine bodies; feat rounds 14-17 compared them) |
| 13 | 190 of ~230 Ruby-message panics not individually verified | r8 D | OPEN |
| 14 | stack depth / mutual damaged_event recursion | r8 D, r7 | OPEN (structural argument only) |
| 15 | per-feat nil into packet fields; engine stall after listener exception | r7 send-fields, r38 A | OPEN (r38 F1 partly) |
| 16 | droped_event hooks not enumerated | r38 A | OPEN |
| 17 | Feats.csv conditions vs Rust parser | r8 D | COV SUMMARY (1,728 rows, 0 diff) |
| 18 | regex constant semantics (`Feat::COND_*`) | r41 A | COV SUMMARY (same as 17) |

### A2. Network, timers, shutdown

| # | Gap | Source(s) | Status |
|---|---|---|---|
| 19 | Whether EM reads a socket whose close was scheduled by another connection's callback (pushout) in the same turn | r41 C | **R50: CONFIRMED by running both → finding R50-1** |
| 20 | EM discard-on-close / write-on-close not checked against EM sources | r40 B#3 | **R50**: EM 1.2.7 `ed.cpp:797-900` read; measured (R50-1, R50-2) |
| 21 | Raid AiTick timing vs EM | r11 B | COV r29 (EM RunOnce/_RunTimers) |
| 22 | TCP segmentation | r18 B, r43 A | COV r49 (measured, A48-1) |
| 23 | No server ever run | r17 A, r40 B, r45 A, r48 A | COV partly r49 (Chat) and this round (Chat login/pushout) |
| 24 | EOF-unbind vs same-turn timers (A48-2) end-to-end | r48 A, r49 | OPEN (needs Game/Raid login; Chat has no timer) |
| 25 | Linux zero-window persist behaviour | r48 A | OPEN-env |
| 26 | keep-alive raise in Ruby skips the rest of the minute list | r27 D R2 | OPEN (consequence note of a known r24 item; not re-run) |
| 27 | Timers spawned before `serve` vs inside `EM.run` | r27 D R4 | OPEN (ms offset only) |
| 28 | Match TERM with channel DSS_DOWN (log/order only) | r18 C | OPEN (log only) |
| 29 | Raid teardown `set_losstime` last writer | r18 C | OPEN (µs) |
| 30 | TERM in the middle of `get_real_money_item` transaction | r17 B | OPEN |
| 31 | CPU player creation race at simultaneous start | r17 B | OPEN (boot only) |
| 32 | net/crypt.rb not in repo; XOR result type | r18 B, r43 A | OPEN-env (this round needed the String variant to run Ruby at all) |
| 33 | zlib byte identity | r18 B | OPEN-env (r5 compared bytes) |
| 34 | per-handler `last_nil` whitelists | r18 B, r43 A | COV r41 C (258 commands × 9 states) |
| 35 | Match room-name relay | r18 B | COV r6 (B1 fixed), r43 A (all 64 client String fields) |
| 36 | Watch replay `RealDuel` panics / lines 1-940 | r7, r11 B, r12 D | COV r8 (watch.rs in census); char indexing: **R50** (B.4, no difference) |
| 37 | Quest world installed before a failed start: `duel_update_rescued` no-op on unstarted World | r20 | OPEN |
| 38 | Quest/Raid after failed renegotiation during a duel | r41 C | OPEN (not counted there; stall without writes) |
| 39 | Game pump side order / cross-client order | r40 A | OPEN (not observable by one client) |
| 40 | Ruby non-StandardError / SystemStackError | r7 | COV r8 |

### A3. DB, cache, data

| # | Gap | Source(s) | Status |
|---|---|---|---|
| 41 | Live memcached / Dalli behaviour | r17 C, r3 scripts, r5 gem | COV r48 D (Dalli against real memcached, R48D-2) |
| 42 | watch_duel_command size vs 1 MB | r17 C, r43 B, r44 A | COV r44 A, r47 N47-1 |
| 43 | `UNLIGHT_MEMCACHE=sqlite` mode (TTL >30 d, tx rollback, BUSY) | r17 B/C, r43 B | OPEN (non-default; no Ruby counterpart) |
| 44 | MySQL backend (`provides_accurate_rows_matched?`, string→id) | r17 B, r3 friends, r44 B C3, r35 B | OPEN-env (deployment is SQLite) |
| 45 | Env-gated test hooks (`UNLIGHT_*`) | r17 C, r31 B, r41 B, r43 D, r44 A | COV r41 B (list; known in SUMMARY) |
| 46 | Association-cache staleness per call site | r17 C, r30 A, r5 C, r12 D | COV r31, r34, r37 |
| 47 | Quest deck status write on deck deleted by Lobby | r17 B | COV r31 B / r37 |
| 48 | `get_allocation_id` cost with `deck_index != current_deck` | r31 B | COV r43 D N2 (related) ; residual LIKELY low remains as r31 B wrote |
| 49 | mem_row/pending_row vs Ruby in-memory avatar; ~40 `ach_live()` sites without sync | r6 C, r11 A, r27 C, r31 C | OPEN (r31 C: only `gems` can change; "plausibly benign") |
| 50 | every `no_event` caller discards events | r11 A | **R50**: engine gates at `achievement.rs:2659` (`if self.no_event …` before an event is produced); nothing to discard. Closed |
| 51 | Lobby `create_avatar` → `AvatarState::info_set` writes not reflected in `LiveAvatar.row` | r20 | **R50** (B.2): writes only on expired parts, recovery gap, or param change; a fresh avatar has defaults equal to the computed values → unreachable |
| 52 | Sequel residual `changed_columns` after validation failure (non-avatar models) | r18 A | OPEN |
| 53 | Data `send_achievement_events` batching dropped on raise | r18 A | OPEN (DB error needed) |
| 54 | Match `leave` after do_logout error | r18 A | OPEN (DB error needed) |
| 55 | Match `bp.unwrap_or(0)` where Ruby stores nil point | r31 B | FIXED: `matching.rs:249` `bp: Option<i64>`, :1051 reads `Option` |
| 56 | `Channel.all_order` `ORDER BY order` vs `ORDER BY order, id` | r30 C | **R50** (B.5): SQLite 3.45.1, 200 random tables, ties come back in id order; 0 mismatches. Closed |
| 57 | Association order / composite index / SQLite version / same-SQL ties | r35 A/B | OPEN-env |
| 58 | SQLite natural order vs `ORDER BY id` for unordered `.all` | r27 A | COV r35 B |
| 59 | Dalli TTL float / >30 days for `set_boss_buff` | r27 B, r17 C | **R50**: shipped ttl ∈ {0.5,3,6,12,24,48} h → 1800…172800 s, integral, < 30 d; Rust `ttl_secs() as i64` same. Closed |
| 60 | Wrong storage class in typed columns | r5 C | COV r47 N47-3, r48 D R48D-3 |
| 61 | Rust `cache::get` callers' `?` propagation | r5 gem | OPEN |
| 62 | many_to_one loads that bypass the model cache | r3 scripts | OPEN (partly r43 B) |
| 63 | NUL / affinity rules of SQLite taken from docs | r5 gem | OPEN |
| 64 | import_csv_data / backup_db / Daemons stop timeout / admin `require 'unlight'` side effects / singularize regex `$` | r11 B, r17 A, r45 A/B, r3 scripts, r18 D | OPEN (operator tools) |
| 65 | Schema defaults of new rows (DDL under fixtures) | r30 D | OPEN (blind rule; only r16 defaults.txt) |
| 66 | `global_chat_help_list` / `channel_list_info` size | r44 A | OPEN (operator data) |
| 67 | Two processes of the same server kind | r44 B C2 | OPEN-env |
| 68 | locale_constants.rb = `_sb` assumption | r27 A, r41 A, SUMMARY | OPEN-env |
| 69 | `script/constdata_keys.rb` absent | r43 A | OPEN-env |
| 70 | implicit transaction of `save`/`destroy` around hooks | r46 A | OPEN (needs broken schema) |

### A4. Services and flows

| # | Gap | Source(s) | Status |
|---|---|---|---|
| 71 | `cs_event_serial_code` / `cs_infection_collabo_serial_code` internals | r27 A | **R50** (B.6): `EventSerial::check`, `display_name`, error counters, the collabo `s` NameError after the success packet: all equal; one NULL-only edge (`extra_id` NULL) not counted |
| 72 | `FriendLink::is_blocked` / `get_black_list` callers (raid help, profound hash) | r3 friends | **R50** (B.7): both callers equal, including Ruby's self-match quirk (owner with any block link cannot take own hash). Closed |
| 73 | login-bonus draw, give_item_lobby_chara, profound internals after get_profound | r27 A | COV r41 B (login bonus RNG), r30 D; profound internals OPEN |
| 74 | Watch `cs_watch_start`, Game `cs_match_start` | r38 B C4 | COV r41 C (gates), r40 A (order), r4 C C-6 |
| 75 | Event order inside model methods (`set_exp`, `get_treasures`, `achievement_check` via ev_chain) | r40 A/B | COV r9 (ev_chain), round-1 areas; OPEN for a full re-derivation |
| 76 | Invalid-UTF-8 avatar name, binary window after `sc_avatar_info` (uniqueness, ranking save) | r33 A | OPEN (client can only reach this with invalid UTF-8 in `cs_create_avatar`) |
| 77 | operator gsub replacement escapes in captions; BLOB-stored text | r33 A | OPEN (operator data) |
| 78 | ruby_to_f exponent saturation | r33 B | OPEN (operator data) |
| 79 | `friend?(nil)`, quest inventory gone mid-duel, set_sale_limit without listener, NULL column edges | r10 A/B | OPEN-unr / COV r15-r16 null audit |
| 80 | FriendLink `status` race | r3 friends, r30 C | known (05-F14) |
| 81 | `achievement chara_card_deck_check` by a non-Lobby avatar | r31 B | OPEN (LIKELY low, as written there) |
| 82 | Game `use_item` error frame order | r38 B C3 | OPEN-unr |
| 83 | Match `do_login` without channel row | r38 B C2 | OPEN (misconfiguration) |
| 84 | Data login steps, Raid `update_current_deck_index` LiveAvatar fidelity | r30 B | COV r31 / r34 |
| 85 | Achievement internals on the new-player flow | r30 D | COV r27 C |
| 86 | SRP / XOR not re-executed | r30 D, r33 B | COV r24, r36, r39 |
| 87 | DST / non-hour transitions / time gates | r17 A, r41 A, r45 A/B | COV r45, r47, r48 (FIXED N47-2) |
| 88 | non-UTC `/etc/localtime` with empty TZ | r45 A | OPEN-env |
| 89 | Watch pack_int > i64 | r43 A | OPEN-unr |
| 90 | literal sweep residue (262 defs, order, class-level literals) | r43 C | OPEN (partly r41/r16) |

Counts: 90 deduplicated items (from ~210 bullet entries in 84 gap sections). Since covered by a later round, fixed, or a known finding: 31. Investigated this round (R50): 10, of which 8 closed with no difference and 2 (#19, #20) produced findings R50-1 and R50-2. Still open: 33 code items, 10 environment/deployment items, 6 argued unreachable.

## (B) Findings

### R50-1 (low; CONFIRMED by running both servers; timing-dependent): commands that a pushed-out connection sent just after the new login, in the same EventMachine turn, still run in Ruby; Rust almost always drops them

**Ruby/EM.**
- EM 1.2.7 `ConnectionDescriptor::Read` (ext/ed.cpp:797-900) has no `IsCloseScheduled` check: the comment at :799-803 says data on a socket "already scheduled for closing" is still read and dispatched. `_RunEpollOnce` (em.cpp ~649-662) walks the turn's whole event array.
- The login of the new connection Y calls `pushout` (ulserver.rb:186-190). Chat `pushout` (chat_controller.rb:88-91) → the old X's `logout` (ulserver.rb:204-212): `delete_connection`, `@player = nil`, `close_connection`. Lobby `pushout` (lobby_controller.rb:872-875) only `close_connection` + `player = nil`, so X keeps `@avatar`.
- If X's readable event comes after Y's in the same turn, X's `receive_data` runs its commands with `@player` nil and the rest of its state kept. Chat `cs_message` (chat_controller.rb:9-14) needs only `@avatar_name` and broadcasts to `online_list`, which by then contains Y.

**Rust** (net.rs:1095-1220 at 6b8ee76): X's read path waits for the reactor (`lock_reactor`, :1136), during which the PushOut `Control` closes it; the read is then not dispatched in most interleavings (it is dispatched only when X's chunk was already taken and waiting).

**Measured** (scratchpad/r50h/exp.py; X logged in as player 1, Y negotiated as player 1; a third pre-login connection Z sends a block of keep-alive frames to keep the reactor busy; then Y sends `login`, and after `gap` X sends `cs_message("helloN")`; we count whether Y receives `sc_send_message("Alice:helloN")`):

| server | load (Z frames) | gap | Y got X's message |
|---|---|---|---|
| Ruby | none | 50 ms | 0/3 |
| Rust | none | 50 ms | 0/3 |
| Ruby | 4,000 | 0 / 1 / 5 / 20 ms | 10/10 each |
| Ruby | 1,000 | 1 / 5 ms | 20/20 each |
| Rust | 4,000 | 1 ms | 0/10 |
| Rust | 20,000 | 0 / 1 ms | 1/10, 0/10 |
| Rust | 100,000 | 0 / 1 ms | 7/10, 0/10 |
| Rust | 200,000 | 1 / 5 ms | 5/20, 0/20 |

Load note: probe latency (a keep-alive on another connection 3 ms after the load block) was 8-12 ms for Ruby/1,000 frames and 35-48 ms for Ruby/4,000, but only 0.1-1.8 ms for Rust even at 200,000 frames, because Rust releases the reactor after each 10-read slice and runs on several threads. So the two servers cannot be loaded to the same turn length. The difference is therefore one of window size: Ruby runs the old connection's command whenever it lands in the same reactor turn as the new login (deterministically, 50/50 trials at 0-20 ms gaps under load), while Rust runs it only when the old connection's chunk had already been read before the PushOut was handled (best case 7/10 at gap 0 with 100,000 frames; 5/20 or less at 1 ms).

**Consequences.**
- Chat: the message a player typed on the old client in the instant they logged in elsewhere reaches the new session (and every other online player) in Ruby; in Rust it is lost.
- Lobby (inferred from the same net layer plus the r41 C gate table: Lobby avatar commands gate on `@avatar`, which `pushout` keeps): an old client's in-flight `cs_buy_*`, item use, deck edit, etc. arriving in that turn is executed against the DB in Ruby (its reply is discarded), and not executed in Rust. Quest/Raid/Game/Match/Data/Watch pushouts call `logout`/`do_logout` first; what their state machines then do with a same-turn command follows the r41 C "S7" rows, which assumed nothing runs.
- Trigger: double login while the old client still sends; the window is one EM turn, which grows with server load (tens of ms on a loaded Ruby server).
- Relation to known items: r6 A §0.3(c) described this EM behaviour from source and N4(b) listed it as an unmeasurable approximation; r41 C left it open and classified S7 as "same". This round shows it is deterministic in practice (epoll's ready list is FIFO: 10/10 and 20/20 for Ruby) and that Rust mostly differs. Confidence: high for Chat (measured), medium for the Lobby consequence (not run).

### R50-2 (low; CONFIRMED by running both): a reply that the old connection queued earlier in the same turn is discarded by Ruby's pushout and delivered by Rust

- Same setup, reversed order (X's `cs_message` first, then Y's `login`, 1 ms apart, under load).
- Ruby: X's own `sc_send_message` (it is in `online_list` when its message runs) is queued, EPOLLOUT is only armed for the next turn, and Y's pushout in the same turn closes X with `close_connection` (not after writing), so `_CleanupSockets` drops the queue. X receives nothing: **0/10** (4,000 frames) and **0/20** (1,000 frames), 1 ms gap.
- Rust: `ctx.flush()` after X's dispatch (net.rs:1184-1187) writes at once; X receives its echo: **20/20** (200,000 frames, 1 ms).
- Without load both deliver (X 3/3 in Ruby and Rust at 50 ms gap, message before login).
- Effect: the pushed-out client sees one more frame in Rust. Cosmetic for Chat; for Lobby it means the reply of a command that did run (e.g. a purchase result) reaches the old client in Rust but not in Ruby.
- r6 A §0.3(c) states the Ruby side ("If X's event … came earlier, X is just deleted at cleanup. Its pages are dropped"); the Rust side was not measured before. Confidence: high (measured).

### B.2 (no finding) Lobby `create_avatar` and `AvatarState::info_set` (gap #51)
`AvatarState::info_set` (db/avatar.rs:1047-1140) writes `avatars` only in `expire_parts`, `all_equiped_parts_check` (:832-889, only when a computed value differs) and `next_recovery_time` (:894-912, only if `last_recovery_at > now`). `regist` (db/regist.rs:221-229) inserts `recovery_interval = 1800` and the schema defaults `quest_inventory_max = QUEST_MAX`, `exp/gem/quest_find_pow = 100` (avatar.rb:45-60), which are exactly what `all_equiped_parts_check` computes without power parts, and `rookie_present` gives no equipped power part. So `LiveAvatar.row` cannot go stale here. Quest `status` updates go to `avatar_quest_inventories`, which a fresh avatar has none of in PENDING-and-due state.

### B.3 (no finding) Integer division/modulo in rule/*.rs (gap #10)
All arithmetic on `Num` goes through `num.rs:170-197` (`floor_div`, Ruby-signed `%`, panic "divided by 0"). The remaining plain-i64 `/` `%` sites (feats.rs:126; feats1.rs:1889/1950; feats2.rs:221/253/686/782/1108/1310/1467/1477/1806/1939; feats3.rs:48/549/1087/1229/1333/1643/1737/2501/2702/2707/3042/3202/4120/4267; passives.rs:118/553/588/652/668/728/736/745/891/970/1056/1135/1222; duel.rs:416) have non-negative operands (hp, rarity>5, `b>h`, pow, lengths, turn) or a divisor that is a feat pow (≥1 in shipped data; 0 panics like Ruby's ZeroDivisionError).

### B.4 (no finding) Watch replay string indexing (gaps #36, r33 A)
`ix`/`length` (watch.rs:94-127) index by chars. Every caller (watch.rs:501-702, 1036-1350) applies them to arrays of known shape built by duel_ctrl's `rec`; no handler indexes a String argument, so the char-vs-byte question has no reachable input.

### B.5 (no finding) `Channel.all_order` ties (gap #56)
Ruby `self.order(:order)` over the whole table, filtered by `server_type` in Ruby (channel.rb:82-84, 163-164); Rust `WHERE server_type IS ? ORDER BY \`order\`, id` (db/social.rs:303-306). With the system SQLite 3.45.1 through the sqlite3 gem, 200 random tables (2-60 rows, `order` 0-3, random server_type) gave identical id lists (`r50t/ord.rb`); with an index on `order` the plan is a covering index scan, also rowid order within ties.

### B.6 (no finding) Serial codes (gap #71)
lobby.rs:160-189 and 1141-1160 against lobby_controller.rb:389-413 and 510-538; db/live_avatar_money.rs:208-263 against event_serial.rb `check`/`name`: lookup, `state == STATE_OK`, `pass == pass || pass == "pass"` (Rust adds the ASCII-only rule of Ruby's cross-encoding `==`), save then grant, `"#{name}"` with nil → "", chara-card name format, `extra_id > 0` set-item suffix, error counter TTLs 120/1800, and the collabo success path that raises `NameError` for the undefined `s` after the success packet (Rust bails at the same point). Only difference seen: `extra_id` NULL (Ruby `nil > 0` raises after the grant; Rust `n(e)` = 0 sends success). Schema default 0, so not counted.

### B.7 (no finding) `FriendLink::is_blocked` callers (gap #72)
global_chat.rs:418-433 and live_avatar_profound.rs:243-275 against global_chat_controller.rb:111-121 and avatar.rb:1982-2001 / friend_link.rb:266-276: same query shape (either side = owner, TYPE_BLOCK, server_type), same "other on either side" test, so Ruby's quirk that `is_blocked(p, p)` is true when p has any block link (an owner with any block cannot take its own profound by hash) is reproduced; the self-skip in the help broadcast and `cnt += 1` placement are equal.

## (C) Remaining gaps

Highest-value still-open items, in order:
1. R50-1 for Lobby, Quest, Raid, Game, Match, Data and Watch: only Chat was run. A Lobby run needs a Lobby server (avatar/deck rows) and would show whether a same-turn `cs_buy_*` from the pushed-out client changes the DB in Ruby.
2. #24 A48-2 (EOF unbind before next turn's timers) end-to-end on a server with timers (Game/Match `check_connection_sec`); the login harness of this round (`r50h/cli.py`) now makes encrypted logins possible without AuthServer, by seeding `players.state = 1` and `session_key`.
3. #49 the ~40 `ach_live()` sites without `sync` (gems read between an engine reward and the next sync).
4. #12-#16 engine-body sweeps (truthiness, nil into fields, ~190 unverified Ruby-message panics, droped_event hooks).
5. #37/#38 quest/raid World after a failed start or failed renegotiation.
6. #61/#62 cache error propagation and model-cache bypass sites.
7. #52-#54 DB-error-only paths (validation residue on non-avatar models, Data achievement batching, Match leave).
8. #76 invalid-UTF-8 avatar names in the binary window.
9. Operator-only (#64, #66, #77, #78) and environment items (#2, #25, #32, #33, #44, #57, #67-#69, #88) stay as recorded.

Housekeeping: everything started this round was stopped (Ruby chat 22051, Rust chat 22052, memcached 11294 and 22099). Ruby logs in `scratchpad/r50h/rb/bin/pids` were kept under ~12 MB. Note for the next round: `scratchpad/r49a/rs_chat.out` from round 49 is ~57 GB and still on disk.
