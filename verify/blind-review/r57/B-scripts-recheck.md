# Round 57 B: operator scripts run-diff (4de9374), net recheck (c28dd1d)

## Rules and setup

**Rules followed.**
- Not read: tests/, fixtures, tools/compare, tools/legacy, READMEs, `*.md` in the repo, memory, commit messages. (The net.rs diff showed `tests/reactor.rs` in the diff stat; it was not opened.)
- Rust comments that claim parity were ignored.
- /home/user/Unlight was not modified. The only git calls that changed anything were `git fetch origin rust-backend`, twice, which only move refs:
  - first FETCH_HEAD: 4de937434fc0…
  - second FETCH_HEAD: c28dd1d3d297…, announced by the coordinator during the round.

**Commits used.**
- Task 1 (scripts) ran on **4de9374**. `git diff 4de9374 c28dd1d -- server-rs/crates app/server` touches only `net.rs` (and `tests/reactor.rs`), so `scripts.rs`, `unlight-admin.rs` and every db module are byte-identical at c28dd1d. The script results therefore hold for c28dd1d too.
- Task 2 (net) ran on **c28dd1d**.

**Builds.** All from `git archive`; the `target/` dirs were deleted afterwards.

| Commit | Source | Binary | sha256 (prefix) |
|---|---|---|---|
| 4de9374 | scratchpad/r57b | `r57b/h/unlight-admin` | a7811b524315e8cf |
| 4de9374 | scratchpad/r57b | `r57b/h/unlight-server` | 7b004bcee512e84a |
| c28dd1d | scratchpad/r57c | `r57b/h2/unlight-server` | 8744a575e66c320a |

- `r57b/fh` is a harness binary, `r57b/h/fh`. It is the unlight-admin main with one change: `rng::kernel_srand(SR)` runs just before the script body, so the scripts that draw randomness can be pinned. The admin binary has no `UNLIGHT_KERNEL_SRAND` hook (`kernel_reseed` runs only on received commands).

**Ruby baseline.**
- Ruby 2.7.8 and the gemhome (Sequel 4.49), with `-r r53a/qbin/asblank.rb`. That shim adds `blank?` and makes `Module#name` return an unfrozen string, as before 2.7.
- `-I r55a/stub` supplies inline.rb, the RubyInline replacement.
- Harness configuration: `locale_constants.rb_sb`, `crypt.rb_orig`, a `server_ip.rb`, and `db_config.rb` pointing at memcached 11270. Log caps were lowered.

**Script harness** (`r57b/h/x/run.sh`).
- Each case copies the same seed DB to `rb/data/game_dev2.db` and to `rs/data/game_dev2.db`. Both are full server trees (Ruby: `app/server` at 4de9374; Rust: `data/csv` copied).
- Both sides get the same stdin file and the same environment:
  - libfaketime with a frozen clock, by default `2026-12-09 03:00:00.250731` local, so microsecond fractions are exercised;
  - TZ (default Asia/Tokyo, plus UTC and America/Los_Angeles variants);
  - the same PATH, with a no-op `nkf` stub on both sides.
- Ruby runs `ruby script/X.rb args`. Rust runs `unlight-admin --db <abs> <sub> args`.
- memcached 11270 (Ruby) / 11269 (Rust) is flushed before each run.
- Compared per case:
  - stdout, after removing the two Ruby load-time lines (see S6);
  - exit code;
  - a full `sqlite3 .dump`;
  - a memcached dump of every key, with flags, TTL presence and value bytes. The F1 `percent_cash` key path is normalised (rb/rs directory name);
  - md5 of every non-log file written under the tree, plus `../server/script/constdata_keys_jp.rb` for update_const_keys.
- stderr was compared by message.

**Seed DB.**
- Base: r55a `base_raid.db`, which is Ruby create_table, master data, ranking seed and one raid. On top, Ruby models were used (`r57b/h/x/seed.rb`) to add:
  - 12 avatars Rk20–Rk31 with tied and tier-edge BP (2100, 1801, 1800×3, 1799, 1650×3, 1500×4, 1400×3, …) plus their TotalDuelRanking rows;
  - one `server_type=1` avatar with 3000 BP;
  - `sale_limit_at` values at and around the yesterday-00:00-UTC cut (equal to it, +1 s, −1 s, future);
  - timed parts around the cut;
  - 5 profounds in and around the 2016 mini-raid window (FINISH/VANISH/other states, created at 09:00, 07:30 and 03:30 UTC), each with 4 inventories (SOLVED with score > 0, score 0, and another state);
  - CPU decks `Monster: 1`, `Monster: 22`, `Monster:x`, `monster: low` and `Boss: 1`, with cards;
  - one TotalDuelRanking row set to 1500.
- Edge variants were made with SQL on copies: a duplicate avatar name, NULL points, empty tables, unparsable datetimes, ISO/date-only/epoch datetimes, 0/2/3 CPU players, a missing weapon card, total damage exactly at, just below and far above the tiers, and NULL total damage.

**Net harness.** r56b/h copied to `r57b/h2`.
- Ruby Lobby 23511 / Match 23521; Rust Lobby 23512 / Match 23522.
- memcached 11270 (Ruby) / 11269 (Rust).

**Teardown.**
- All my servers and memcached instances are stopped.
- r57a's quest server and its memcached on 11271/11272 belong to another agent and were not touched.
- 43 GB free.

## Task 1 — operator scripts

### Coverage table (Ruby script → Rust)

| Ruby script | Rust | Runs (cases) | Status |
|---|---|---|---|
| backup_db.rb (+`csv_output`) | unlight-admin `backup-db` → scripts.rs:826 | 5: no backup dir, empty dir, existing files + `-j`, `-s`, `-x` | **DIFF S4** (2 of 19 CSVs); the rest identical, including errors and the rename/old path |
| bp_ranking_reward.rb | `bp-ranking-reward` → scripts.rs:386 | 22 | **DIFF S3** (TG_OWN_CARD reward), **S5** (cache key for odd ids); 19 identical |
| check_combine_weapons_param.rb | `check-combine-weapons-param` → scripts.rs:113 | 1 | same (LoadError for `script/sql_create.rb`, after the model load/flush) |
| create_event_profound.rb | `create-event-profound` (no-op) | 1 | same (flag false; DB and cache identical after the model load) |
| create_spec.rb | not found | – | dev tool: writes `./spec/<x>_spec.rb` from a template; not an operator/server script |
| create_sv_ip.rb | not found | – | writes `../server/src/server_ip.rb` from `wget ipcheck…`; the Rust server takes `UNLIGHT_SV_IP` instead. A deployment change, not a run-time difference |
| debug_item_ins.rb | `debug-item-ins` → scripts.rs:204 | 12 (500/501/502/1002 rows, negative, hex, blank, `,5`, extra fields, bad avatar id, fractional clock) | same |
| delete_all_cpu_data.rb | `delete-all-cpu-data` → scripts.rs:123 | 13: 1 CPU; 0 CPU with name clash; 0 CPU via regist; 2 CPU × 6 seeds and 3 CPU × 3 seeds with pinned rand; empty | same (both branches of `rand`; the `cpu_player` Marshal is byte-identical) |
| delete_rental_card.rb | `delete-rental-card` → scripts.rs:113 | 1 | same (LoadError) |
| event_ranking_reward.rb | `event-ranking-reward` → scripts.rs:265 | 5 | same (ArgumentError in `start_up`, `:point.desc` NoMethodError, negative/overflow type index, EOF) |
| extend_limit.rb | `extend-limit` → scripts.rs:95 | 13 (±hours, `abc`, n/n/n, EOF, TZ JST/UTC/PST, clock before local midnight, duplicate name, odd formats, unparsable dates, empty) | **DIFF S1** (unparsable stored date); the rest identical |
| extend_parts_limit.rb | `extend-parts-limit` → scripts.rs:102 | 1 (+ shared code above) | same |
| extend_sale_limit.rb | `extend-sale-limit` → scripts.rs:107 | 1 (+ shared code above) | same |
| import_csv_data.rb | `import-csv-data` → scripts.rs:658 | 6: drop mode; `-n "1,3 x5"`; `-r 60`; `-n -r`; invalid set; answer n | same (drop mode stops at `schizo_Card` on both, leaving `./tmp.csv`) |
| ranking_event_reward.rb | `ranking-event-reward` → scripts.rs:299 | 8 (JST/UTC window, =250000, 249999, 3.57 M (all tiers), nil sum, missing WeaponCard, empty) | output and DB same; **DIFF S2** (model cache) |
| reset_model.rb | `reset-model` → scripts.rs:341 | 10 (none, foo, avatar_item y/n, match, total_ranking, watch_duel, combine_weapon_card_inventory, cpu_card_data y/n) | same |
| update_const_keys.rb (+`genSecret`) | `update-const-keys` → scripts.rs:253 | 5: pinned seeds 7/12345/99 (byte-identical file); no target dir; unpinned | same |
| update_ranking.rb | `update-ranking` → ranking_update.rs | 7 (Wed, Sat 23:59:59.9, Sun 00:30 JST, UTC Sun, NULL points, base0 (no rankings), empty) | same (DB, including weekly/estimation rebuilds, and cache identical) |

**Run totals.** 111 cases (222 process runs).
- 99 are identical on stdout, exit code, DB, memcached and files:
  - the 4 pinned update_const_keys cases show as "db DIFF" only because neither side has a DB;
  - `cep` differs only by the percent_cash path, before normalisation.
- 1 differs by design: update_const_keys unpinned (random keys).
- 11 cases show the 5 differences below.
- S6 shows on every Ruby script that loads `unlight`.

### Findings

#### S1 (low; CONFIRMED by run): extend_* with an unparsable stored datetime
- **Ruby** raises before any write. **Rust** prints the count and ids and extends every row before the bad one.
- **Ruby** extend_limit.rb:19 / :45 / :64 (and the same lines in extend_sale_limit.rb and extend_parts_limit.rb): `set = Avatar.filter{sale_limit_at > st }.all`.
  - `.all` typecasts every row, so `'zzz'` raises `Sequel::InvalidValue` ("no time information in "zzz"") and `'2026-13-45 99:00:00'` raises "argument out of range".
  - Nothing is printed after "N時間伸ばします" and nothing is written. Exit 1.
- **Rust** scripts.rs:39-44 and :75-77:
  ```rust
  let n: i64 = sqlx::query_scalar("SELECT count(*) FROM avatars WHERE (sale_limit_at > ?)")...; println!("{n}");
  for (id, at) in &rows { each(*id); let old = time::parse(at).ok_or_else(|| anyhow!("invalid date ({at})"))?; ... UPDATE ... }
  ```
  It prints the count and the ids, updates every row whose id comes before the bad one (avatars 2, 5, 6 and 8 got +3 h; part 25 got +3 h), then exits 1.
- **Scenario.** One corrupt `sale_limit_at`/`end_at`/`close_at` string that compares greater than the cut. The operator then sees partial extension, and a rerun extends those rows twice.
- **Cases:** el1_s_bad, el1_s_bad2.

#### S2 (low; CONFIRMED by run): ranking_event_reward does not leave the model cache entries Ruby writes
- **Ruby** ranking_event_reward.rb:40/42/44, `AvatarItem[id].name` / `AvatarPart[id].name` / `WeaponCard[id].name`, goes through the caching plugin. It sets `unlight:Unlight::WeaponCard:5025` etc. in memcached with a TTL. Up to 8 keys at 3.57 M damage.
- **Rust** scripts.rs:330 does a plain `SELECT name FROM {table} WHERE id = ?`. No cache write.
- **Effect.** The running servers share that memcached. Ruby leaves cached copies that a server reads instead of the DB until the TTL runs out. The content equals the DB, so this is visible only if master data changes within the TTL.
- **Cases:** rer_jst, rer_utc, rer_s_dmg_eq, rer_s_dmg_hi.

#### S3 (medium; CONFIRMED by run): bp_ranking_reward with an own-card reward (type 6, TG_OWN_CARD)
- **Ruby** aborts at the first card granted. **Rust** grants to every avatar of every tier and continues with the 1800-BP card, the BP reset and the ranking reset prompts.
- **Ruby** avatar.rb:2306-2310, inside `get_own_card`:
  ```ruby
  num.times do |i|
    self.get_chara_card(own_card.id)
    get_quest_treasure_event(TG_OWN_CARD, TG_CHARA_CARD, own_card.id)
  ```
  The script's avatars have no `@event`, so `method_missing` (avatar.rb:3002) calls `nil.get_quest_treasure_event`, a NoMethodError. Exit 1.
  - The first avatar of the tier keeps its earlier rewards and the one own card.
  - Later avatars and the later prompts get nothing.
- **Rust** achievement.rs:2470-2471:
  ```rust
  self.get_chara_card(own).await?;
  self.fire(AchEvent::Quest(...Treasure(TG_OWN_CARD, TG_CHARA_CARD, own)))?;
  ```
  `fire` only records the event (achievement.rs:993). The script's `no_event` avatar (scripts.rs:407-410) does not make it raise.
- **Run** bpe14: rewards `2/5005/1/1-2/3/1/2-4/752/1/0-6/1/1/0-7/1/1/0-0/1/1/0` for rank 3.
  - Ruby: avatar 6 only, then NoMethodError.
  - Rust: avatars 6, 11 and 22 each get a slot card, items, a part and the own card. Rust also writes achievement progress and caches (`achi_new_list1`, `Achievement:1/285`, `AvatarItem:9`) and prints the remaining prompts. Exit 0.
- The trigger needs an own-card reward whose vanguard card resolves (`own_card` not nil). With no match Ruby does not raise either.

#### S4 (low; CONFIRMED by run): backup_db writes `""` where Ruby writes `"0"` for INTEGER columns holding `''`
- Master tables loaded by import_csv_data keep empty CSV cells as `''` text: `charactors.parent_id` in 300 rows, `chara_cards.next_id` in 910 rows.
- **Ruby** backup_db.rb:59 `'"'+f.to_s+'"'`. The value is Sequel's sqlite integer conversion of `''`, which is `0`, so it prints `"0"`.
- **Rust** scripts.rs:882-902 selects `CAST(col AS TEXT)` and maps only float, datetime and boolean types. An integer column passes `''` through as `""`.
- **Result.** `CharaCard_<yymmdd>.csv` and `Charactor_<yymmdd>.csv` differ on every such row. The other 17 backups are byte-identical.
- **Cases:** bk_empty, bk_files.

#### S5 (low; CONFIRMED by run): bp_ranking_reward with a non-canonical weapon id caches under a different key
- **Ruby:**
  - `val = "5005.0"`: `get_slot_card` → `WeaponCard["5005.0"]` caches under `unlight:Unlight::WeaponCard:5005.0`.
  - `" 5005 "`: the key contains spaces, which memcached refuses, so nothing is cached.
- **Rust** caches under `WeaponCard:5005` in both cases.
- DB rows and stdout are identical.
- **Cases:** bpe5, bpe6.

#### S6 (low/cosmetic; CONFIRMED by run): Ruby prints two load-time lines on stdout before every script; Rust prints nothing
- **Ruby:**
  - chara_card_slot_inventory.rb:19 `puts "param2 default #{PARAM2_DEFAULT}"` → `param2 default 536881152`;
  - rare_card_lot.rb:8 `puts "OLD_LOT IS  #{OLD_LOT}"` → `OLD_LOT IS  false`.
- This applies to every script that requires `unlight`: all of them except update_const_keys, create_spec and create_sv_ip.
- Operator-visible only.

**Also noted (not differences).** For uncaught errors, Ruby prints its backtrace and Rust prints `Error: <same message>` plus a stack backtrace. Exit code 1 on both. The message texts match in every error case run.

## Task 2 — 4de9374 (D43) against EM 1.2.7, and the net recheck on c28dd1d

### EM source check (em.cpp 1.2.7)
- `_CleanupSockets` (em.cpp:824-863) walks `Descriptors[0..n)` in order. For each `ShouldDelete()` descriptor it runs `delete ed`, whose destructor (ed.cpp:129-141) fires the `EM_CONNECTION_UNBOUND` callback. It then compacts the vector in place, keeping order.
- `Descriptors` only grows by `push_back` in `_AddNewDescriptors` (em.cpp:1768-1803), which walks `NewDescriptors` in order. `NewDescriptors` is filled by `Add()` (em.cpp:1691), which `AcceptorDescriptor::Read` calls per accepted socket (ed.cpp:1637).
- So unbinds of the descriptors closed in a turn run in accept order. **Confirmed.**
- 4de9374's `earlier_closing()` (a closed connection waits while a lower id, accepted earlier, is closing and not yet unbound) follows that order, given ids assigned at accept.
- c28dd1d keeps it and changes the EOF handling:
  - the EOF stamp is taken at the turn's poll (`at_eof` MSG_PEEK on idle fds);
  - `closing` is set only when the EOF read runs in its turn;
  - armed backlog pages are written after the EOF read (`write_pages` when `pages_turn <= turn_seq()`).

### Status table (c28dd1d)

| Item | Status | Evidence (Rust 23522/23512; Ruby 23521/23511) |
|---|---|---|
| **N56-1** FIN loses same-turn pages | **FIXED** | wself fin: post d=3 `6 9 EOF` 15/15, post d=8 15/15, pre d=3 15/15, pre d=8 10/10, after the turn (d=500) 5/5; second run (run_rust.sh) 15/15 + 10/10. Ruby d=60 post 5/5, pre 5/5. Logout controls (own-read close, c84648e target): `6 9 4 EOF` 15/15 post + 15/15 pre, no regression |
| **N54-3 Match** (wpush, Ruby `6 9 4 EOF`) | **PARTIAL (unchanged)** | d=3: 10/10, d=5: 10/10. d=8: `6 9 4 EOF` 8/20 (+1 `16 6 9 4 EOF`), `6 9 EOF` 11/20; second run 10/20. wprobe d=8 (20 trials): the 4 missing in 6, with X's 6/9 written 5.1–8.8 ms after Y's send. d=15: 3/10 (out of regime, as in r56). Ruby d=60: 5/5 |
| **N52-1 remainder** (n526f backlog frz) | **PARTIAL; mostly harness regime** | Rust d=1: (db, KA, fav) = 30/27/21, 30/30/29, 59/55/46 of 60, and 29/24/22 of 30. Ruby d=20: 10/10 ×2. New, see below: the dominant loss signature is reproduced by Ruby when the server gets no time in the SIGCONT window |
| D43 accept-order unbind (4de9374) | matches EM | source check above. No regression in wself/wpush |

### N54-3 timing of a failing trial
File: `review/r57/tools/timing-n54-3-wpush.txt`. Full strace; the server was ~4× slower, so d = 30 ms.
- W's turn T reads 10 chunks (16384 × 9 + 12565 B) from mono 15924051825 to 15924097212.
- Y's login is in the socket at 15924081166 (kernel_rx), that is, during T.
- In the next turn, Rust writes X's 6 (15924100455) and 9 (15924100584), then reads Y (15924101067). Y's pushout then closes X without the 4, and X gets `6 9 EOF`.
- Y's data waited 19.3 ms; X's write ran first.
- EM: Y became ready before T ended and before X's EPOLLOUT was armed, so Y comes first in T+1 and X gets `6 9 4 EOF`.
- This is the ready-list ordering residual at a turn boundary, unchanged since 34df570.

### N52-1 remainder: new decomposition
File: `review/r57/tools/timing-n52-1-n526f.txt`.

Untraced 60-trial per-trial signatures:

| Count | Signature |
|---|---|
| 46 | all ok |
| 8 | fav reply lost (KA ok, db ok) |
| 5 | KA and fav lost (db ok) |
| 1 | db not applied (KA ok, fav lost) |

What the traces show for **KA and fav lost (db ok)**:
- **Ruby gives the same signature at d=0**: 10/10 with db ok, KA 0, fav 0. At d=0 the server gets no CPU between the first SIGCONT and the second SIGSTOP.
- Light strace (recvmsg/shutdown/close/accept4, 60 trials): 8 of the 15 KA+fav losses (and the 1 fav-only loss) had **no** server syscall in that window. In those trials X, W and Y are all read in one turn after the resume.
- EM drops both replies in that case too: Y's pushout closes X in the turn its replies were queued, and `_CleanupSockets` discards them.
- In the other 7 KA+fav losses the server made a syscall in the window, but only MSG_PEEKs were seen. Whether W's turn started before the stop is not visible.
- With recvfrom also traced (160 trials), every trial in which X's keep-alive was read before the second SIGSTOP passed (21/21).
- So most "KA lost" trials are the probe's 1 ms window being too short for the Rust server's wake-up, which is not a behaviour difference.

**Remaining unexplained:**
- **"fav lost only"** (8/60): EM gives this only if Y's read precedes X's event in turn C, the same ordering question as N54-3.
- **"db not applied"** (1/60, as in r56): no EM order skips X's Read while X is in the ready list, so this stays a Rust-only drop.
- Neither signature was captured under strace, which shifts the timing.

### Tools for the coordinator (`scratchpad/review/r57/tools/`)
- Probes:
  - `run_rust.sh BIN [workdir]` runs N56-1, N54-3 and N52-1 against Rust alone. Tested on c28dd1d; results are in the table above.
  - `wself.py`, `wpush.py`, `wprobe.py`, `wprobe_t.py` (stamped, stop on fail), `n526f.py`, `n526f_t.py` (stamped; NOSTOP/STOPSIG), `cli.py`.
- Analysis: `stparse.py` (strace window, kernel receive stamps, rt→mono) and `n526_regime.py`, `n526_regime2.py`.
- Data: `mbase.db.gz` (the DB; players 11/12, avatars 1/2, channel row).
- Docs and traces: `README.txt`, `timing-*.txt`, and `traces/` (the light strace and the probe outputs used).

## Counts
- **Task 1:** 18 scripts in scope.
  - 16 have a Rust counterpart.
  - 2 are not ported (create_spec: dev tool; create_sv_ip: replaced by `UNLIGHT_SV_IP`).
  - 111 cases / 222 runs: 99 identical, 1 differs by design (unpinned rand), 11 show differences.
  - **Differences: 6** — S3 medium; S1, S2, S4, S5, S6 low.
- **Task 2:**
  - D43 accept order confirmed against em.cpp.
  - N56-1 **FIXED** on c28dd1d: 55 + 25 Rust trials, 10 Ruby.
  - N54-3 Match **PARTIAL**, unchanged: d=8 18/40 with the 4; one failing trial timed, showing a 19.3 ms Y-before-X-write ordering residual.
  - N52-1 remainder **PARTIAL**: its main loss signature is reproduced by Ruby at d=0 (harness regime). Still open: "fav lost only" (ordering) and the 1/60 DB miss.
  - No regression in the own-read logout case.

## 054b094 recheck (net; stopped part-way at the coordinator's request)

Build: `git archive 054b094`, unlight-server sha256 00bd16c05410c587…, run on the r57b/h2 harness (Rust 23512/23522, Ruby 23511/23521, memcached 11270/11269). The change is `tokio::task::unconstrained` around the reads and peeks inside one `Read()`. The user then changed the acceptance standard to game-logic equivalence; the timing suites were stopped and everything was shut down. **All items in this section are timing/EM-race items ("extreme", not logic) under the new standard.**

| Item | Result on 054b094 |
|---|---|
| N54-3 Match | **FIXED in these runs.** wpush: d=3 10/10, d=5 10/10 (one extra `16`), d=8 **60/60** `6 9 4 EOF`. wprobe d=8: 20/20 with the 4. Ruby: d=8 10/10, d=60 10/10 (one extra `16`), wprobe 10/10. |
| N56-1 | Still fixed. Rust fin post d=3/8 and pre d=3/8: 15/15 each. Ruby d=60 post/pre 10/10, d=8 pre 5/5. Logout controls: Rust 10/10 + 10/10 `6 9 4 EOF`. |
| N52-1 remainder (n526f backlog frz) | Unchanged. Rust d=1, 3 × 60 trials:<br>• run 1: 45 ok, 7 fav-only lost, 7 KA+fav lost, 1 DB missing (KA ok, fav lost)<br>• run 2: 47 ok, 2 fav-only lost, 11 KA+fav lost<br>• run 3: 42 ok, 8 fav-only lost, 10 KA+fav lost<br>Totals: **17 "fav only lost", 1 "DB write missing", 28 "KA+fav lost"** of 180. Ruby d=20: 45/45 ok (the run was stopped in its first 60-trial set). |
| Same-turn regression suites | Not run (stopped by the scope change). |

- **Per-trial regime.** The `cpu_window_us` field (server CPU time between SIGCONT and the second SIGSTOP, from /proc/PID/task/*/schedstat) was recorded in `r57b/h2/out054/n526f_rs*.txt`, but was not analysed before the stop.
- **No new timing files.** None were made for 054b094 (timing-*-054b094.txt does not exist).
- **What the earlier analysis says.** From the c28dd1d analysis in this report:
  - "KA+fav lost" matches Ruby when the server gets no CPU in the probe window (Ruby d=0: 10/10).
  - "fav only lost" is an ordering race.
  - "DB missing" is an unexplained Rust-only drop at the freeze boundary.
  - All three come only from the probe's SIGSTOP/SIGCONT fault injection. None is a game-logic difference.

## 5bda131 recheck (operator scripts)

Build: `git archive 5bda131`, unlight-admin sha256 ab673b582f1f1223…. The srand harness `r57b/h/fh5` was rebuilt against 5bda131 and prints the same two load lines. Rust stdout is now compared **raw** (the Ruby banner filter is off).

Sweep: **108 cases** rerun (`r57b/h/x/sweep5.sh`, results in `r57b/h/sweep5.txt`). That is every round-57 case except S1's el1_s_bad/s_bad2 (skipped as instructed) and the unpinned update_const_keys case.
- 103 identical on stdout, exit code, DB, memcached and files.
- 4 update_const_keys cases show "db DIFF" only because neither side has a DB; their output files are identical.
- 1 has a residual difference (S3, below).
- **No regressions.**

| Item | Class (new standard) | 5bda131 |
|---|---|---|
| S3 bp_ranking_reward own-card reward (TG_OWN_CARD) | **logic** (operator reward distribution) | **FIXED** for stdout, exit code (1, same NoMethodError text) and DB: only the first avatar gets its rewards and the own card, as in Ruby. **Residual (low, cache-only):** Rust leaves `unlight:Unlight::Achievement:1` and `Achievement:285` in memcached and Ruby does not. Rust looks these achievements up (and caches them) before reaching the point where Ruby raises. The cached values equal the DB rows (bpe14). |
| S2 ranking_event_reward model cache | logic-adjacent (shared cache contents) | **FIXED**: memcached identical in all 7 rer cases (the AvatarItem, AvatarPart and WeaponCard keys and values match). |
| S5 non-canonical weapon id cache key | edge (operator typo) | **FIXED**: bpe5 (`5005.0`) and bpe6 (` 5005 `) are identical, memcached included. No dump details are needed. For reference, the dump is memcached's text protocol: `lru_crawler metadump all`, then `get <key>` for each key (`r57b/h/x/mcdump.py`). |
| S6 load-time stdout lines | cosmetic | **FIXED**: raw stdout identical in all cases that load the models. |
| S1 unparsable stored datetime | **extreme** (hand-edited/corrupt data) | not rerun (skipped as instructed) |
| S4 backup_db `''` in integer columns | **extreme** (data imported with empty cells; backup file format) | not targeted, but rerun in the sweep: bk_empty/bk_files are now identical (all 19 CSVs) |

Teardown: all servers, harness memcached instances (11269/11270) and build `target/` dirs are stopped or removed. The r57a processes belong to another agent and were not touched.
