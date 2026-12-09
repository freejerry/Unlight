# Round 52 C: fault-injection runs for the open code items, and deployment conditions for the env items

**Code.** FETCH_HEAD is **edc8c407e1c1fbe4677f82a326de4752bff9b521**. I extracted it with `git archive edc8c40 server-rs app/server` into `scratchpad/r52c/src`. Ruby `app/server` is unchanged since r51. The Rust product code changed in 37 files, among them the new `rtime.rs` and changes to `time.rs`, `net.rs` and `db/mod.rs`. I built `cargo build --release --offline -p unlight-server`; the binary is at `r52c/unlight-server`. The repo was not modified.

**Blindness.** I followed BRIEF.md: no tests/, fixtures, tools/compare or tools/legacy, no `*.md` under server-rs, no commit messages, no memory. I ignored parity comments.

**Harness** (`scratchpad/r52c/`):
- **Ruby**: unmodified Ruby servers under Ruby 2.7.8 with `LANG=C.UTF-8`, copied from the r51 tree. It differs from the repo only in the deployment files: `db_config.rb` points memcached at 11290, `server_ip.rb` is `localhost`, `locale_constants` comes from `_sb`, `crypt.rb` returns a String, and logger rotation is reduced.
- **Rust**: the release binary, run with `UNLIGHT_MEMCACHE=localhost:11290` and `UNLIGHT_SV_IP=localhost`.
- **Database**: SQLite built from Ruby `create_table`, the r51 seed. Variants: `lbase.db` adds a third deck and an item, `cbase.db` adds a player with no avatar, `abase.db` adds achievement 58 and cards 185/1015/1024, `nbase.db` has no channel row, `sbase.db` adds shop rows.
- **Scripts**:
  - `one.sh` and `pair.sh` run **one side at a time**, each with a freshly restarted memcached. See R52C-4 for why both sides must not share memcached.
  - `x/fx.py` is a generic driver: it logs in, applies the injected SQL, sends commands, then dumps the DB.
  - Experiments: `x/exp54.py`, `x/exp54b.py`, `x/exp81.py`, `x/exp83.py`, `x/lock.py`, `x/commit.py`, `x/mcdown.py`, `x/backlog.py`, `x/two.py`.
  - `tzt/` is a chrono 0.4.45 vs glibc offset probe.
- **Ports and logs**: ports 22401-22407, memcached 11290. Logs are capped at 20 MB each; the largest is under 5 KB. All servers and memcached 11290 were stopped at the end. The processes on 22311/22312/22322 belong to another session and were not touched.

## Scope and coverage

| Item | Ruby | Rust | Status |
|---|---|---|---|
| 54 Match logout/leave on a DB/cache error | matchserver.rb:33-44 `unbind`; ulserver.rb:204-212 `logout`; match_controller.rb:917-940 `do_logout`, :794-813 `cs_room_exit`; match_log.rb:137-142 `delete_cache` | matching.rs:2008-2027 `logout`/`unbind`, :2029-2085 `leave`, :917-951 `room_exit` | **CLOSED-same (run)** |
| 70 implicit transaction of save/destroy around hooks | chara_card_deck.rb:55-61 `before_destroy`; avatar.rb:108-117 `after_create`, :165-235 `Avatar.regist` | live_avatar.rs:492-505 `delete_deck`, :920-943 `destroy_deck`; regist.rs:~218-240 | deck destroy **CLOSED-same (run)**. Avatar after_create: **FINDING R52C-1** |
| 81 Match cached deck list, then a Lobby deck delete, then `cs_achievement_clear_check` | match_controller.rb:843-850; achievement.rb:1663-1672; chara_card_deck.rb:145-152 | matching.rs:1952-1971 | **FINDING R52C-2 (run)** |
| 82 Game `use_item` error frame order | duel_controller.rb:121-131; avatar.rb:1852-1865; item_inventory.rb:56-76; reward.rb:272-309 | game.rs:1351-1404; live_avatar_items.rs:445-524 | **CLOSED-same** (code. The DB faults were run on the Lobby use_item path; the Game reward path was not run) |
| 83 Match `do_login` with no channel row | match_controller.rb:895-914; matchserver.rb:65-71 | matching.rs:507-537, :1613- | **CLOSED-same (run)** |
| 89 Watch `pack_int` > i64 | `[v].pack('N')` | watch.rs:190-204; num.rs:330 | **CLOSED (unreachable)**: the only producer of the cached watch JSON is Rust's own i64 engine. A JSON u64 > i64::MAX cannot be produced; floats are reduced mod 2^64 like Ruby's Bignum low bits |
| 90 literal sweep residue | n/a | n/a | **still OPEN** (scope; fault injection cannot reach it) |
| r17 "failed COMMIT" | Sequel `_transaction` → `commit_transaction` raises → rollback | db/mod.rs:128-142 `transaction_end` | **CLOSED-same (run)** |
| Locked DB (BEGIN EXCLUSIVE held by another process) | busy_timeout 5000 | db/mod.rs:50 busy_timeout 5000, single-connection pool | **CLOSED-same (run)** |
| Memcached killed mid-session and restarted (Dalli down_retry_delay) | Dalli 2.0.5 | cache.rs mc module | **CLOSED-same (run)** |
| Renamed column at runtime | Sequel `SELECT *` | explicit column lists | **FINDING R52C-3** (misconfig only, low) |
| Disk full | – | – | not simulated (needs a mount). SQLITE_FULL on a statement takes the same error path as the RAISE runs; at COMMIT it takes the failed-COMMIT path |
| B-engine leftovers (#12 full feat read, #75 remaining ~70 `@event` sites, R51B-1 end to end) | – | – | **still OPEN**; no fault/env lever. R51B-1 needs a Quest harness |
| r44 B gaps | – | – | not done (time) |

## Task 1: fault-injection runs

### Item 54: CLOSED-same (run)

The DB/cache call in `do_logout` is `MatchLog::delete_cache` (`cache_store.get`), which raises `Dalli::RingError: No server available` when memcached is down. This is reached through `cs_room_exit` after `Match.exit_room` has already removed the room.

`x/exp54.py` setup: A creates a room and B joins the channel. memcached is killed, then A acts.
- **A closes with FIN** (unbind path).
  - Both servers: B receives nothing (no `sc_delete_room_id`), and A gets EOF.
  - Both servers: after memcached restarts, A re-logs in and the list is empty, with `match_logs` and `channels` unchanged.
- **A sends 6 invalid commands** (ErrorMAX → `logout` outside the rescue).
  - Ruby: the exception leaves `EM.run`; the backtrace is in `rb_match.out` and the port is refused afterwards.
  - Rust: `reactor_crash` ("uncaught exception, server process ends: No server available (Dalli::RingError)"), and the port is refused afterwards.
  - Both servers: B gets EOF.
- **Stale `player_list`** (`x/exp54b.py`): A's FIN with memcached down, then 70 s of B keep-alives. Both write `channels.count = 2` at the 60 s `update_login_count`: A's stale id stays in `player_list` on both, because `exit_player` is skipped on both. B's frames were the same (15× cmd 16).

### Item 70: the deck before_destroy is the same; the Avatar after_create is FINDING R52C-1

**Deck destroy** (Lobby `cs_delete_deck(2)` on a 3-deck avatar, `x/fx.py`).

| Fault | Ruby | Rust |
|---|---|---|
| none | `sc_delete_deck_success`, card moved to binder, deck row gone | same |
| `BEFORE DELETE ON chara_card_decks RAISE` | no reply. Card **stays in deck 5** (the hook's UPDATE was rolled back). Deck kept, `current_deck` stays 2 | identical |
| `BEFORE UPDATE ON card_inventories RAISE` | identical to above | identical |
| Failed COMMIT (a reader holds SHARED 7 s, `x/commit.py`) | no reply after ~14 s. Ruby log: `SQLite3::BusyException` raised from `commit_transaction`. All rolled back. A second delete afterwards succeeds | identical: same packets, same final DB |

**Avatar after_create**: see R52C-1.

### Item 81: FINDING R52C-2 (run)
See the findings.

### Item 82: CLOSED-same

- **Ruby.** `reroll`/`amend` call `update` themselves (reward.rb:272-309), so reward frames produced by a dice item leave inside `use`. Rust pumps the held duel before `e?`, which gives the same position.
- **On failure.** `amend` returns false without `update`, and the controller's `@reward.update` resumes a machine that waits for input, so it emits nothing. Rust's later queued `reward_update` therefore emits nothing either, and the `sc_error_no`-first order has no observable effect.
- **A DB fault inside `use_item`** raises before the controller's `update` on both. Lobby runs of the same `use_item` code:
  - `BEFORE UPDATE … WHEN NEW.state=0 RAISE` (the revert save fails after a -1 effect): both leave `state=2`, `use_at` set (item consumed), and no packet.
  - Any UPDATE raising: both leave `state=0`, `use_at` NULL, and no packet.
- **Limit.** The Game reward phase itself was not driven (no Game duel harness).

### Item 83: CLOSED-same (run, `x/exp83.py`, no channels row)

- **Login and commands.** Both send `login_cert` only (no `sc_channel_join_success`; `do_login` raised). Then list / create / quickmatch / achievement check / exit all give no reply on both.
- **Disconnect and timers.** After A disconnects, B gets nothing. 70 s of timers pass on both, and both processes survive. The Ruby 60 s timer logs `cpu_matching_type? for nil` (rescued).
- **Row added at runtime.** After the channel row is inserted, a new login gets `sc_channel_join_success` on both. The list works, and the row is booted to `state=0,count=0` on both, because Rust re-queries while `st.channel` is None, as Ruby does.

### Other fault runs (all the same)

- **Locked DB** (`x/lock.py`; another process holds BEGIN EXCLUSIVE; X sends `cs_change_favorite_chara_id`, and Y sends a keep-alive 0.1 s later).
  - Hold 3 s: both servers apply X at 3.2 s and Y's reply also waits until 3.2 s.
  - Hold 7 s: both drop X after 5.07 s, and Y waits 5.07 s.
  - Rust's reactor lock blocks other connections exactly like EM's blocked reactor, so #67's "Rust only blocks the task" does not hold for one process.
- **memcached down/up** (`x/mcdown.py`, `cs_request_shop_info` after each step).
  - Both servers: up → reply; down → no reply ×2; restart + 0 s → no reply (Dalli's 1 s `down_retry_delay`); + 0.6 s → reply; + 1.8 s → reply.

## Findings

### R52C-1 (medium: needs a DB failure, but the damage is permanent; CONFIRMED by run): avatar creation that fails on the Binder insert leaves an avatar row with no decks in Rust; Ruby rolls the avatar back

- **Ruby** avatar.rb:108-117 (Sequel runs `after_create` inside the save's transaction):
  ```ruby
  after_create do
    if chara_card_decks.size == 0
      CharaCardDeck.new do |d| d.name = "Binder"; d.avatar_id = self.id; d.save end
  ```
- **Rust** regist.rs (autocommit statements, no transaction):
  ```rust
  let id = sqlx::query("INSERT INTO avatars (...)")...execute(pool).await?.last_insert_rowid();
  // after_create: the binder.
  insert_deck(pool, id, "Binder").await?;
  ```
- **Run.**
  - Setup: `cbase.db`, player 13 with no avatar; Lobby `cs_create_avatar("Cora","1","1",0)`; fault `BEFORE INSERT ON chara_card_decks WHEN NEW.name='Binder' RAISE`.
  - Ruby: no reply, and `avatars` has no Cora row (rolled back).
  - Rust: no reply, but `avatars` has row 3 "Cora" with no decks and no parts.
  - After the trigger is dropped and the player logs in again:
    - Ruby: login as a new player; the retry creates Cora with Binder plus Deck 1-3.
    - Rust: login now sends the avatar packets (1, 25, 16, 42, 52) for the deckless avatar, and the retry returns `sc_create_avatar_success(false)`, so the player is stuck with a broken avatar.
- **Realistic triggers**: SQLITE_BUSY for more than 5 s on that one statement (another process or instance holds a write lock between the two statements), disk full, or I/O error.
- **Confidence**: high.

### R52C-2 (low; CONFIRMED by run; r51 #81): Match `cs_achievement_clear_check` after a Lobby deck delete: Ruby raises "Record not found" on its cached deck list; Rust re-reads the decks and clears the achievement

- **Ruby**:
  - achievement.rb:1665-1667 `avatar.chara_card_decks.each_index … avatar.chara_card_decks[i].cards_id`, where `cards_id` starts with `refresh` (chara_card_deck.rb:147).
  - The Match `@avatar` keeps the association loaded by the first check.
- **Rust**: matching.rs:1955 runs `achievement_check` on a freshly loaded deck list.
- **Run** (`x/exp81.py`; one Lobby and one Match server per side on a shared DB; `abase.db`; achievement 58 in START).
  1. Match check #1: both return the same frames and the state stays 0.
  2. The cards of deck 5 are set to 185/1024/1015.
  3. The Lobby deletes deck index 1 (deck 2); both reply `sc_delete_deck_success`.
  4. Match check #2: see the table.

| | Ruby | Rust |
|---|---|---|
| Frames | one `sc_update_achievement_info` (empty) | three frames, the last one `58 / state 1` |
| Log | FATAL `Record not found` (chara_card_deck.rb:147 ← achievement.rb:1667) | – |
| `achievement_inventories` 58 | state **0** | state **1** |

- **Effect**: any deck-content achievement (`chara_card_deck_check`) checked from Match after the same player deleted an earlier-index deck in the Lobby. Ruby also aborts the remaining checks and `sc_add_notice`.
- **Variant**: Lobby create-deck instead of delete. My run hit the deck limit (no deck created), so it is untested.
- **Confidence**: high.

### R52C-3 (low, misconfiguration only; CONFIRMED by run): a column renamed or dropped at runtime breaks Rust avatar loading but not Ruby's

- **Run.** `ALTER TABLE avatars RENAME COLUMN favorite_chara_id TO fav2` was applied while the Lobby ran.
  - `cs_change_favorite_chara_id` fails on both (no reply, DB unchanged).
  - A new login of another player:
    - Ruby (`SELECT *`, missing attribute is nil): full login frames (1, 16, 42, 52).
    - Rust: only `login_cert` (1); the explicit column SELECT fails, and no avatar is loaded.
- **Scope.** Only schema drift during operation reaches this. At boot both add missing columns the same way (r51 #65).

### Env findings (deployment-only; run where marked)

#### R52C-4 (env, CONFIRMED by run): Ruby and Rust servers sharing one memcached break Ruby

- **Encodings.**
  - Rust stores model-cache values as JSON with client flags 0. For example, `unlight:Unlight::CharaCard:1` = `{"ab_name":"",…,"charactor_id":1,…}`.
  - Dalli stores Marshal with the serialized flag.
- **How each side reads the other.**
  - Ruby reads a flag-0 value as a raw String. The run showed `undefined method 'charactor_id' for #<String>` at avatar.rb:180 in `Avatar.regist` after a Rust server had cached CharaCard 1.
  - Rust reads a Ruby Marshal entry as a miss (`serde_json::from_slice(..).ok()`, cache.rs:239) and overwrites it with JSON.
- **Condition**: any mixed or rolling deployment where Ruby and Rust processes share `MEMCACHE_CONFIG` with namespace `unlight`.
- **Harness note**: this is why `one.sh` and `pair.sh` run one side at a time.

#### R52C-5 (env, low, CONFIRMED by run): accept backlog while the reactor is blocked

- **Code.** EM listens with backlog 100 and accepts only inside the reactor. Rust uses tokio `TcpListener::bind` (backlog 1024, capped by `net.core.somaxconn`, 4096 here), and its accept loop runs while the "reactor" lock is held.
- **Run.** `x/backlog.py`: the Lobby is blocked 5 s on a locked DB, and 300 connects are made with a 0.3 s timeout.

| | Connected during the block | Total time | Failed connects |
|---|---|---|---|
| Ruby | 283 of 300 | 5.1 s | 17, until the reactor drained the queue |
| Rust | 299 of 300 | 0.3 s | 1 |

- **Afterwards**: on both, the accepted connections are served afterwards.
- **Effect**: connection-establishment timing only (clients see SYN retransmit delays on Ruby). It depends on somaxconn and load.

## Task 2: deployment conditions per env item

| # | Status | Exactly when Ruby and Rust differ, and how |
|---|---|---|
| 25 Linux zero-window | **still OPEN-env** (narrowed) | **Same:** TCP_NODELAY on accepted sockets (EM ed.cpp:1619 / net.rs:1065). Unbounded user-space outbound queues (EM pages / `unbounded_channel` + `backlog`, 16 pages per turn emulated, net.rs:297-307). No TCP_USER_TIMEOUT or SO_KEEPALIVE on either, so a zero-window peer is kept by the kernel's persist timer forever on both, until the 3-min `check_connection_sec` unbind. **Left:** a difference can only come from how much each process buffers before that unbind (memory, and the bytes left in the kernel send buffer at close). That depends on `net.ipv4.tcp_wmem` and the kernel. Not run. Backlog: R52C-5. |
| 32 crypt.rb | **FINDING-env (run)** | The repo ships only `net/crypt.rb_orig`. Run verbatim: `nego_cert` raises TypeError (rescued, nothing sent), and the client's next frame kills the Ruby process (`data2command: undefined method 'unpack' for [0, 1]:Array`, NoMethodError out of `receive_data`, port refused afterwards). Rust implements the String-returning XOR. Ruby equals Rust only if the deployed `crypt.rb` returns `des_a.pack('C*')` (or equivalent) from `encrypt`, with `decrypt` aliased to it, and does not route to the `encrypt2` JIT path. With the shipped file, Ruby is unusable and Rust works. |
| 33 zlib | **CLOSED-same under a stated condition** | Both link the system `libz.so.1` dynamically on this host (`ldd unlight-server` and `ldd zlib.so` → `/lib/x86_64-linux-gnu/libz.so.1`, zlib 1.3). Both use default level 6 (`Compression::default()` / `Zlib::Deflate.deflate(data2)`). Compressed packets in all runs were byte-identical (e.g. the empty match list `x\x9cc``p\xd75…`). **Differs only if:** Rust was built where libz-sys found no system zlib (it then statically bundles its own copy, 1.1.33 crate), or the two processes run on hosts with different libz builds (e.g. zlib-ng-compat distributions, whose deflate output differs). Then the compressed bytes differ but decompress the same. |
| 44 MySQL | **OPEN-env (non-support)** | Any `STORE_TYPE = :mysql` deployment: Rust has only SQLite (`sqlx` sqlite feature, `connect_server` takes a file path), so it cannot run against the MySQL data at all. The SQL dialect of each statement is irrelevant until Rust gains a backend. |
| 57 SQLite version | **OPEN-env** | Rust statically bundles SQLite (libsqlite3-sys 0.30.1 → 3.46.0; `ldd` shows no libsqlite3). Ruby uses the system library (3.45.1 here). They differ only for queries without a total ORDER BY whose tie order the two planners resolve differently. Journal mode is `delete` on both (checked). |
| 67 multiple instances | **CLOSED-same (run)** for same-language fleets | Two Ruby Lobbies and two Rust Lobbies on one DB (`x/two.py`): the same login frames on both instances, no cross-instance pushout, last writer wins (222) on both. Lock waits block the whole process on both (locked-DB run). **A mixed Ruby/Rust fleet breaks:** R52C-4. Two Rust processes share the memcached `Dalli` state emulation per process, like Ruby. |
| 68 locale | **OPEN-env** | Rust hard-codes the `_sb` strings. They differ exactly when the deployment's `constants/locale_constants.rb` is not a copy of `locale_constants.rb_sb` (only `_sb` is in the repo). Then every localized string (notices, `DUEL_NAME_WATCH`, etc.) differs. |
| 69 constdata_keys | **FINDING-env (run)** | Ruby `require`s `script/constdata_keys.rb` (ulserver.rb:8). It is absent from the repo, so the stock Ruby cannot boot (LoadError). Rust reads `UNLIGHT_CONSTDATA_ENCRYPTKEY` / `UNLIGHT_IMAGEFILE_HASHKEY` (session.rs:27-28, default ""). Observed: Ruby `login_cert` = `"testconstkey","testimagekey"` from the harness file; Rust = two empty strings. They are equal only if the operator exports the env vars with the file's values. Both `update_const_keys` write `constdata_keys_jp.rb`, a file neither server reads. |
| (new) SV_IP | env note | Ruby Match: `SV_IP` = `server_ip.rb` if the file exists (unlight.rb:17; `create_sv_ip.rb` writes the public IP), else `"0.0.0.0"` (matching.rb:28). Rust: `UNLIGHT_SV_IP` env, default `"0.0.0.0"`. With only the Ruby file deployed, the Rust channel lookup misses and gives the item-83 behaviour (no channel). |
| N51C-1 / TZ | **FINDING-env (run, sharpened)** | See below. |
| R45A-1 DST read-back | **likely fixed by code** (not run) | time.rs:85-119 `relaxed_rfc3339` now builds zone-less strings through `rtime::time_arg` + `time_local` (`timelocalw`/`find_time_t` over glibc `localtime_r`), i.e. Ruby's `Time.local` path. The difference remains only for the chrono-based helpers below. |

### N51C-1 sharpened: TZ values that glibc accepts but chrono rejects, and runtime zone changes

- **Code.** Most of Rust's time code now uses glibc through `rtime.rs` (`localtime_r`, with `tzset` once). But these still use `chrono::Local`:
  - `time::local_now` / `local_today` (time.rs:51-57), used by `ranking_update.rs:39/119` and `scripts.rs:32/824` (backup file date);
  - `Profound::make_profound_hash` (profound.rs:454-457);
  - `Time.now.min` in auth.rs:79/115 and session.rs:99/141 (keep-alive check-list minute);
  - `passives.rs:101` `now_min`, used by Harden/Absorp (chara_card.rb:1181/1220 `Time.now.min` in 10-19/40-49).
- **chrono fallback.** chrono 0.4.45 `current_zone`: `TimeZone::local(TZ).ok().or_else(fallback_timezone)`, where the fallback is `/etc/localtime`.
- **Run** (`tzt/`; container `/etc/localtime` = UTC; columns: chrono offset / glibc offset / Ruby `Time.now.utc_offset`):

| TZ | chrono | glibc | Ruby |
|---|---|---|---|
| `JST-9JDT` | **0** | 32400 | 32400 |
| `IST-5:30IDT` | **0** | 19800 | 19800 |
| unset, `""`, UTC, Asia/Tokyo, `:Asia/Tokyo`, JST, JST-9, Japan, Invalid/Zone, UTC+9, `<+09>-9`, absolute file paths with and without `:`, `"Asia/Tokyo "`, `asia/tokyo`, EST5EDT, CET, Etc/GMT-9, GMT+0, posixrules, `right/Asia/Tokyo`, IST-5:30, NPT-5:45 | equal | equal | equal |

- **Condition 1: TZ** is a POSIX string with a DST name but no transition rule (`std offset dst` without `,start,end`). It could also be any TZ that glibc parses and chrono does not, while `/etc/localtime` differs from that zone.
  - Ruby and Rust's glibc-based code use the TZ offset. Rust's chrono parts use `/etc/localtime`.
  - Effects:
    - ranking day boundaries and backup file dates move by the offset;
    - `Time.now.min` differs by 30 min in half-hour zones. That changes the Harden passive activation window in duels and the keep-alive minute bucket.
    - Inside Rust, the glibc and chrono parts disagree with each other.
- **Condition 2: `/etc/localtime` replaced while running** (tzdata update or `timedatectl set-timezone`) with TZ unset.
  - chrono re-checks the file's mtime at most once per second and switches (unix.rs `needs_update`).
  - glibc (`tzset` once in rtime.rs:211) and Ruby (`rb_localtime_r` only re-runs tzset when Ruby's own `ENV['TZ']` changes) keep the boot zone.
  - Not run, because it would change a system file.
- **Condition 3: the original N51C-1** (unparseable TZ with a non-UTC `/etc/localtime`) is the same mechanism.

## Residual gaps
- 90 (literal sweep) still OPEN.
- 82: the Game reward phase itself was not run; closed by code plus the Lobby `use_item` fault runs.
- 25 still OPEN-env; 44, 57 and 68 are OPEN-env with exact conditions stated.
- Disk full was not simulated.
- B-engine #12/#75 and the R51B-1 end-to-end run are still OPEN. The r44 B gaps were not done.

## Counts
- **Code items (7)**:
  - CLOSED-same 3: 54 and 83 (run), 82 (code plus Lobby faults);
  - CLOSED-unreachable 1: 89;
  - FINDING 2: 81 → R52C-2, and 70 → R52C-1, whose deck-destroy half is same by run;
  - still OPEN 1: 90.
- **Extra fault runs**: failed COMMIT, locked DB, memcached down/up, `use_item` ×2 and deck destroy ×2 are all same. A renamed column gives R52C-3 (misconfiguration only).
- **Env items (8 + N51C-1 + R45A-1)**:
  - FINDING-env 3: 32, 69 (both run) and N51C-1 sharpened (run);
  - CLOSED-same 2: 33 (on one host, run) and 67 (same-language fleets, run);
  - OPEN-env with exact conditions 4: 25, 44, 57, 68;
  - R45A-1 likely fixed by code.
- **New findings**: 3 code-path (R52C-1 medium, R52C-2 low, R52C-3 low/misconfiguration) and 2 env (R52C-4 mixed-fleet memcached, R52C-5 accept backlog), plus a SV_IP env note.
